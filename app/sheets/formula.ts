// 表格公式引擎：词法分析 -> 语法树 -> 求值（只读展示时计算，编辑框始终显示原始文本）。
// 支持：单元格/区域引用（含 $ 绝对引用与跨工作表引用，如 'Sheet 2'!A1、Sheet2!A1:B3）、
// 算术/比较/文本连接/百分比运算，常用数学、统计、逻辑、条件汇总、查找、文本与日期函数，
// 以及 Excel 风格错误值（#DIV/0! / #VALUE! / #REF! / #NAME? / #N/A / #NUM!）。
export type FormulaLookup = (ref: string) => string | undefined;

export type FormulaErrorCode = "#DIV/0!" | "#VALUE!" | "#REF!" | "#NAME?" | "#N/A" | "#NUM!";
export type FormulaScalar =
  | { t: "num"; v: number }
  | { t: "text"; v: string }
  | { t: "bool"; v: boolean }
  | { t: "err"; v: FormulaErrorCode }
  | { t: "empty" };
export type FormulaCache = Map<string, FormulaScalar>;

const ERROR_CODES = new Set<string>(["#DIV/0!", "#VALUE!", "#REF!", "#NAME?", "#N/A", "#NUM!"]);
const EMPTY = { t: "empty" } as const satisfies FormulaScalar;
const MAX_FORMULA_CELLS = 5_000;
const MAX_DEPTH = 512;
const EXCEL_EPOCH_MS = Date.UTC(1899, 11, 30);
const MAX_SERIAL = 2_958_465; // 9999-12-31

function err(code: FormulaErrorCode): FormulaScalar {
  return { t: "err", v: code };
}

class BudgetExceeded extends Error {}
class InvalidFormula extends Error {}

export function columnLabel(index: number): string {
  let label = "";
  let value = index + 1;
  while (value > 0) {
    const remainder = (value - 1) % 26;
    label = String.fromCharCode(65 + remainder) + label;
    value = Math.floor((value - 1) / 26);
  }
  return label;
}

export function cellName(col: number, row: number): string {
  return columnLabel(col) + String(row + 1);
}

function columnIndex(label: string): number {
  let index = 0;
  for (const char of label.toUpperCase()) index = index * 26 + char.charCodeAt(0) - 64;
  return index;
}

function numeric(value: string): number | null {
  const text = value.trim();
  if (!text) return null;
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
}

// ---------------------------------------------------------------------------
// 词法分析
// ---------------------------------------------------------------------------

type Token =
  | { k: "num"; v: number }
  | { k: "err"; v: FormulaErrorCode }
  | { k: "str"; v: string }
  | { k: "quoted"; v: string }
  | { k: "ident"; v: string }
  | { k: "op"; v: string }
  | { k: "eof" };

const TWO_CHAR_OPS = ["<=", ">=", "<>"];
const ONE_CHAR_OPS = "+-*/^&%(),:!=$<>";
const NUMBER_PATTERN = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/;
const IDENT_START = /[\p{L}_]/u;
const IDENT_PART = /[\p{L}\p{N}_.]/u;

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let index = 0;
  while (index < source.length) {
    const char = source[index];
    if (/\s/.test(char)) {
      index += 1;
      continue;
    }
    if (/[0-9]/.test(char) || (char === "." && /[0-9]/.test(source[index + 1] ?? ""))) {
      const match = NUMBER_PATTERN.exec(source.slice(index));
      if (!match) throw new InvalidFormula();
      tokens.push({ k: "num", v: Number(match[0]) });
      index += match[0].length;
      continue;
    }
    if (char === '"') {
      let text = "";
      index += 1;
      let closed = false;
      while (index < source.length) {
        const current = source[index];
        if (current === '"') {
          if (source[index + 1] === '"') {
            text += '"';
            index += 2;
            continue;
          }
          index += 1;
          closed = true;
          break;
        }
        text += current;
        index += 1;
      }
      if (!closed) throw new InvalidFormula();
      tokens.push({ k: "str", v: text });
      continue;
    }
    if (char === "'") {
      let text = "";
      index += 1;
      let closed = false;
      while (index < source.length) {
        const current = source[index];
        if (current === "'") {
          if (source[index + 1] === "'") {
            text += "'";
            index += 2;
            continue;
          }
          index += 1;
          closed = true;
          break;
        }
        text += current;
        index += 1;
      }
      if (!closed) throw new InvalidFormula();
      tokens.push({ k: "quoted", v: text });
      continue;
    }
    if (char === "#") {
      const upper = source.slice(index).toUpperCase();
      const code = [...ERROR_CODES].find((item) => upper.startsWith(item));
      if (!code) throw new InvalidFormula();
      tokens.push({ k: "err", v: code as FormulaErrorCode });
      index += code.length;
      continue;
    }
    if (IDENT_START.test(char)) {
      let end = index + 1;
      while (end < source.length && IDENT_PART.test(source[end])) end += 1;
      tokens.push({ k: "ident", v: source.slice(index, end) });
      index = end;
      continue;
    }
    const two = source.slice(index, index + 2);
    if (TWO_CHAR_OPS.includes(two)) {
      tokens.push({ k: "op", v: two });
      index += 2;
      continue;
    }
    if (ONE_CHAR_OPS.includes(char)) {
      tokens.push({ k: "op", v: char });
      index += 1;
      continue;
    }
    throw new InvalidFormula();
  }
  tokens.push({ k: "eof" });
  return tokens;
}

// ---------------------------------------------------------------------------
// 语法树
// ---------------------------------------------------------------------------

type Node =
  | { k: "num"; v: number }
  | { k: "err"; v: FormulaErrorCode }
  | { k: "str"; v: string }
  | { k: "bool"; v: boolean }
  | { k: "ref"; sheet: string | null; col: number; row: number }
  | { k: "range"; sheet: string | null; startCol: number; startRow: number; endCol: number; endRow: number }
  | { k: "unary"; op: "+" | "-"; arg: Node }
  | { k: "percent"; arg: Node }
  | { k: "bin"; op: string; left: Node; right: Node }
  | { k: "call"; name: string; args: Node[] };

class Parser {
  private pos = 0;
  constructor(private readonly tokens: Token[]) {}

  private peek(offset = 0): Token {
    return this.tokens[Math.min(this.pos + offset, this.tokens.length - 1)];
  }
  private next(): Token {
    const token = this.tokens[this.pos];
    if (this.pos < this.tokens.length - 1) this.pos += 1;
    return token;
  }
  private isOp(value: string, offset = 0): boolean {
    const token = this.peek(offset);
    return token.k === "op" && token.v === value;
  }
  private expectOp(value: string): void {
    if (!this.isOp(value)) throw new InvalidFormula();
    this.next();
  }

  parse(): Node {
    const node = this.parseComparison();
    if (this.peek().k !== "eof") throw new InvalidFormula();
    return node;
  }

