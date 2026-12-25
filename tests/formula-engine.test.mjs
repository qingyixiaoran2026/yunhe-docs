import "./_ts-loader.mjs";
import assert from "node:assert/strict";

const { displayValue, referencedSheets, formatNumber, translateFormula, mapFormulaRefs } = await import("../app/sheets/formula.ts");

let passed = 0;
async function check(name, run) {
  await run();
  console.log("PASS " + (++passed) + ": " + name);
}

const mapLookup = (cells) => (ref) => cells[ref];
const evalIn = (raw, cells = {}, sheet = "") => displayValue("Z99", raw, mapLookup(cells), new Map(), sheet);

await check("基础运算：优先级、幂运算、百分比、连接与比较", () => {
  assert.equal(evalIn("=1+2*3"), "7");
  assert.equal(evalIn("=(1+2)*3"), "9");
  assert.equal(evalIn("=2^3^2"), "512");
  assert.equal(evalIn("=-2^2"), "-4");
  assert.equal(evalIn("=10/4"), "2.5");
  assert.equal(evalIn("=0.1+0.2"), "0.3");
  assert.equal(evalIn("=50%"), "0.5");
  assert.equal(evalIn("=200*10%"), "20");
  assert.equal(evalIn('="a"&"b"'), "ab");
  assert.equal(evalIn('="x"&1'), "x1");
  assert.equal(evalIn("=1&2"), "12");
  assert.equal(evalIn("=1<2"), "TRUE");
  assert.equal(evalIn("=2<=1"), "FALSE");
  assert.equal(evalIn('="a"="A"'), "TRUE");
  assert.equal(evalIn('="a"<>"b"'), "TRUE");
  assert.equal(evalIn('="a"&"b"="ab"'), "TRUE");
  assert.equal(evalIn("=1/0"), "#DIV/0!");
  assert.equal(evalIn("=SQRT(-1)"), "#NUM!");
});

await check("单元格引用：绝对引用、空引用、链式求值与循环保护", () => {
  const cells = { A1: "10", B1: "20", C1: "=A1*B1", D1: "文本" };
  assert.equal(evalIn("=$A$1+B$1+$C$1", cells), "230");
  assert.equal(evalIn("=Z9", cells), "0");
  assert.equal(evalIn("=D1", cells), "文本");
  assert.equal(evalIn("=A1+C1", cells), "210");
  const chain = { A1: "1" };
  for (let row = 2; row <= 100; row += 1) chain["A" + row] = "=A" + (row - 1) + "+1";
  assert.equal(displayValue("A100", chain.A100, mapLookup(chain), new Map()), "100");
  const cyclic = { A1: "=SUM(B1)", B1: "=SUM(A1)" };
  assert.equal(displayValue("A1", cyclic.A1, mapLookup(cyclic), new Map()), "0");
});

await check("统计聚合：SUM/AVERAGE/MAX/MIN/COUNT/COUNTA/COUNTBLANK/PRODUCT/MEDIAN", () => {
  const cells = { A1: "1", A2: "2", A3: "3", A4: "文本", A5: "", A6: "=1/0" };
  assert.equal(evalIn("=SUM(A1:A3)", cells), "6");
  assert.equal(evalIn("=SUM(A1:A5)", cells), "6");
  assert.equal(evalIn("=SUM(A1:A6)", cells), "#DIV/0!");
  assert.equal(evalIn("=AVERAGE(A1:A3)", cells), "2");
  assert.equal(evalIn("=MAX(A1:A5)", cells), "3");
  assert.equal(evalIn("=MIN(A1:A5)", cells), "1");
  assert.equal(evalIn("=COUNT(A1:A6)", cells), "3");
  assert.equal(evalIn("=COUNTA(A1:A5)", cells), "4");
  assert.equal(evalIn("=COUNTBLANK(A1:A5)", cells), "1");
  assert.equal(evalIn("=PRODUCT(A1:A3)", cells), "6");
  assert.equal(evalIn("=MEDIAN(A1:A3)", cells), "2");
  assert.equal(evalIn("=SUM(A1,A2,10)", { A1: "1", A2: "2" }), "13");
  assert.equal(evalIn('=SUM("5",TRUE)'), "6");
  assert.equal(evalIn("=AVERAGE(A5)"), "#DIV/0!");
});

