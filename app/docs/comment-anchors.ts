// 文档内联批注锚点：ProseMirror 位置 <-> Yjs RelativePosition（Base64）。
// RelativePosition 由 Yjs 条目 ID 表示，正文被其他人插入/删除时仍能跟随原文字移动；
// 被锚定的文字本身被删除时解析返回 null，批注仍保留在评论面板中（仅不再高亮）。
import * as Y from "yjs";
import type { Editor } from "@tiptap/react";
import { PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { absolutePositionToRelativePosition, relativePositionToAbsolutePosition, ySyncPluginKey } from "@tiptap/y-tiptap";

export type InlineAnchor = { anchorStart?: string | null; anchorEnd?: string | null };
export type AnchoredComment = InlineAnchor & { id: string; parentId?: string | null; resolvedAt?: string | null };

export const commentHighlightKey = new PluginKey<DecorationSet>("yunheCommentHighlights");

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 1) binary += String.fromCharCode(bytes[index]);
  return btoa(binary);
}

function base64ToBytes(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function getSyncState(editor: Editor) {
  try {
    return ySyncPluginKey.getState(editor.state) ?? null;
  } catch {
    return null;
  }
}

export function encodeCommentAnchor(editor: Editor, from: number, to: number): { anchorStart: string; anchorEnd: string } | null {
  if (!Number.isInteger(from) || !Number.isInteger(to) || to <= from) return null;
  const state = getSyncState(editor);
  if (!state) return null;
  try {
    const start = absolutePositionToRelativePosition(from, state.type, state.binding.mapping);
    const end = absolutePositionToRelativePosition(to, state.type, state.binding.mapping);
    return {
      anchorStart: bytesToBase64(Y.encodeRelativePosition(start)),
      anchorEnd: bytesToBase64(Y.encodeRelativePosition(end)),
    };
  } catch {
    return null;
  }
}

export function decodeCommentAnchor(editor: Editor, anchor: InlineAnchor): { from: number; to: number } | null {
  if (!anchor.anchorStart || !anchor.anchorEnd) return null;
  const state = getSyncState(editor);
  if (!state) return null;
  try {
    const start = relativePositionToAbsolutePosition(
      state.doc,
      state.type,
      Y.decodeRelativePosition(base64ToBytes(anchor.anchorStart)),
      state.binding.mapping,
    );
    const end = relativePositionToAbsolutePosition(
      state.doc,
      state.type,
      Y.decodeRelativePosition(base64ToBytes(anchor.anchorEnd)),
      state.binding.mapping,
    );
    if (start === null || end === null || end <= start) return null;
    const max = editor.state.doc.content.size;
    const from = Math.max(0, Math.min(max, start));
    const to = Math.max(from, Math.min(max, end));
    return to > from ? { from, to } : null;
  } catch {
    return null;
  }
}

/** 为未解决且仍能解析的主评论生成正文内高亮装饰；activeId 对应评论使用强调样式。 */
export function buildCommentDecorations(editor: Editor, comments: AnchoredComment[], activeId: string | null = null): DecorationSet {
  const doc = editor.state.doc;
  if (!getSyncState(editor)) return DecorationSet.empty;
  const decorations: Decoration[] = [];
  for (const comment of comments) {
    if (comment.parentId || comment.resolvedAt) continue;
    const range = decodeCommentAnchor(editor, comment);
    if (!range) continue;
    decorations.push(
      Decoration.inline(range.from, range.to, {
        class: comment.id === activeId ? "comment-highlight active" : "comment-highlight",
        "data-comment-id": comment.id,
        title: "点击查看批注",
      }),
    );
  }
  return DecorationSet.create(doc, decorations);
}