  private parseComparison(): Node {
    let left = this.parseConcat();
    while (true) {
      const token = this.peek();
      if (token.k === "op" && ["=", "<>", "<", ">", "<=", ">="].includes(token.v)) {
        this.next();
        left = { k: "bin", op: token.v, left, right: this.parseConcat() };
      } else break;
    }
    return left;
  }

  private parseConcat(): Node {
    let left = this.parseAdditive();
    while (this.isOp("&")) {
      this.next();
      left = { k: "bin", op: "&", left, right: this.parseAdditive() };
    }
    return left;
  }

  private parseAdditive(): Node {
    let left = this.parseMultiplicative();
    while (this.isOp("+") || this.isOp("-")) {
      const op = (this.next() as { k: "op"; v: string }).v;
      left = { k: "bin", op, left, right: this.parseMultiplicative() };
    }
    return left;
  }

  private parseMultiplicative(): Node {
    let left = this.parseUnary();
    while (this.isOp("*") || this.isOp("/")) {
      const op = (this.next() as { k: "op"; v: string }).v;
      left = { k: "bin", op, left, right: this.parseUnary() };
    }
    return left;
  }

  private parseUnary(): Node {
    if (this.isOp("+") || this.isOp("-")) {
      const op = (this.next() as { k: "op"; v: string }).v as "+" | "-";
      return { k: "unary", op, arg: this.parseUnary() };
    }
    return this.parsePower();
  }

  private parsePower(): Node {
    const base = this.parsePostfix();
    if (this.isOp("^")) {
      this.next();
      return { k: "bin", op: "^", left: base, right: this.parseUnary() };
    }
    return base;
  }

  private parsePostfix(): Node {
    let node = this.parsePrimary();
    while (this.isOp("%")) {
      this.next();
      node = { k: "percent", arg: node };
    }
    return node;
  }

  private parsePrimary(): Node {
    const token = this.peek();
    if (token.k === "num") {
      this.next();
      return { k: "num", v: token.v };
    }
    if (token.k === "err") {
      this.next();
      return { k: "err", v: token.v };
    }
    if (token.k === "str") {
      this.next();
      return { k: "str", v: token.v };
    }
    if (token.k === "quoted") {
      this.next();
      this.expectOp("!");
      return this.parseRefOrRange(token.v);
    }
    if (token.k === "ident") {
      if (this.isOp("(", 1)) {
        this.next();
        this.next();
        const args: Node[] = [];
        if (!this.isOp(")")) {
          while (true) {
            args.push(this.parseComparison());
            if (this.isOp(",")) {
              this.next();
              continue;
            }
            break;
          }
        }
        this.expectOp(")");
        return { k: "call", name: token.v.toUpperCase(), args };
      }
      if (this.isOp("!", 1)) {
        this.next();
        this.next();
        return this.parseRefOrRange(token.v);
      }
      const upper = token.v.toUpperCase();
      if (upper === "TRUE" || upper === "FALSE") {
        this.next();
        return { k: "bool", v: upper === "TRUE" };
      }
      return this.parseRefOrRange(null);
    }
    if (token.k === "op" && token.v === "$") return this.parseRefOrRange(null);
    if (token.k === "op" && token.v === "(") {
      this.next();
      const inner = this.parseComparison();
      this.expectOp(")");
      return inner;
    }
    throw new InvalidFormula();
  }

  private parseRefOrRange(qualifier: string | null): Node {
    const first = this.parseRefPart();
    let node: Node = { k: "ref", sheet: qualifier, col: first.col, row: first.row };
    if (!this.isOp(":")) return node;
    this.next();
    let endQualifier: string | null = null;
    const token = this.peek();
    if (token.k === "quoted" && this.isOp("!", 1)) {
      this.next();
      this.next();
      endQualifier = token.v;
    } else if (token.k === "ident" && this.isOp("!", 1)) {
      this.next();
      this.next();
      endQualifier = token.v;
    }
    if (qualifier !== null && endQualifier !== null && qualifier.toLowerCase() !== endQualifier.toLowerCase()) throw new InvalidFormula();
    const end = this.parseRefPart();
    const sheet = qualifier ?? endQualifier;
    node = {
      k: "range",
      sheet,
      startCol: Math.min(first.col, end.col),
      startRow: Math.min(first.row, end.row),
      endCol: Math.max(first.col, end.col),
      endRow: Math.max(first.row, end.row),
    };
    return node;
  }

  private parseRefPart(): { col: number; row: number } {
    if (this.isOp("$")) this.next();
    const token = this.peek();
    if (token.k !== "ident") throw new InvalidFormula();
    let letters = "";
    let rowText = "";
    const merged = /^([A-Za-z]{1,3})(\d{1,4})$/.exec(token.v);
    if (merged) {
      this.next();
      letters = merged[1];
      rowText = merged[2];
    } else if (/^[A-Za-z]{1,3}$/.test(token.v)) {
      this.next();
      letters = token.v;
      if (this.isOp("$")) this.next();
      const rowToken = this.peek();
      if (rowToken.k !== "num" || !Number.isInteger(rowToken.v) || rowToken.v < 1 || rowToken.v > 9999) throw new InvalidFormula();
      this.next();
      rowText = String(rowToken.v);
    } else {
      throw new InvalidFormula();
    }
    const row = Number(rowText);
    if (!Number.isInteger(row) || row < 1) throw new InvalidFormula();
    return { col: columnIndex(letters), row };
  }
}

const parseCache = new Map<string, Node | null>();

function parseFormulaText(raw: string): Node | null {
  if (parseCache.has(raw)) return parseCache.get(raw) ?? null;
  let node: Node | null = null;
  try {
    if (!raw.startsWith("=")) throw new InvalidFormula();
    node = new Parser(tokenize(raw.slice(1))).parse();
  } catch {
    node = null;
  }
  if (parseCache.size >= 1_000) {
    const oldest = parseCache.keys().next().value;
    if (oldest !== undefined) parseCache.delete(oldest);
  }
  parseCache.set(raw, node);
  return node;
}

// ---------------------------------------------------------------------------
// 求值
// ---------------------------------------------------------------------------

type RangeVal = {
  t: "range";
  sheet: string;
  startCol: number;
  startRow: number;
  rows: number;
  cols: number;
  values: FormulaScalar[];
};
type EvalArg = FormulaScalar | RangeVal;

type EvalContext = {
  lookup: FormulaLookup;
  cache: FormulaCache;
  visiting: Set<string>;
  budget: { remaining: number };
  depth: number;
};

function refKey(sheet: string, cell: string): string {
  return sheet ? sheet + "!" + cell : cell;
}

