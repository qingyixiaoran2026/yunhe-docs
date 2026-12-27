import { HttpError } from "./store";

export const ARTIFACT_TYPES = [
  "form",
  "mindmap",
  "flowchart",
  "whiteboard",
] as const;
export type ArtifactType = (typeof ARTIFACT_TYPES)[number];

export const FORM_MIME = "application/vnd.yunhe.form";
export const MINDMAP_MIME = "application/vnd.yunhe.mindmap";
export const FLOWCHART_MIME = "application/vnd.yunhe.flowchart";
export const WHITEBOARD_MIME = "application/vnd.yunhe.whiteboard";

const MIME_BY_TYPE: Record<ArtifactType, string> = {
  form: FORM_MIME,
  mindmap: MINDMAP_MIME,
  flowchart: FLOWCHART_MIME,
  whiteboard: WHITEBOARD_MIME,
};

const TYPE_BY_MIME: Record<string, ArtifactType> = {
  [FORM_MIME]: "form",
  [MINDMAP_MIME]: "mindmap",
  [FLOWCHART_MIME]: "flowchart",
  [WHITEBOARD_MIME]: "whiteboard",
};

export function artifactType(value: unknown): ArtifactType | null {
  return typeof value === "string" &&
    (ARTIFACT_TYPES as readonly string[]).includes(value)
    ? (value as ArtifactType)
    : null;
}

export function artifactMime(type: ArtifactType): string {
  return MIME_BY_TYPE[type];
}

export function artifactTypeFromMime(mime: string): ArtifactType | null {
  return TYPE_BY_MIME[mime] || null;
}

export type ArtifactField = {
  id: string;
  label: string;
  type: "text" | "textarea" | "radio" | "checkbox" | "select";
  required: boolean;
  options: string[];
};

export type ArtifactResponse = {
  id: string;
  submittedAt: string;
  by: string;
  answers: Record<string, string>;
};

export type ArtifactContent =
  | {
      title: string;
      description: string;
      fields: ArtifactField[];
      responses: ArtifactResponse[];
    }
  | {
      title: string;
      nodes: Array<{
        id: string;
        parentId: string | null;
        text: string;
        color: number;
      }>;
    }
  | {
      title: string;
      nodes: Array<{
        id: string;
        type: "start" | "process" | "decision" | "end";
        text: string;
        note: string;
      }>;
    }
  | {
      title: string;
      notes: Array<{
        id: string;
        x: number;
        y: number;
        text: string;
        color: number;
      }>;
    };

function id(prefix: string) {
  return prefix + "_" + Math.random().toString(36).slice(2, 10);
}