await check("数学函数：ROUND/ROUNDUP/ROUNDDOWN/ABS/INT/MOD/POWER/SIGN", () => {
  assert.equal(evalIn("=ROUND(2.345,2)"), "2.35");
  assert.equal(evalIn("=ROUND(-2.5,0)"), "-3");
  assert.equal(evalIn("=ROUND(1234,-2)"), "1200");
  assert.equal(evalIn("=ROUNDUP(2.31,1)"), "2.4");
  assert.equal(evalIn("=ROUNDDOWN(2.39,1)"), "2.3");
  assert.equal(evalIn("=ABS(-3.5)"), "3.5");
  assert.equal(evalIn("=INT(-1.2)"), "-2");
  assert.equal(evalIn("=MOD(10,3)"), "1");
  assert.equal(evalIn("=MOD(-1,3)"), "2");
  assert.equal(evalIn("=MOD(1,0)"), "#DIV/0!");
  assert.equal(evalIn("=POWER(2,10)"), "1024");
  assert.equal(evalIn("=SIGN(-7)"), "-1");
});

await check("逻辑与错误处理：IF 短路、IFERROR/IFNA、AND/OR/NOT、IS 系列", () => {
  assert.equal(evalIn('=IF(10>5,"big","small")'), "big");
  assert.equal(evalIn('=IF(1=2,"x",1/0)'), "#DIV/0!");
  assert.equal(evalIn('=IF(1=1,"ok",1/0)'), "ok");
  assert.equal(evalIn("=IF(0,1)"), "FALSE");
  assert.equal(evalIn('=IFERROR(1/0,"兜底")'), "兜底");
  assert.equal(evalIn("=IFERROR(2*3,0)"), "6");
  assert.equal(evalIn('=IFNA(VLOOKUP(9,A1:B2,2,FALSE),"无")', { A1: "1", B1: "a", A2: "2", B2: "b" }), "无");
  assert.equal(evalIn("=AND(TRUE,1,2>1)"), "TRUE");
  assert.equal(evalIn("=AND(TRUE,0)"), "FALSE");
  assert.equal(evalIn("=OR(FALSE,0)"), "FALSE");
  assert.equal(evalIn("=OR(FALSE,3)"), "TRUE");
  assert.equal(evalIn("=NOT(FALSE)"), "TRUE");
  assert.equal(evalIn("=ISERROR(1/0)"), "TRUE");
  assert.equal(evalIn('=ISNUMBER("12")'), "FALSE");
  assert.equal(evalIn("=ISNUMBER(12)"), "TRUE");
  assert.equal(evalIn('=ISTEXT("a")'), "TRUE");
  assert.equal(evalIn("=ISBLANK(A9)"), "TRUE");
  assert.equal(evalIn("=NA()"), "#N/A");
});

await check("条件汇总：SUMIF/COUNTIF/AVERAGEIF 与 SUMIFS/COUNTIFS/AVERAGEIFS", () => {
  const cells = { A1: "1", A2: "2", A3: "3", A4: "4", A5: "5", B1: "10", B2: "20", B3: "30", B4: "40", B5: "50", C1: "apple", C2: "Banana", C3: "apricot", D1: "x", D2: "x", D3: "y", D4: "y", D5: "x" };
  assert.equal(evalIn('=SUMIF(A1:A5,">3")', cells), "9");
  assert.equal(evalIn('=SUMIF(A1:A5,">3",B1:B5)', cells), "90");
  assert.equal(evalIn('=SUMIF(A1:A5,">3",B1)', cells), "90");
  assert.equal(evalIn('=SUMIF(A1:A5,3,B1:B5)', cells), "30");
  assert.equal(evalIn('=COUNTIF(A1:A5,">=2")', cells), "4");
  assert.equal(evalIn('=COUNTIF(C1:C3,"a*")', cells), "2");
  assert.equal(evalIn('=COUNTIF(C1:C3,"<>apple")', cells), "2");
  assert.equal(evalIn('=COUNTIF(A1:A5,"")', cells), "0");
  assert.equal(evalIn('=AVERAGEIF(A1:A5,">3")', cells), "4.5");
  assert.equal(evalIn('=AVERAGEIF(A1:A5,">9")', cells), "#DIV/0!");
  assert.equal(evalIn('=SUMIFS(A1:A5,D1:D5,"x",A1:A5,">1")', cells), "7");
  assert.equal(evalIn('=COUNTIFS(D1:D5,"y",A1:A5,">=3")', cells), "2");
  assert.equal(evalIn('=AVERAGEIFS(A1:A5,D1:D5,"y")', cells), "3.5");
  assert.equal(evalIn('=COUNTIF(A1:A5,">3")', cells), "2");
  assert.equal(evalIn('=SUMIF(A1:A5,"<>3")', cells), "12");
});