function expandRange(node: Extract<Node, { k: "range" }>, ctx: EvalContext, currentSheet: string): RangeVal {
  const sheet = node.sheet ?? currentSheet;
  const cols = node.endCol - node.startCol + 1;
  const rows = node.endRow - node.startRow + 1;
  const total = cols * rows;
  if (total > ctx.budget.remaining) throw new BudgetExceeded();
  ctx.budget.remaining -= total;
  const values: FormulaScalar[] = [];
  for (let row = node.startRow; row <= node.endRow; row += 1) {
    for (let col = node.startCol; col <= node.endCol; col += 1) {
      values.push(resolveCell(sheet, columnLabel(col - 1) + row, ctx));
    }
  }
  return { t: "range", sheet, startCol: node.startCol, startRow: node.startRow, rows, cols, values };
}

function literalScalar(raw: string): FormulaScalar {
  const text = raw.trim();
  if (!text) return EMPTY;
  const number = numeric(text);
  if (number !== null) return { t: "num", v: number };
  if (ERROR_CODES.has(text.toUpperCase())) return err(text.toUpperCase() as FormulaErrorCode);
  const upper = text.toUpperCase();
  if (upper === "TRUE") return { t: "bool", v: true };
  if (upper === "FALSE") return { t: "bool", v: false };
  return { t: "text", v: raw };
}

function resolveCell(sheet: string, cell: string, ctx: EvalContext): FormulaScalar {
  const key = refKey(sheet, cell);
  const cached = ctx.cache.get(key);
  if (cached) return cached;
  if (ctx.visiting.has(key)) return EMPTY;
  if (ctx.depth > MAX_DEPTH) throw new BudgetExceeded();
  const raw = ctx.lookup(key);
  if (raw === undefined || raw.trim() === "") {
    ctx.cache.set(key, EMPTY);
    return EMPTY;
  }
  let result: FormulaScalar;
  if (raw.startsWith("=")) {
    ctx.visiting.add(key);
    ctx.depth += 1;
    try {
      const ast = parseFormulaText(raw);
      if (!ast) throw new InvalidFormula();
      result = evaluateNode(ast, ctx, sheet);
    } catch (error) {
      if (error instanceof InvalidFormula) result = { t: "text", v: raw };
      else throw error;
    } finally {
      ctx.depth -= 1;
      ctx.visiting.delete(key);
    }
  } else {
    result = literalScalar(raw);
  }
  ctx.cache.set(key, result);
  return result;
}

function evaluateNode(node: Node, ctx: EvalContext, sheet: string): FormulaScalar {
  switch (node.k) {
    case "num":
      return { t: "num", v: node.v };
    case "err":
      return err(node.v);
    case "str":
      return { t: "text", v: node.v };
    case "bool":
      return { t: "bool", v: node.v };
    case "ref":
      return resolveCell(node.sheet ?? sheet, columnLabel(node.col - 1) + node.row, ctx);
    case "range":
      return err("#VALUE!");
    case "unary": {
      const value = toNumber(evaluateNode(node.arg, ctx, sheet));
      if (!value.ok) return value.e;
      const result = node.op === "-" ? -value.v : value.v;
      return Number.isFinite(result) ? { t: "num", v: result } : err("#NUM!");
    }
    case "percent": {
      const value = toNumber(evaluateNode(node.arg, ctx, sheet));
      if (!value.ok) return value.e;
      return { t: "num", v: value.v / 100 };
    }
    case "bin":
      return evaluateBinary(node.op, node.left, node.right, ctx, sheet);
    case "call":
      return evaluateCall(node.name, node.args, ctx, sheet);
  }
}

type NumberResult = { ok: true; v: number } | { ok: false; e: FormulaScalar };
type TextResult = { ok: true; v: string } | { ok: false; e: FormulaScalar };

function toNumber(value: FormulaScalar): NumberResult {
  switch (value.t) {
    case "num":
      return { ok: true, v: value.v };
    case "bool":
      return { ok: true, v: value.v ? 1 : 0 };
    case "empty":
      return { ok: true, v: 0 };
    case "err":
      return { ok: false, e: value };
    case "text": {
      const parsed = numeric(value.v);
      return parsed === null ? { ok: false, e: err("#VALUE!") } : { ok: true, v: parsed };
    }
  }
}

function toText(value: FormulaScalar): TextResult {
  switch (value.t) {
    case "text":
      return { ok: true, v: value.v };
    case "num":
      return { ok: true, v: formatNumber(value.v) };
    case "bool":
      return { ok: true, v: value.v ? "TRUE" : "FALSE" };
    case "empty":
      return { ok: true, v: "" };
    case "err":
      return { ok: false, e: value };
  }
}

function toBool(value: FormulaScalar): { ok: true; v: boolean } | { ok: false; e: FormulaScalar } {
  switch (value.t) {
    case "bool":
      return { ok: true, v: value.v };
    case "num":
      return { ok: true, v: value.v !== 0 };
    case "empty":
      return { ok: true, v: false };
    case "err":
      return { ok: false, e: value };
    case "text": {
      const upper = value.v.trim().toUpperCase();
      if (upper === "TRUE") return { ok: true, v: true };
      if (upper === "FALSE") return { ok: true, v: false };
      return { ok: false, e: err("#VALUE!") };
    }
  }
}

function compareNumbers(op: string, a: number, b: number): boolean {
  switch (op) {
    case "=":
      return a === b;
    case "<>":
      return a !== b;
    case "<":
      return a < b;
    case ">":
      return a > b;
    case "<=":
      return a <= b;
    case ">=":
      return a >= b;
    default:
      return false;
  }
}

function compareTexts(op: string, a: string, b: string): boolean {
  const left = a.toLowerCase();
  const right = b.toLowerCase();
  switch (op) {
    case "=":
      return left === right;
    case "<>":
      return left !== right;
    case "<":
      return left < right;
    case ">":
      return left > right;
    case "<=":
      return left <= right;
    case ">=":
      return left >= right;
    default:
      return false;
  }
}

function isNumericish(value: FormulaScalar): number | null {
  if (value.t === "num") return value.v;
  if (value.t === "empty") return 0;
  if (value.t === "text") return numeric(value.v);
  return null;
}