export function initialArtifactContent(
  type: ArtifactType,
  template = "blank"
): ArtifactContent {
  if (type === "form") {
    if (template === "activity") {
      return {
        title: "活动报名收集表",
        description: "请填写报名信息，提交后组织者会与您确认。",
        fields: [
          {
            id: "name",
            label: "姓名",
            type: "text",
            required: true,
            options: [],
          },
          {
            id: "contact",
            label: "手机号或邮箱",
            type: "text",
            required: true,
            options: [],
          },
          {
            id: "role",
            label: "你的身份",
            type: "radio",
            required: false,
            options: ["学生", "教师", "企业成员", "其他"],
          },
          {
            id: "note",
            label: "想补充的说明",
            type: "textarea",
            required: false,
            options: [],
          },
        ],
        responses: [],
      };
    }
    if (template === "feedback") {
      return {
        title: "意见与建议收集",
        description: "欢迎写下你的真实感受，我们会认真阅读每一条反馈。",
        fields: [
          {
            id: "name",
            label: "怎么称呼你",
            type: "text",
            required: false,
            options: [],
          },
          {
            id: "rating",
            label: "整体满意度",
            type: "radio",
            required: true,
            options: ["非常满意", "比较满意", "一般", "需要改进"],
          },
          {
            id: "topic",
            label: "反馈涉及的内容",
            type: "checkbox",
            required: false,
            options: ["协作体验", "文档编辑", "表格功能", "界面设计", "其他"],
          },
          {
            id: "detail",
            label: "具体想法",
            type: "textarea",
            required: true,
            options: [],
          },
        ],
        responses: [],
      };
    }
    return {
      title: "未命名收集表",
      description: "请填写以下内容。",
      fields: [
        {
          id: "name",
          label: "姓名",
          type: "text",
          required: true,
          options: [],
        },
        {
          id: "detail",
          label: "补充说明",
          type: "textarea",
          required: false,
          options: [],
        },
      ],
      responses: [],
    };
  }
  if (type === "mindmap") {
    if (template === "study") {
      return {
        title: "学习计划",
        nodes: [
          { id: "root", parentId: null, text: "学习计划", color: 0 },
          { id: id("n"), parentId: "root", text: "本周目标", color: 1 },
          { id: id("n"), parentId: "root", text: "学习资料", color: 2 },
          { id: id("n"), parentId: "root", text: "实践与复盘", color: 3 },
        ],
      };
    }
    if (template === "project") {
      return {
        title: "项目规划",
        nodes: [
          { id: "root", parentId: null, text: "项目规划", color: 0 },
          { id: id("n"), parentId: "root", text: "目标与范围", color: 1 },
          { id: id("n"), parentId: "root", text: "关键任务", color: 2 },
          { id: id("n"), parentId: "root", text: "成员分工", color: 3 },
          { id: id("n"), parentId: "root", text: "风险与依赖", color: 4 },
        ],
      };
    }
    return {
      title: "未命名思维导图",
      nodes: [{ id: "root", parentId: null, text: "中心主题", color: 0 }],
    };
  }
  if (type === "flowchart") {
    if (template === "approval") {
      return {
        title: "审批流程",
        nodes: [
          {
            id: id("f"),
            type: "start",
            text: "提交申请",
            note: "填写申请信息并上传附件",
          },
          {
            id: id("f"),
            type: "process",
            text: "负责人审核",
            note: "确认内容是否完整",
          },
          {
            id: id("f"),
            type: "decision",
            text: "是否通过？",
            note: "通过进入执行，不通过退回修改",
          },
          {
            id: id("f"),
            type: "process",
            text: "执行并归档",
            note: "记录结果与相关人员",
          },
          { id: id("f"), type: "end", text: "流程完成", note: "" },
        ],
      };
    }
    if (template === "onboarding") {
      return {
        title: "新成员加入流程",
        nodes: [
          { id: id("f"), type: "start", text: "收到加入申请", note: "" },
          {
            id: id("f"),
            type: "process",
            text: "创建账号与权限",
            note: "分配空间角色和文档权限",
          },
          {
            id: id("f"),
            type: "process",
            text: "发送欢迎资料",
            note: "包含团队约定与常用链接",
          },
          {
            id: id("f"),
            type: "process",
            text: "安排首次沟通",
            note: "介绍成员与当前任务",
          },
          { id: id("f"), type: "end", text: "正式开始协作", note: "" },
        ],
      };
    }
    return {
      title: "未命名流程图",
      nodes: [
        { id: id("f"), type: "start", text: "开始", note: "" },
        {
          id: id("f"),
          type: "process",
          text: "下一步",
          note: "点击节点编辑说明",
        },
        { id: id("f"), type: "end", text: "结束", note: "" },
      ],
    };
  }
  if (template === "brainstorm") {
    return {
      title: "想法白板",
      notes: [
        {
          id: id("w"),
          x: 110,
          y: 120,
          text: "我们想解决的问题是什么？",
          color: 0,
        },
        { id: id("w"), x: 430, y: 80, text: "用户最需要的能力", color: 1 },
        { id: id("w"), x: 700, y: 210, text: "可以马上尝试的小实验", color: 2 },
        { id: id("w"), x: 280, y: 370, text: "还需要确认的风险", color: 3 },
      ],
    };
  }
  return {
    title: "未命名白板",
    notes: [{ id: id("w"), x: 180, y: 150, text: "写下第一个想法…", color: 0 }],
  };
}

function record(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new HttpError(400, label + "格式无效。");
  return value as Record<string, unknown>;
}

function text(
  value: unknown,
  max: number,
  label: string,
  required = false
): string {
  if (value === undefined || value === null) {
    if (required) throw new HttpError(400, label + "不能为空。");
    return "";
  }
  if (typeof value !== "string") throw new HttpError(400, label + "格式无效。");
  if (value.length > max)
    throw new HttpError(400, label + "不能超过 " + max + " 个字符。");
  if (required && !value.trim()) throw new HttpError(400, label + "不能为空。");
  return value;
}

function list(value: unknown, max: number, label: string): unknown[] {
  if (!Array.isArray(value)) throw new HttpError(400, label + "格式无效。");
  if (value.length > max)
    throw new HttpError(400, label + "数量超出限制（最多 " + max + " 项）。");
  return value;
}