await check("查找函数：VLOOKUP/INDEX/MATCH 精确与近似匹配、错误值", () => {
  const cells = {
    A1: "1", B1: "apple", C1: "10",
    A2: "2", B2: "banana", C2: "20",
    A3: "3", B3: "cherry", C3: "30",
    A4: "4", B4: "date", C4: "40",
    A10: "7", B10: "8", C10: "9",
  };
  assert.equal(evalIn('=VLOOKUP(2,A1:C4,2,FALSE)', cells), "banana");
  assert.equal(evalIn("=VLOOKUP(3,A1:C4,3,0)", cells), "30");
  assert.equal(evalIn("=VLOOKUP(5,A1:C4,2,FALSE)", cells), "#N/A");
  assert.equal(evalIn("=VLOOKUP(2.5,A1:C4,3,TRUE)", cells), "20");
  assert.equal(evalIn("=VLOOKUP(0,A1:C4,2,TRUE)", cells), "#N/A");
  assert.equal(evalIn("=VLOOKUP(2,A1:C4,4,FALSE)", cells), "#REF!");
  assert.equal(evalIn("=INDEX(B1:B4,2)", cells), "banana");
  assert.equal(evalIn("=INDEX(A1:C4,3,3)", cells), "30");
  assert.equal(evalIn("=INDEX(A10:C10,2)", cells), "8");
  assert.equal(evalIn("=INDEX(B1:B4,9)", cells), "#REF!");
  assert.equal(evalIn('=MATCH("cherry",B1:B4,0)', cells), "3");
  assert.equal(evalIn("=MATCH(3.5,A1:A4,1)", cells), "3");
  assert.equal(evalIn('=MATCH("x",B1:B4,0)', cells), "#N/A");
  assert.equal(evalIn('=INDEX(A1:C4,MATCH(4,A1:A4,0),2)', cells), "date");
  assert.equal(evalIn('=VLOOKUP("b*",B1:C4,2,FALSE)', cells), "#N/A");
});

await check("文本函数：LEFT/RIGHT/MID/LEN/TRIM/UPPER/LOWER/FIND/VALUE/CONCAT", () => {
  assert.equal(evalIn('=LEFT("hello",2)'), "he");
  assert.equal(evalIn('=RIGHT("hello",2)'), "lo");
  assert.equal(evalIn('=RIGHT("hello",0)'), "");
  assert.equal(evalIn('=MID("hello",2,3)'), "ell");
  assert.equal(evalIn('=MID("hello",3,50)'), "llo");
  assert.equal(evalIn('=LEN("你好ab")'), "4");
  assert.equal(evalIn('=TRIM("  a   b  ")'), "a b");
  assert.equal(evalIn('=UPPER("abC")'), "ABC");
  assert.equal(evalIn('=LOWER("AbC")'), "abc");
  assert.equal(evalIn('=FIND("lo","hello")'), "4");
  assert.equal(evalIn('=FIND("l","hello",4)'), "4");
  assert.equal(evalIn('=FIND("z","hello")'), "#VALUE!");
  assert.equal(evalIn('=CONCAT("a",1,TRUE)'), "a1TRUE");
  assert.equal(evalIn('=CONCATENATE("x","-","y")'), "x-y");
  assert.equal(evalIn('=VALUE("12.5")'), "12.5");
  assert.equal(evalIn('=VALUE("abc")'), "#VALUE!");
  assert.equal(evalIn("=LEFT(123,2)"), "12");
});

await check("日期函数：DATE/YEAR/MONTH/DAY/TODAY", () => {
  assert.equal(evalIn("=DATE(2024,1,15)"), "45306");
  assert.equal(evalIn("=YEAR(DATE(2024,1,15))"), "2024");
  assert.equal(evalIn("=MONTH(DATE(2024,1,15))"), "1");
  assert.equal(evalIn("=DAY(DATE(2024,1,15))"), "15");
  assert.equal(evalIn("=DATE(2024,13,1)"), evalIn("=DATE(2025,1,1)"));
  assert.equal(evalIn("=DATE(24,1,1)"), evalIn("=DATE(1924,1,1)"));
  const now = new Date();
  assert.equal(evalIn("=TODAY()"), evalIn("=DATE(" + now.getFullYear() + "," + (now.getMonth() + 1) + "," + now.getDate() + ")"));
});