function evaluateBinary(op: string, leftNode: Node, rightNode: Node, ctx: EvalContext, sheet: string): FormulaScalar {
  const left = evaluateNode(leftNode, ctx, sheet);
  const right = evaluateNode(rightNode, ctx, sheet);
  if (left.t === "err") return left;
  if (right.t === "err") return right;
  if (op === "&") {
    const a = toText(left), b = toText(right);
    if (!a.ok) return a.e;
    if (!b.ok) return b.e;
    return { t: "text", v: a.v + b.v };
  }
  if (["=", "<>", "<", ">", "<=", ">="].includes(op)) {
    const a = isNumericish(left), b = isNumericish(right);
    if (a !== null && b !== null) return { t: "bool", v: compareNumbers(op, a, b) };
    const aText = left.t === "bool" ? (left.v ? "TRUE" : "FALSE") : left.t === "empty" ? "" : left.t === "num" ? formatNumber(left.v) : left.v;
    const bText = right.t === "bool" ? (right.v ? "TRUE" : "FALSE") : right.t === "empty" ? "" : right.t === "num" ? formatNumber(right.v) : right.v;
    return { t: "bool", v: compareTexts(op, aText, bText) };
  }
  const a = toNumber(left), b = toNumber(right);
  if (!a.ok) return a.e;
  if (!b.ok) return b.e;
  let result: number;
  switch (op) {
    case "+":
      result = a.v + b.v;
      break;
    case "-":
      result = a.v - b.v;
      break;
    case "*":
      result = a.v * b.v;
      break;
    case "/":
      if (b.v === 0) return err("#DIV/0!");
      result = a.v / b.v;
      break;
    case "^":
      result = Math.pow(a.v, b.v);
      break;
    default:
      return err("#VALUE!");
  }
  return Number.isFinite(result) ? { t: "num", v: result } : err("#NUM!");
}

function evalArg(node: Node, ctx: EvalContext, sheet: string): EvalArg {
  if (node.k === "range") return expandRange(node, ctx, sheet);
  return evaluateNode(node, ctx, sheet);
}

function evalArgs(args: Node[], ctx: EvalContext, sheet: string): EvalArg[] {
  return args.map((arg) => evalArg(arg, ctx, sheet));
}

function asRange(node: Node, ctx: EvalContext, sheet: string): RangeVal | null {
  if (node.k === "range") return expandRange(node, ctx, sheet);
  if (node.k === "ref") {
    const targetSheet = node.sheet ?? sheet;
    const value = resolveCell(targetSheet, columnLabel(node.col - 1) + node.row, ctx);
    return { t: "range", sheet: targetSheet, startCol: node.col, startRow: node.row, rows: 1, cols: 1, values: [value] };
  }
  return null;
}

function shapedRange(range: RangeVal, rows: number, cols: number, ctx: EvalContext): RangeVal {
  if (range.rows === rows && range.cols === cols) return range;
  const total = rows * cols;
  if (total > ctx.budget.remaining) throw new BudgetExceeded();
  ctx.budget.remaining -= total;
  const values: FormulaScalar[] = [];
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const cell = columnLabel(range.startCol - 1 + col) + (range.startRow + row);
      values.push(resolveCell(range.sheet, cell, ctx));
    }
  }
  return { t: "range", sheet: range.sheet, startCol: range.startCol, startRow: range.startRow, rows, cols, values };
}

function collectNumbers(args: EvalArg[], ignoreErrors = false): { ok: true; numbers: number[] } | { ok: false; e: FormulaScalar } {
  const numbers: number[] = [];
  for (const arg of args) {
    if (arg.t === "range") {
      for (const value of arg.values) {
        if (value.t === "num") numbers.push(value.v);
        else if (value.t === "err" && !ignoreErrors) return { ok: false, e: value };
      }
      continue;
    }
    if (arg.t === "num") numbers.push(arg.v);
    else if (arg.t === "bool") numbers.push(arg.v ? 1 : 0);
    else if (arg.t === "err") {
      if (!ignoreErrors) return { ok: false, e: arg };
    } else if (arg.t === "text") {
      const parsed = numeric(arg.v);
      if (parsed === null) {
        if (!ignoreErrors) return { ok: false, e: err("#VALUE!") };
      } else numbers.push(parsed);
    }
  }
  return { ok: true, numbers };
}