function index(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/** 只接受各画布/收集表约定的字段，过滤掉未知属性后再写入对象存储。 */
export function normalizeArtifactContent(
  type: ArtifactType,
  raw: unknown
): ArtifactContent {
  const content = record(raw, "内容");
  const title = text(content.title, 200, "标题").trim() || "未命名内容";
  if (type === "form") {
    const fields = list(content.fields, 60, "题目").map((item, position) => {
      const field = record(item, "题目");
      const fieldType = String(field.type || "text");
      if (
        !["text", "textarea", "radio", "checkbox", "select"].includes(fieldType)
      )
        throw new HttpError(400, "题目类型无效。");
      const options =
        fieldType === "text" || fieldType === "textarea"
          ? []
          : list(field.options ?? [], 30, "选项").map(
              (option, optionIndex) =>
                text(option, 120, "选项", true).trim() ||
                "选项 " + (optionIndex + 1)
            );
      return {
        id: text(field.id, 80, "题目标识").trim() || "field_" + position,
        label: text(field.label, 200, "题目名称", true).trim(),
        type: fieldType as ArtifactField["type"],
        required: Boolean(field.required),
        options,
      };
    });
    const fieldIds = new Set(fields.map((field) => field.id));
    if (fieldIds.size !== fields.length)
      throw new HttpError(400, "题目标识不能重复。");
    const responses = list(content.responses ?? [], 1000, "回复").map(
      (item) => {
        const response = record(item, "回复");
        const answersRaw = record(response.answers ?? {}, "回答");
        const answers: Record<string, string> = {};
        for (const field of fields) {
          const answer = answersRaw[field.id];
          if (Array.isArray(answer))
            answers[field.id] = answer
              .map((value) => text(value, 300, "回答"))
              .join("、");
          else if (answer !== undefined)
            answers[field.id] = text(answer, 5000, "回答");
        }
        return {
          id: text(response.id, 80, "回复标识").trim() || id("r"),
          submittedAt:
            text(response.submittedAt, 50, "提交时间") ||
            new Date().toISOString(),
          by: text(response.by, 120, "提交人") || "成员",
          answers,
        };
      }
    );
    return {
      title,
      description: text(content.description, 3000, "说明"),
      fields,
      responses,
    };
  }
  if (type === "mindmap") {
    const rawNodes = list(content.nodes, 300, "节点");
    if (!rawNodes.length)
      throw new HttpError(400, "思维导图至少需要一个中心节点。");
    let nodes = rawNodes.map((item, position) => {
      const node = record(item, "节点");
      return {
        id:
          text(node.id, 80, "节点标识").trim() ||
          (position === 0 ? "root" : id("n")),
        parentId:
          position === 0 ||
          node.parentId === null ||
          node.parentId === undefined
            ? null
            : text(node.parentId, 80, "父节点").trim(),
        text: text(node.text, 500, "节点文字"),
        color: Math.max(
          0,
          Math.min(7, Math.floor(index(node.color, position % 6)))
        ),
      };
    });
    if (nodes[0].id !== "root")
      nodes = nodes
        .map((node) =>
          node.parentId === nodes[0].id ? { ...node, parentId: "root" } : node
        )
        .map((node, position) =>
          position === 0 ? { ...node, id: "root", parentId: null } : node
        );
    const ids = new Set(nodes.map((node) => node.id));
    if (ids.size !== nodes.length)
      throw new HttpError(400, "节点标识不能重复。");
    for (let i = 1; i < nodes.length; i += 1) {
      if (!nodes[i].parentId || !ids.has(nodes[i].parentId!))
        throw new HttpError(400, "节点必须连接到思维导图中的其他节点。");
      let cursor = nodes[i].parentId;
      const seen = new Set([nodes[i].id]);
      while (cursor) {
        if (seen.has(cursor))
          throw new HttpError(400, "思维导图节点不能形成循环。");
        seen.add(cursor);
        const parent = nodes.find((node) => node.id === cursor);
        cursor = parent?.parentId || null;
      }
    }
    return { title, nodes };
  }
  if (type === "flowchart") {
    const nodes = list(content.nodes, 120, "节点").map((item) => {
      const node = record(item, "节点");
      const nodeType = String(node.type || "process");
      if (!["start", "process", "decision", "end"].includes(nodeType))
        throw new HttpError(400, "流程节点类型无效。");
      return {
        id: text(node.id, 80, "节点标识").trim() || id("f"),
        type: nodeType as "start" | "process" | "decision" | "end",
        text: text(node.text, 500, "节点文字"),
        note: text(node.note, 1000, "节点说明"),
      };
    });
    if (!nodes.length) throw new HttpError(400, "流程图至少需要一个节点。");
    if (new Set(nodes.map((node) => node.id)).size !== nodes.length)
      throw new HttpError(400, "节点标识不能重复。");
    return { title, nodes };
  }
  const notes = list(content.notes, 500, "便签").map((item, position) => {
    const note = record(item, "便签");
    return {
      id: text(note.id, 80, "便签标识").trim() || id("w"),
      x: Math.max(
        0,
        Math.min(4000, Math.round(index(note.x, 80 + position * 20)))
      ),
      y: Math.max(
        0,
        Math.min(3000, Math.round(index(note.y, 80 + position * 20)))
      ),
      text: text(note.text, 3000, "便签文字"),
      color: Math.max(
        0,
        Math.min(5, Math.floor(index(note.color, position % 4)))
      ),
    };
  });
  if (new Set(notes.map((note) => note.id)).size !== notes.length)
    throw new HttpError(400, "便签标识不能重复。");
  return { title, notes };
}