await check("非法公式与未知函数回退原文本", () => {
  assert.equal(evalIn("=SUM(A1:A3"), "=SUM(A1:A3");
  assert.equal(evalIn("=FOOBAR(1)"), "=FOOBAR(1)");
  assert.equal(evalIn("=1+"), "=1+");
  assert.equal(evalIn('="未闭合'), '="未闭合');
  assert.equal(evalIn("=A1:"), "=A1:");
  const cells = { A1: "=FOOBAR(1)", A2: "=A1+1" };
  assert.equal(displayValue("A2", cells.A2, mapLookup(cells), new Map()), "#VALUE!");
  assert.equal(displayValue("A1", cells.A1, mapLookup(cells), new Map()), "=FOOBAR(1)");
});

await check("超预算区域回退原公式且不拖垮求值（防 DoS）", () => {
  const started = Date.now();
  assert.equal(evalIn("=SUM(A1:Z200)", {}), "=SUM(A1:Z200)");
  assert.equal(evalIn("=COUNT(A1:Z200)", {}), "=COUNT(A1:Z200)");
  assert.ok(Date.now() - started < 100, "超预算应快速拒绝");
  const big = {};
  for (let row = 1; row <= 200; row += 1) big["A" + row] = String(row);
  assert.equal(evalIn("=MAX(A1:A200)", big), "200");
});

await check("跨工作表引用：按工作表名解析，支持中文名、带空格引号名、链式与循环保护", () => {
  const cells = {
    "Sheet1!A1": "10",
    "Sheet2!A1": "10",
    "Sheet2!A2": "20",
    "Sheet2!A3": "30",
    "Sheet2!B1": "=A1*2",
    "My Sheet!A1": "5",
    "明细!A1": "100",
    "明细!A2": "200",
    "Sheet3!A1": "=Sheet1!A1+1",
  };
  const lookup = (ref) => cells[ref];
  const cache = new Map();
  assert.equal(displayValue("B1", "=SUM(Sheet2!A1:A3)", lookup, cache, "Sheet1"), "60");
  assert.equal(displayValue("B2", "='My Sheet'!A1*2", lookup, cache, "Sheet1"), "10");
  assert.equal(displayValue("B3", "=SUM(明细!A1:A2)", lookup, cache, "Sheet1"), "300");
  assert.equal(displayValue("B4", "=Sheet2!B1", lookup, cache, "Sheet1"), "20");
  assert.equal(displayValue("B5", "=Sheet3!A1", lookup, cache, "Sheet1"), "11");
  assert.equal(displayValue("B6", "=NOPE!A1", lookup, cache, "Sheet1"), "0");
  const missing = (ref) => (ref.startsWith("NOPE!") ? "#REF!" : cells[ref]);
  assert.equal(displayValue("B7", "=NOPE!A1", missing, new Map(), "Sheet1"), "#REF!");
  const cyclic = { "Sheet1!A1": "=Sheet2!A1", "Sheet2!A1": "=Sheet1!A1" };
  assert.equal(displayValue("A1", cyclic["Sheet1!A1"], (ref) => cyclic[ref], new Map(), "Sheet1"), "0");
  assert.deepEqual(referencedSheets("=SUM(Sheet2!A1:A3)+'My Sheet'!B2").sort(), ["My Sheet", "Sheet2"]);
  assert.deepEqual(referencedSheets("=SUM(A1:A3)"), []);
});


await check("复制公式相对引用平移：相对/绝对/区域/跨表/字符串/函数名/越界 #REF!", () => {
  assert.equal(translateFormula("=A1+B2", 1, 1), "=B2+C3");
  assert.equal(translateFormula("=$A$1+A$1+$A1", 1, 1), "=$A$1+B$1+$A2");
  assert.equal(translateFormula("=SUM(A1:B2)", 1, 0), "=SUM(A2:B3)");
  assert.equal(translateFormula("=A1*2", 0, 0), "=A1*2");
  assert.equal(translateFormula("=Sheet2!A1+LOG10(A1)", 1, 0), "=Sheet2!A1+LOG10(A2)");
  assert.equal(translateFormula('="A1"&A1', 1, 0), '="A1"&A2');
  assert.equal(translateFormula("=A1", 0, -1), "=#REF!");
  assert.equal(translateFormula("=A1", -1, 0), "=#REF!");
  assert.equal(evalIn("=#REF!+1"), "#REF!");
  assert.equal(evalIn("=IFERROR(#DIV/0!,5)"), "5");
  assert.equal(mapFormulaRefs("=A1+B1", (ref) => (ref.col === 1 ? null : { col: ref.col, row: ref.row })), "=#REF!+B1");
});

await check("formatNumber 与展示层数字格式保持不变", () => {
  assert.equal(formatNumber(-0), "0");
  assert.equal(formatNumber(2.5), "2.5");
  assert.equal(formatNumber(Number.POSITIVE_INFINITY), "#NUM!");
});