function wildcardPattern(pattern: string): RegExp {
  let source = "";
  for (const char of pattern) {
    if (char === "*") source += ".*";
    else if (char === "?") source += ".";
    else source += char.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp("^" + source + "$", "i");
}

function textMatches(pattern: string, text: string): boolean {
  if (pattern.includes("*") || pattern.includes("?")) return wildcardPattern(pattern).test(text);
  return pattern.toLowerCase() === text.toLowerCase();
}

function buildCriteria(value: FormulaScalar): ((cell: FormulaScalar) => boolean) | FormulaScalar {
  if (value.t === "err") return value;
  if (value.t === "num") {
    return (cell) => cell.t === "num" && cell.v === value.v;
  }
  if (value.t === "bool") {
    return (cell) => cell.t === "bool" && cell.v === value.v;
  }
  if (value.t === "empty") {
    return (cell) => cell.t === "empty" || (cell.t === "text" && cell.v === "");
  }
  const match = /^(<=|>=|<>|=|<|>)?([\s\S]*)$/.exec(value.v);
  const op = match?.[1] || "=";
  const rest = (match?.[2] ?? "").trim();
  if (!rest) {
    const blank = (cell: FormulaScalar) => cell.t === "empty" || (cell.t === "text" && cell.v === "");
    return op === "<>" ? (cell) => !blank(cell) : blank;
  }
  const asNumber = numeric(rest);
  if (asNumber !== null) {
    return (cell) => {
      if (cell.t !== "num") return op === "<>";
      return compareNumbers(op, cell.v, asNumber);
    };
  }
  const upper = rest.toUpperCase();
  if (upper === "TRUE" || upper === "FALSE") {
    const flag = upper === "TRUE";
    return (cell) => {
      if (cell.t !== "bool") return op === "<>";
      return op === "<>" ? cell.v !== flag : cell.v === flag;
    };
  }
  if (op === "=") return (cell) => cell.t === "text" && textMatches(rest, cell.v);
  if (op === "<>") return (cell) => !(cell.t === "text" && textMatches(rest, cell.v));
  return (cell) => cell.t === "text" && compareTexts(op, cell.v, rest);
}

function evaluateCall(name: string, args: Node[], ctx: EvalContext, sheet: string): FormulaScalar {
  const bad = err("#VALUE!");
  switch (name) {
    case "IF": {
      if (args.length < 2 || args.length > 3) return bad;
      const cond = evaluateNode(args[0], ctx, sheet);
      const flag = toBool(cond);
      if (!flag.ok) return flag.e;
      if (flag.v) return evaluateNode(args[1], ctx, sheet);
      return args.length === 3 ? evaluateNode(args[2], ctx, sheet) : { t: "bool", v: false };
    }
    case "IFERROR": {
      if (args.length !== 2) return bad;
      const first = evaluateNode(args[0], ctx, sheet);
      return first.t === "err" ? evaluateNode(args[1], ctx, sheet) : first;
    }
    case "IFNA": {
      if (args.length !== 2) return bad;
      const first = evaluateNode(args[0], ctx, sheet);
      return first.t === "err" && first.v === "#N/A" ? evaluateNode(args[1], ctx, sheet) : first;
    }
    case "AND":
    case "OR": {
      if (!args.length) return bad;
      const values = evalArgs(args, ctx, sheet);
      let seen = false;
      let result = name === "AND";
      for (const arg of values) {
        const candidates = arg.t === "range" ? arg.values : [arg];
        for (const value of candidates) {
          if (value.t === "err") return value;
          let flag: boolean | null = null;
          if (value.t === "bool") flag = value.v;
          else if (value.t === "num") flag = value.v !== 0;
          else if (value.t === "text" && arg.t !== "range") {
            const upper = value.v.trim().toUpperCase();
            if (upper === "TRUE" || upper === "FALSE") flag = upper === "TRUE";
            else return bad;
          }
          if (flag === null) continue;
          seen = true;
          if (name === "AND" && !flag) result = false;
          if (name === "OR" && flag) result = true;
        }
      }
      return seen ? { t: "bool", v: result } : bad;
    }
    case "NOT": {
      if (args.length !== 1) return bad;
      const value = evaluateNode(args[0], ctx, sheet);
      const flag = toBool(value);
      return flag.ok ? { t: "bool", v: !flag.v } : flag.e;
    }
    case "TRUE":
      return args.length ? bad : { t: "bool", v: true };
    case "FALSE":
      return args.length ? bad : { t: "bool", v: false };
    case "ISERROR":
    case "ISNA":
    case "ISNUMBER":
    case "ISTEXT":
    case "ISBLANK": {
      if (args.length !== 1) return bad;
      const value = evaluateNode(args[0], ctx, sheet);
      if (name === "ISERROR") return { t: "bool", v: value.t === "err" };
      if (name === "ISNA") return { t: "bool", v: value.t === "err" && value.v === "#N/A" };
      if (name === "ISNUMBER") return { t: "bool", v: value.t === "num" };
      if (name === "ISTEXT") return { t: "bool", v: value.t === "text" };
      return { t: "bool", v: value.t === "empty" };
    }
    case "NA":
      return err("#N/A");
  }

  // 以下函数按需展开参数
  const evaluated = evalArgs(args, ctx, sheet);
  switch (name) {
    case "SUM":
    case "AVERAGE":
    case "MAX":
    case "MIN":
    case "PRODUCT":
    case "MEDIAN": {
      if (!args.length) return bad;
      const collected = collectNumbers(evaluated);
      if (!collected.ok) return collected.e;
      const numbers = collected.numbers;
      if (name === "SUM") return { t: "num", v: numbers.reduce((sum, value) => sum + value, 0) };
      if (name === "AVERAGE") {
        if (!numbers.length) return err("#DIV/0!");
        return { t: "num", v: numbers.reduce((sum, value) => sum + value, 0) / numbers.length };
      }
      if (name === "MAX") return { t: "num", v: numbers.length ? Math.max(...numbers) : 0 };
      if (name === "MIN") return { t: "num", v: numbers.length ? Math.min(...numbers) : 0 };
      if (name === "PRODUCT") return { t: "num", v: numbers.reduce((product, value) => product * value, 1) };
      if (!numbers.length) return err("#NUM!");
      const sorted = [...numbers].sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      return { t: "num", v: sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2 };
    }
    case "COUNT": {
      if (!args.length) return bad;
      let count = 0;
      for (const arg of evaluated) {
        if (arg.t === "range") {
          for (const value of arg.values) if (value.t === "num") count += 1;
        } else if (arg.t === "num" || arg.t === "bool") count += 1;
        else if (arg.t === "text" && numeric(arg.v) !== null) count += 1;
      }
      return { t: "num", v: count };
    }
    case "COUNTA": {
      if (!args.length) return bad;
      let count = 0;
      for (const arg of evaluated) {
        if (arg.t === "range") {
          for (const value of arg.values) if (value.t !== "empty") count += 1;
        } else if (arg.t !== "empty") count += 1;
      }
      return { t: "num", v: count };
    }
    case "COUNTBLANK": {
      if (!args.length) return bad;
      let count = 0;
      for (const arg of evaluated) {
        if (arg.t === "range") {
          for (const value of arg.values) if (value.t === "empty") count += 1;
        } else if (arg.t === "empty") count += 1;
      }
      return { t: "num", v: count };
    }
    case "ABS":
    case "INT":
    case "SIGN":
    case "SQRT": {
      if (args.length !== 1) return bad;
      const arg = evaluated[0];
      if (arg.t === "range") return bad;
      const value = toNumber(arg);
      if (!value.ok) return value.e;
      if (name === "ABS") return { t: "num", v: Math.abs(value.v) };
      if (name === "INT") return { t: "num", v: Math.floor(value.v) };
      if (name === "SIGN") return { t: "num", v: Math.sign(value.v) };
      if (value.v < 0) return err("#NUM!");
      return { t: "num", v: Math.sqrt(value.v) };
    }
    case "ROUND":
    case "ROUNDUP":
    case "ROUNDDOWN": {
      if (args.length < 1 || args.length > 2) return bad;
      const first = evaluated[0];
      if (first.t === "range") return bad;
      const value = toNumber(first);
      if (!value.ok) return value.e;
      let digits = 0;
      if (evaluated.length === 2) {
        const second = evaluated[1];
        if (second.t === "range") return bad;
        const parsed = toNumber(second);
        if (!parsed.ok) return parsed.e;
        digits = Math.trunc(parsed.v);
      }
      digits = Math.max(-15, Math.min(15, digits));
      const factor = 10 ** digits;
      const scaled = value.v * factor;
      let rounded: number;
      if (name === "ROUND") rounded = scaled >= 0 ? Math.floor(scaled + 0.5 + 1e-9) : Math.ceil(scaled - 0.5 - 1e-9);
      else if (name === "ROUNDUP") rounded = scaled >= 0 ? Math.ceil(scaled - 1e-9) : Math.floor(scaled + 1e-9);
      else rounded = scaled >= 0 ? Math.floor(scaled + 1e-9) : Math.ceil(scaled - 1e-9);
      return { t: "num", v: rounded / factor };
    }
    case "MOD":
    case "POWER": {
      if (args.length !== 2) return bad;
      const first = evaluated[0], second = evaluated[1];
      if (first.t === "range" || second.t === "range") return bad;
      const a = toNumber(first), b = toNumber(second);
      if (!a.ok) return a.e;
      if (!b.ok) return b.e;
      if (name === "MOD") {
        if (b.v === 0) return err("#DIV/0!");
        return { t: "num", v: a.v - b.v * Math.floor(a.v / b.v) };
      }
      const result = Math.pow(a.v, b.v);
      return Number.isFinite(result) ? { t: "num", v: result } : err("#NUM!");
    }
    case "SUMIF":
    case "AVERAGEIF":
    case "COUNTIF": {
      if (args.length < 2 || args.length > 3) return bad;
      if (name === "COUNTIF" && args.length !== 2) return bad;
      const range = asRange(args[0], ctx, sheet);
      if (!range) return bad;
      const criteriaScalar = evaluateNode(args[1], ctx, sheet);
      const test = buildCriteria(criteriaScalar);
      if (typeof test !== "function") return test;
      let sumValues: FormulaScalar[] | null = null;
      if (name !== "COUNTIF" && args.length === 3) {
        const sumNode = args[2];
        if (sumNode.k === "range") sumValues = shapedRange(expandRange(sumNode, ctx, sheet), range.rows, range.cols, ctx).values;
        else if (sumNode.k === "ref") {
          const single = asRange(sumNode, ctx, sheet)!;
          sumValues = shapedRange(single, range.rows, range.cols, ctx).values;
        } else return bad;
      }
      let count = 0, total = 0;
      for (let index = 0; index < range.values.length; index += 1) {
        if (!test(range.values[index])) continue;
        count += 1;
        const value = sumValues ? sumValues[index] : range.values[index];
        if (value.t === "err") return value;
        if (value.t === "num") total += value.v;
      }
      if (name === "COUNTIF") return { t: "num", v: count };
      if (name === "AVERAGEIF") {
        if (!count) return err("#DIV/0!");
        return { t: "num", v: total / count };
      }
      return { t: "num", v: total };
    }
    case "SUMIFS":
    case "AVERAGEIFS":
    case "COUNTIFS": {
      const isCount = name === "COUNTIFS";
      if (isCount && (args.length < 2 || args.length % 2 !== 0)) return bad;
      if (!isCount && (args.length < 3 || args.length % 2 !== 1)) return bad;
      const pairStart = isCount ? 0 : 1;
      const firstCriteriaRange = asRange(args[pairStart], ctx, sheet);
      if (!firstCriteriaRange) return bad;
      const shapeRows = firstCriteriaRange.rows, shapeCols = firstCriteriaRange.cols;
      let sumValues: FormulaScalar[] | null = null;
      if (!isCount) {
        const sumRange = asRange(args[0], ctx, sheet);
        if (!sumRange) return bad;
        sumValues = shapedRange(sumRange, shapeRows, shapeCols, ctx).values;
      }
      const tests: Array<{ values: FormulaScalar[]; test: (cell: FormulaScalar) => boolean }> = [];
      for (let index = pairStart; index < args.length; index += 2) {
        const range = asRange(args[index], ctx, sheet);
        if (!range) return bad;
        const criteriaScalar = evaluateNode(args[index + 1], ctx, sheet);
        const test = buildCriteria(criteriaScalar);
        if (typeof test !== "function") return test;
        tests.push({ values: shapedRange(range, shapeRows, shapeCols, ctx).values, test });
      }
      let count = 0, total = 0;
      const size = shapeRows * shapeCols;
      for (let index = 0; index < size; index += 1) {
        if (!tests.every((entry) => entry.test(entry.values[index]))) continue;
        count += 1;
        if (sumValues) {
          const value = sumValues[index];
          if (value.t === "err") return value;
          if (value.t === "num") total += value.v;
        }
      }
      if (isCount) return { t: "num", v: count };
      if (name === "AVERAGEIFS") {
        if (!count) return err("#DIV/0!");
        return { t: "num", v: total / count };
      }
      return { t: "num", v: total };
    }
    case "VLOOKUP": {
      if (args.length < 3 || args.length > 4) return bad;
      const lookup = evaluated[0];
      if (lookup.t === "range") return bad;
      const table = asRange(args[1], ctx, sheet);
      if (!table) return bad;
      const colArg = evaluated[2];
      if (colArg.t === "range") return bad;
      const colNumber = toNumber(colArg);
      if (!colNumber.ok) return colNumber.e;
      const colIndex = Math.trunc(colNumber.v);
      if (colIndex < 1) return err("#VALUE!");
      if (colIndex > table.cols) return err("#REF!");
      let approximate = true;
      if (evaluated.length === 4) {
        const flag = evaluated[3];
        if (flag.t === "range") return bad;
        const bool = toBool(flag);
        if (!bool.ok) return bool.e;
        approximate = bool.v;
      }
      const equals = (cell: FormulaScalar, target: FormulaScalar) => {
        const a = isNumericish(cell), b = isNumericish(target);
        if (a !== null && b !== null) return a === b;
        if (cell.t === "text" && target.t === "text") return cell.v.toLowerCase() === target.v.toLowerCase();
        return false;
      };
      if (!approximate) {
        for (let row = 0; row < table.rows; row += 1) {
          if (equals(table.values[row * table.cols], lookup)) return table.values[row * table.cols + (colIndex - 1)];
        }
        return err("#N/A");
      }
      let best = -1;
      for (let row = 0; row < table.rows; row += 1) {
        const cell = table.values[row * table.cols];
        const a = isNumericish(cell), b = isNumericish(lookup);
        let cmp: number | null = null;
        if (a !== null && b !== null) cmp = a - b;
        else if (cell.t === "text" && lookup.t === "text") cmp = cell.v.toLowerCase() < lookup.v.toLowerCase() ? -1 : cell.v.toLowerCase() > lookup.v.toLowerCase() ? 1 : 0;
        if (cmp === null) continue;
        if (cmp <= 0) best = row;
        else break;
      }
      if (best < 0) return err("#N/A");
      return table.values[best * table.cols + (colIndex - 1)];
    }
    case "INDEX": {
      if (args.length < 2 || args.length > 3) return bad;
      const array = asRange(args[0], ctx, sheet);
      if (!array) return bad;
      const rowArg = evaluated[1];
      if (rowArg.t === "range") return bad;
      const rowNum = toNumber(rowArg);
      if (!rowNum.ok) return rowNum.e;
      let row = Math.trunc(rowNum.v);
      let col = 1;
      if (evaluated.length === 3) {
        const colArg = evaluated[2];
        if (colArg.t === "range") return bad;
        const colNum = toNumber(colArg);
        if (!colNum.ok) return colNum.e;
        col = Math.trunc(colNum.v);
        if (col < 1 || row < 1) return err("#VALUE!");
      } else if (array.rows === 1 && array.cols > 1) {
        col = row;
        row = 1;
        if (col < 1) return err("#VALUE!");
      }
      if (row < 1 || col < 1 || row > array.rows || col > array.cols) return err("#REF!");
      return array.values[(row - 1) * array.cols + (col - 1)];
    }
    case "MATCH": {
      if (args.length < 2 || args.length > 3) return bad;
      const lookup = evaluated[0];
      if (lookup.t === "range") return bad;
      const range = asRange(args[1], ctx, sheet);
      if (!range) return bad;
      if (range.rows > 1 && range.cols > 1) return err("#N/A");
      let matchType = 1;
      if (evaluated.length === 3) {
        const typeArg = evaluated[2];
        if (typeArg.t === "range") return bad;
        const parsed = toNumber(typeArg);
        if (!parsed.ok) return parsed.e;
        matchType = Math.sign(Math.trunc(parsed.v));
      }
      const items = range.values;
      if (matchType === 0) {
        for (let index = 0; index < items.length; index += 1) {
          const cell = items[index];
          const a = cell.t === "num" ? cell.v : null;
          const b = lookup.t === "num" ? lookup.v : null;
          if (a !== null && b !== null) {
            if (a === b) return { t: "num", v: index + 1 };
            continue;
          }
          if (cell.t === "text" && lookup.t === "text") {
            if (lookup.v.includes("*") || lookup.v.includes("?")) {
              if (wildcardPattern(lookup.v).test(cell.v)) return { t: "num", v: index + 1 };
            } else if (cell.v.toLowerCase() === lookup.v.toLowerCase()) return { t: "num", v: index + 1 };
          }
        }
        return err("#N/A");
      }
      const compare = (cell: FormulaScalar): number | null => {
        const a = isNumericish(cell), b = isNumericish(lookup);
        if (a !== null && b !== null) return a - b;
        if (cell.t === "text" && lookup.t === "text") {
          const left = cell.v.toLowerCase(), right = lookup.v.toLowerCase();
          return left < right ? -1 : left > right ? 1 : 0;
        }
        return null;
      };
      let best = -1;
      if (matchType > 0) {
        for (let index = 0; index < items.length; index += 1) {
          const cmp = compare(items[index]);
          if (cmp === null) continue;
          if (cmp <= 0) best = index;
          else break;
        }
      } else {
        for (let index = 0; index < items.length; index += 1) {
          const cmp = compare(items[index]);
          if (cmp === null) continue;
          if (cmp >= 0) best = index;
          else break;
        }
      }
      return best < 0 ? err("#N/A") : { t: "num", v: best + 1 };
    }
    case "CONCAT":
    case "CONCATENATE": {
      let text = "";
      for (const arg of evaluated) {
        const parts = arg.t === "range" ? arg.values : [arg];
        for (const value of parts) {
          const converted = toText(value);
          if (!converted.ok) return converted.e;
          text += converted.v;
        }
      }
      return { t: "text", v: text };
    }
    case "LEFT":
    case "RIGHT": {
      if (args.length < 1 || args.length > 2) return bad;
      const first = evaluated[0];
      if (first.t === "range") return bad;
      const text = toText(first);
      if (!text.ok) return text.e;
      let count = 1;
      if (evaluated.length === 2) {
        const second = evaluated[1];
        if (second.t === "range") return bad;
        const parsed = toNumber(second);
        if (!parsed.ok) return parsed.e;
        count = Math.trunc(parsed.v);
      }
      if (count < 0) return bad;
      const chars = Array.from(text.v);
      return { t: "text", v: name === "LEFT" ? chars.slice(0, count).join("") : count === 0 ? "" : chars.slice(-count).join("") };
    }
    case "MID": {
      if (args.length !== 3) return bad;
      if (evaluated.some((arg) => arg.t === "range")) return bad;
      const text = toText(evaluated[0] as FormulaScalar);
      if (!text.ok) return text.e;
      const start = toNumber(evaluated[1] as FormulaScalar);
      if (!start.ok) return start.e;
      const length = toNumber(evaluated[2] as FormulaScalar);
      if (!length.ok) return length.e;
      const startIndex = Math.trunc(start.v);
      const count = Math.trunc(length.v);
      if (startIndex < 1 || count < 0) return bad;
      return { t: "text", v: Array.from(text.v).slice(startIndex - 1, startIndex - 1 + count).join("") };
    }
    case "LEN": {
      if (args.length !== 1) return bad;
      const arg = evaluated[0];
      if (arg.t === "range") return bad;
      const text = toText(arg);
      return text.ok ? { t: "num", v: Array.from(text.v).length } : text.e;
    }
    case "TRIM": {
      if (args.length !== 1) return bad;
      const arg = evaluated[0];
      if (arg.t === "range") return bad;
      const text = toText(arg);
      return text.ok ? { t: "text", v: text.v.trim().replace(/ +/g, " ") } : text.e;
    }
    case "UPPER":
    case "LOWER": {
      if (args.length !== 1) return bad;
      const arg = evaluated[0];
      if (arg.t === "range") return bad;
      const text = toText(arg);
      if (!text.ok) return text.e;
      return { t: "text", v: name === "UPPER" ? text.v.toUpperCase() : text.v.toLowerCase() };
    }
    case "FIND": {
      if (args.length < 2 || args.length > 3) return bad;
      if (evaluated.some((arg) => arg.t === "range")) return bad;
      const findText = toText(evaluated[0] as FormulaScalar);
      if (!findText.ok) return findText.e;
      const withinText = toText(evaluated[1] as FormulaScalar);
      if (!withinText.ok) return withinText.e;
      let start = 1;
      if (evaluated.length === 3) {
        const parsed = toNumber(evaluated[2] as FormulaScalar);
        if (!parsed.ok) return parsed.e;
        start = Math.trunc(parsed.v);
      }
      const within = Array.from(withinText.v);
      if (start < 1 || start > within.length + 1) return bad;
      const found = within.slice(start - 1).join("").indexOf(findText.v);
      if (found < 0) return bad;
      return { t: "num", v: start + Array.from(within.slice(start - 1).join("").slice(0, found)).length };
    }
    case "VALUE": {
      if (args.length !== 1) return bad;
      const arg = evaluated[0];
      if (arg.t === "range") return bad;
      if (arg.t === "num") return arg;
      const text = toText(arg);
      if (!text.ok) return text.e;
      const parsed = numeric(text.v.replace(/,/g, ""));
      return parsed === null ? bad : { t: "num", v: parsed };
    }
    case "DATE": {
      if (args.length !== 3 || evaluated.some((arg) => arg.t === "range")) return bad;
      const y = toNumber(evaluated[0] as FormulaScalar), m = toNumber(evaluated[1] as FormulaScalar), d = toNumber(evaluated[2] as FormulaScalar);
      if (!y.ok) return y.e;
      if (!m.ok) return m.e;
      if (!d.ok) return d.e;
      let year = Math.trunc(y.v);
      if (year >= 0 && year < 1900) year += 1900;
      if (year < 1900 || year > 9999) return err("#NUM!");
      const ms = Date.UTC(year, Math.trunc(m.v) - 1, Math.trunc(d.v));
      if (!Number.isFinite(ms)) return err("#NUM!");
      const serial = Math.round((ms - EXCEL_EPOCH_MS) / 86_400_000);
      return serial >= 0 && serial <= MAX_SERIAL ? { t: "num", v: serial } : err("#NUM!");
    }
    case "YEAR":
    case "MONTH":
    case "DAY": {
      if (args.length !== 1 || evaluated[0].t === "range") return bad;
      const parsed = toNumber(evaluated[0] as FormulaScalar);
      if (!parsed.ok) return parsed.e;
      const serial = Math.floor(parsed.v);
      if (serial < 0 || serial > MAX_SERIAL) return err("#NUM!");
      const date = new Date(EXCEL_EPOCH_MS + serial * 86_400_000);
      if (name === "YEAR") return { t: "num", v: date.getUTCFullYear() };
      if (name === "MONTH") return { t: "num", v: date.getUTCMonth() + 1 };
      return { t: "num", v: date.getUTCDate() };
    }
    case "TODAY":
    case "NOW": {
      if (args.length) return bad;
      const now = new Date();
      const midnight = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
      const serial = Math.round((midnight - EXCEL_EPOCH_MS) / 86_400_000);
      if (name === "TODAY") return { t: "num", v: serial };
      const fraction = (now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds() + now.getMilliseconds() / 1000) / 86_400;
      return { t: "num", v: serial + fraction };
    }
    default:
      throw new InvalidFormula();
  }
}

// ---------------------------------------------------------------------------
// 对外接口
// ---------------------------------------------------------------------------

/** 提取公式中显式引用的其他工作表名（用于按需加载跨表数据）。 */
export function referencedSheets(raw: string): string[] {
  if (!raw.startsWith("=")) return [];
  const names = new Set<string>();
  let tokens: Token[];
  try {
    tokens = tokenize(raw.slice(1));
  } catch {
    return [];
  }
  for (let index = 0; index + 1 < tokens.length; index += 1) {
    const token = tokens[index];
    const next = tokens[index + 1];
    if (next.k === "op" && next.v === "!" && (token.k === "ident" || token.k === "quoted")) {
      // 排除函数名后的 !（函数名后紧跟 "("，不会出现 !）
      if (token.v) names.add(token.v);
    }
  }
  return [...names];
}

export type FormulaRefReplacement = { col: number; row: number } | null;
export type FormulaRefInfo = { col: number; row: number; absCol: boolean; absRow: boolean };

/**
 * 只改写公式里的同表单元格引用（跳过字符串、工作表名与函数名）。
 * replacer 返回 null 表示该引用失效，输出 #REF!；带工作表前缀的跨表引用保持原样。
 */
export function mapFormulaRefs(raw: string, replacer: (ref: FormulaRefInfo) => FormulaRefReplacement): string {
  if (!raw.startsWith("=")) return raw;
  let out = "";
  let index = 0;
  const length = raw.length;
  while (index < length) {
    const char = raw[index];
    if (char === '"' || char === "'") {
      const quote = char;
      out += char;
      index += 1;
      while (index < length) {
        const current = raw[index];
        out += current;
        if (current === quote) {
          if (raw[index + 1] === quote) {
            out += raw[index + 1];
            index += 2;
            continue;
          }
          index += 1;
          break;
        }
        index += 1;
      }
      continue;
    }
    const previous = index > 0 ? raw[index - 1] : "";
    const canStart = /[A-Za-z$]/.test(char) && !/[A-Za-z0-9_$]/.test(previous);
    if (canStart) {
      const match = /^(\$?)([A-Za-z]{1,3})(\$?)(\d{1,4})(?![A-Za-z0-9_])/.exec(raw.slice(index));
      if (match) {
        const end = index + match[0].length;
        const after = raw[end] || "";
        const sheetQualified = after === "!" || previous === "!";
        const colText = match[2].toUpperCase();
        let col = 0;
        for (const item of colText) col = col * 26 + item.charCodeAt(0) - 64;
        const row = Number(match[4]);
        if (!sheetQualified && after !== "(" && row >= 1 && row <= 100000) {
          const replacement = replacer({ col, row, absCol: match[1] === "$", absRow: match[3] === "$" });
          out += replacement ? match[1] + columnLabel(replacement.col - 1) + match[3] + String(replacement.row) : "#REF!";
          index = end;
          continue;
        }
        out += match[0];
        index = end;
        continue;
      }
    }
    out += char;
    index += 1;
  }
  return out;
}

// 复制/粘贴公式时按偏移量平移相对引用（带 $ 的部分保持不变），越界输出 #REF!
export function translateFormula(raw: string, rowDelta: number, colDelta: number): string {
  if (!raw.startsWith("=") || (rowDelta === 0 && colDelta === 0)) return raw;
  return mapFormulaRefs(raw, (ref) => {
    const col = ref.absCol ? ref.col : ref.col + colDelta;
    const row = ref.absRow ? ref.row : ref.row + rowDelta;
    return col < 1 || row < 1 ? null : { col, row };
  });
}

export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return "#NUM!";
  if (Object.is(value, -0)) return "0";
  if (Number.isInteger(value)) return String(value);
  return String(Number(value.toFixed(10)));
}

function scalarToDisplay(value: FormulaScalar): string {
  switch (value.t) {
    case "num":
      return formatNumber(value.v);
    case "bool":
      return value.v ? "TRUE" : "FALSE";
    case "text":
      return value.v;
    case "err":
      return value.v;
    case "empty":
      return "0";
  }
}

/**
 * 只读展示值：普通文本原样显示；合法公式显示计算结果；非法公式、超出计算预算或循环引用保护时按约定回退。
 * sheetName 为空时，非限定引用以裸单元格键（如 "A1"）查询 lookup；传入工作表名后，
 * 非限定引用会以 "工作表名!A1" 查询，跨表引用始终以 "目标工作表!A1" 查询。
 */
export function displayValue(
  cell: string,
  raw: string,
  lookup: FormulaLookup,
  cache: FormulaCache = new Map(),
  sheetName = "",
): string {
  if (!raw.startsWith("=")) return raw;
  const ast = parseFormulaText(raw);
  if (!ast) return raw;
  const ctx: EvalContext = {
    lookup,
    cache,
    visiting: new Set<string>([refKey(sheetName, cell)]),
    budget: { remaining: MAX_FORMULA_CELLS },
    depth: 0,
  };
  try {
    const result = evaluateNode(ast, ctx, sheetName);
    return scalarToDisplay(result);
  } catch (error) {
    if (error instanceof BudgetExceeded || error instanceof InvalidFormula) return raw;
    throw error;
  }
}

export type CellNumberFormat = "general" | "number" | "percent" | "currency";

/** 展示层数字格式：只改变显示，不改变单元格原始值。 */
export function formatCellDisplay(value: string, format: CellNumberFormat = "general"): string {
  if (format === "general") return value;
  const trimmed = value.trim();
  if (!trimmed) return value;
  const number = Number(trimmed.replace(/,/g, ""));
  if (!Number.isFinite(number)) return value;
  if (format === "percent") return (number * 100).toLocaleString("zh-CN", { maximumFractionDigits: 2 }) + "%";
  if (format === "currency") return "¥" + number.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return number.toLocaleString("zh-CN", { maximumFractionDigits: 2 });
}
