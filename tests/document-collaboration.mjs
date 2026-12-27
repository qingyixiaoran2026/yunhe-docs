import assert from "node:assert/strict";
import http from "node:http";
import { randomUUID } from "node:crypto";
import * as Y from "yjs";
import { registerCookieUser } from "./_api-auth.mjs";

// 本地构建 Worker 协作集成测试：通过真实邮箱注册获取 HttpOnly 会话 Cookie。
// Usage: node tests/document-collaboration.mjs http://127.0.0.1:<worker-port>
const address = new URL(
  process.argv[2] || process.env.DOCS_TEST_BASE_URL || "http://127.0.0.1:8787"
);
assert.equal(address.protocol, "http:", "Use a local HTTP Worker");
assert.ok(
  ["127.0.0.1", "localhost"].includes(address.hostname),
  "Run only against a local Worker"
);
assert.equal(address.pathname, "/", "Base URL must not contain a path");
assert.ok(
  !address.username && !address.password && !address.search && !address.hash,
  "Use an unadorned local URL"
);
const base = address.origin;
const run = `docs_qa_${Date.now()}_${randomUUID().slice(0, 8)}`;
const alice = await registerCookieUser(base, {
  name: "Alice",
  email: `${run}_alice@example.test`,
});
const bob = await registerCookieUser(base, {
  name: "Bob",
  email: `${run}_bob@example.test`,
});
const viewer = await registerCookieUser(base, {
  name: "Viewer",
  email: `${run}_viewer@example.test`,
});
const outsider = await registerCookieUser(base, {
  name: "Outsider",
  email: `${run}_outsider@example.test`,
});
let checks = 0;
const pass = (name) => console.log(`PASS ${++checks}: ${name}`);

async function request(
  user,
  path,
  {
    method = "GET",
    data,
    raw,
    origin = base,
    headers = {},
    expected = 200,
  } = {}
) {
  const h = new Headers(headers);
  h.set("connection", "close");
  if (user) {
    h.set("cookie", user.cookie);
  }
  if (method !== "GET" && origin) h.set("origin", origin);
  if (data !== undefined) h.set("content-type", "application/json");
  const payload =
    raw !== undefined
      ? Buffer.from(raw)
      : data !== undefined
      ? Buffer.from(JSON.stringify(data))
      : undefined;
  if (payload) h.set("content-length", String(payload.length));
  let result;
  for (let attempt = 1; ; attempt += 1) {
    try {
      result = await new Promise((resolve, reject) => {
        const req = http.request(
          `${base}${path}`,
          { method, headers: Object.fromEntries(h), agent: false },
          (res) => {
            const chunks = [];
            res.on("data", (chunk) => chunks.push(chunk));
            res.on("end", () =>
              resolve({
                status: res.statusCode,
                headers: new Headers(res.headers),
                text: Buffer.concat(chunks).toString("utf8"),
              })
            );
            res.on("error", reject);
          }
        );
        req.setTimeout(15000, () =>
          req.destroy(new Error(`Timeout: ${method} ${path}`))
        );
        req.on("error", reject);
        req.end(payload);
      });
    } catch (error) {
      const retryableErr =
        error &&
        (error.code === "ETIMEDOUT" ||
          error.code === "ECONNRESET" ||
          /Timeout/.test(error.message || ""));
      if (retryableErr && attempt < 4) {
        await new Promise((resolve) => setTimeout(resolve, 400 * attempt));
        continue;
      }
      throw error;
    }
    const retryable =
      result.status === 503 && /worker restarted/i.test(result.text);
    if (retryable && attempt < 4) {
      await new Promise((resolve) => setTimeout(resolve, 400 * attempt));
      continue;
    }
    break;
  }
  assert.ok(
    [expected].flat().includes(result.status),
    `${method} ${path}: expected ${expected}, got ${
      result.status
    }: ${result.text.slice(0, 500)}`
  );
  try {
    result.body = JSON.parse(result.text);
  } catch {
    result.body = result.text;
  }
  return result;
}

const state = async (user, spaceId) =>
  (
    await request(
      user,
      "/api/state" + (spaceId ? `?spaceId=${encodeURIComponent(spaceId)}` : "")
    )
  ).body;
const patch = (user, id, data, expected = 200) =>
  request(user, `/api/files/${id}`, { method: "PATCH", data, expected });
const encoded = (update) => Buffer.from(update).toString("base64");
const decoded = (update) => new Uint8Array(Buffer.from(update, "base64"));
const submit = (user, id, update, updateId = randomUUID(), options = {}) =>
  request(user, `/api/documents/${id}/updates`, {
    method: "POST",
    data: { updateId, update: encoded(update) },
    ...options,
  });
const content = (doc) => doc.getXmlFragment("default").toString();

function capture(doc, change) {
  const updates = [];
  const listener = (update) => updates.push(update);
  doc.on("update", listener);
  try {
    doc.transact(change, "test-local");
  } finally {
    doc.off("update", listener);
  }
  assert.equal(
    updates.length,
    1,
    "Each test action must produce one Yjs update"
  );
  return updates[0];
}

async function readAll(user, id, docs = [], { after = 0, limit = 100 } = {}) {
  const rows = [];
  let cursor = after,
    pages = 0,
    last;
  do {
    assert.ok(++pages <= 1000, "Pagination must terminate");
    last = (
      await request(user, `/api/documents/${id}?after=${cursor}&limit=${limit}`)
    ).body;
    assert.ok(Array.isArray(last.updates));
    assert.ok(last.updates.length <= limit);
    for (const row of last.updates) {
      assert.ok(
        row.seq > cursor,
        "Updates must be strictly ordered and advance the read cursor"
      );
      cursor = row.seq;
      for (const doc of docs)
        Y.applyUpdate(doc, decoded(row.update), "test-remote");
      rows.push(row);
    }
    assert.equal(
      last.cursor,
      cursor,
      "Cursor must equal the last returned sequence"
    );
    assert.ok(
      !last.hasMore || last.updates.length === limit,
      "A partial page cannot advertise more updates"
    );
  } while (last.hasMore);
  return { rows, cursor, pages, last };
}

async function invite(user, role) {
  const invitation = (
    await request(alice, "/api/invites", {
      method: "POST",
      data: { role },
      expected: [200, 201],
    })
  ).body;
  assert.ok(invitation.token);
  await request(user, "/api/join", {
    method: "POST",
    data: { token: invitation.token },
    expected: [200, 201],
  });
  assert.equal((await state(user, aliceSpaceId)).workspace.role, role);
}

await request(null, "/api/documents", {
  method: "POST",
  data: { name: "anonymous" },
  expected: 401,
});
const [ownerState, bobState, viewerState, outsiderState] = await Promise.all(
  [alice, bob, viewer, outsider].map((user) => state(user))
);
const aliceSpaceId = ownerState.workspace.id;
assert.equal(ownerState.workspace.role, "owner");
assert.equal(
  new Set(
    [ownerState, bobState, viewerState, outsiderState].map(
      (s) => s.workspace.id
    )
  ).size,
  4
);
const folder = (
  await request(alice, "/api/files", {
    method: "POST",
    data: { kind: "folder", name: run },
    expected: [200, 201],
  })
).body.id;
assert.ok(folder);
const created = (
  await request(alice, "/api/documents", {
    method: "POST",
    data: { name: "协作验收", template: "blank", parentId: folder },
    expected: 201,
  })
).body;
assert.equal(created.mime, "application/vnd.yunhe.document");
const id = created.id;
assert.ok(id);
await request(null, `/api/documents/${id}`, { expected: 401 });
await request(outsider, `/api/documents/${id}`, { expected: 404 });
pass("document creation is authenticated and workspace-scoped");

await invite(bob, "editor");
await invite(viewer, "viewer");
const a = new Y.Doc(),
  b = new Y.Doc();
let snapshot = await readAll(alice, id, [a, b]);
assert.equal(snapshot.rows.length, 1);
assert.equal(a.getXmlFragment("default").length, 1);
assert.equal(a.getXmlFragment("default").get(0).nodeName, "paragraph");
assert.equal(snapshot.last.role, "owner");
assert.equal((await readAll(bob, id)).last.role, "editor");
assert.equal((await readAll(viewer, id)).last.role, "viewer");
pass(
  "owner, editor and viewer receive the same initialized document with distinct permissions"
);

const seed = capture(a, () => {
  const text = new Y.XmlText();
  text.insert(0, "共同起点：");
  a.getXmlFragment("default").get(0).insert(0, [text]);
});
await submit(alice, id, seed);
snapshot = await readAll(bob, id, [a, b], { after: snapshot.cursor });
assert.equal(content(a), content(b));
const beforeConcurrent = snapshot.cursor;
// Both clients edit the same text position before receiving the other's change.
const updateA = capture(a, () =>
  a.getXmlFragment("default").get(0).get(0).insert(5, "甲方意见")
);
const updateB = capture(b, () =>
  b.getXmlFragment("default").get(0).get(0).insert(5, "乙方意见")
);
const updateAId = randomUUID(),
  updateBId = randomUUID();
const [ackA, ackB] = await Promise.all([
  submit(alice, id, updateA, updateAId),
  submit(bob, id, updateB, updateBId),
]);
assert.notEqual(ackA.body.seq, ackB.body.seq);
assert.equal(ackA.body.duplicate, false);
assert.equal(ackB.body.duplicate, false);
const merged = await readAll(alice, id, [a, b], { after: beforeConcurrent });
assert.equal(
  merged.rows.length,
  2,
  "Read cursor must retain both concurrent updates, regardless of POST acknowledgement order"
);
assert.equal(content(a), content(b));
assert.match(content(a), /甲方意见/);
assert.match(content(a), /乙方意见/);
pass(
  "two authenticated writers concurrently edit one paragraph and converge without lost text"
);

const beforeRetry = (await state(alice)).files.find((file) => file.id === id);
const retry = await submit(alice, id, updateA, updateAId);
assert.equal(retry.body.seq, ackA.body.seq);
assert.equal(retry.body.duplicate, true);
await submit(alice, id, updateB, updateAId, { expected: 409 });
assert.equal((await readAll(alice, id)).rows.length, 4);
const afterRetry = (await state(alice)).files.find((file) => file.id === id);
assert.equal(
  afterRetry.size,
  beforeRetry.size,
  "Retries and conflicts must not inflate file size"
);
assert.equal(
  afterRetry.updatedAt,
  beforeRetry.updatedAt,
  "Retries must not change document modification time"
);
pass(
  "same update retry is idempotent; reusing its identifier with different content is rejected"
);

const fresh = new Y.Doc();
const paged = await readAll(viewer, id, [fresh], { limit: 1 });
assert.equal(paged.pages, 4);
assert.equal(new Set(paged.rows.map((row) => row.updateId)).size, 4);
assert.equal(content(fresh), content(a));
const empty = await readAll(viewer, id, [], { after: paged.cursor, limit: 1 });
assert.equal(empty.rows.length, 0);
assert.equal(empty.cursor, paged.cursor);
pass(
  "one-update pagination is gap-free and a fresh client reconstructs all persisted edits"
);

const download = await request(viewer, `/api/files/${id}`);
assert.match(download.text, /共同起点/);
assert.match(download.text, /甲方意见/);
assert.match(download.text, /乙方意见/);
assert.ok(
  !download.text.includes("<paragraph>"),
  "Export must contain plain text, not the Yjs XML representation"
);
assert.match(download.headers.get("content-type"), /^text\/plain/);
assert.match(download.headers.get("content-disposition"), /^attachment;/);
assert.match(download.headers.get("content-disposition"), /\.txt/);
assert.match(download.headers.get("cache-control"), /no-store/);
assert.equal(download.headers.get("x-content-type-options"), "nosniff");
pass(
  "viewer exports merged document content as a private plain-text attachment"
);

await submit(viewer, id, updateA, randomUUID(), { expected: 403 });
await request(viewer, "/api/documents", {
  method: "POST",
  data: { name: "viewer creation", spaceId: aliceSpaceId },
  expected: 403,
});
await patch(viewer, id, { name: "viewer rename" }, 403);
await submit(outsider, id, updateA, randomUUID(), { expected: 404 });
await request(outsider, `/api/files/${id}`, { expected: 404 });
const clientA = randomUUID(),
  clientA2 = randomUUID(),
  clientV = randomUUID();
for (const [user, clientId] of [
  [alice, clientA],
  [alice, clientA2],
  [viewer, clientV],
]) {
  await request(user, `/api/documents/${id}/presence`, {
    method: "POST",
    data: { clientId },
  });
}
await request(viewer, `/api/documents/${id}/presence`, {
  method: "POST",
  data: { clientId: clientV },
});
const presence = (await readAll(alice, id, [], { after: paged.cursor })).last
  .presence;
assert.equal(presence.find((p) => p.userId === alice.id)?.clientCount, 2);
assert.equal(presence.find((p) => p.userId === viewer.id)?.clientCount, 1);
await request(outsider, `/api/documents/${id}/presence`, {
  method: "POST",
  data: { clientId: randomUUID() },
  expected: 404,
});
pass(
  "viewers cannot mutate documents; presence counts users' separate sessions and excludes outsiders"
);

for (const origin of [null, "https://attacker.example"]) {
  await submit(alice, id, updateA, randomUUID(), { origin, expected: 403 });
  await request(alice, `/api/documents/${id}/presence`, {
    method: "POST",
    data: { clientId: randomUUID() },
    origin,
    expected: 403,
  });
}
await submit(alice, id, updateA, randomUUID(), {
  headers: { "sec-fetch-site": "cross-site" },
  expected: 403,
});
await request(alice, "/api/documents", {
  method: "POST",
  data: { name: "csrf" },
  origin: null,
  expected: 403,
});
pass(
  "document creation, updates and presence reject missing or foreign mutation origins"
);

for (const data of [
  { updateId: "invalid", update: encoded(updateA) },
  { updateId: randomUUID(), update: "not-base64" },
  { updateId: randomUUID(), update: "////" },
  { updateId: randomUUID(), update: "" },
])
  await request(alice, `/api/documents/${id}/updates`, {
    method: "POST",
    data,
    expected: 400,
  });
await request(alice, `/api/documents/${id}/updates`, {
  method: "POST",
  raw: "{broken",
  headers: { "content-type": "application/json" },
  expected: 400,
});
await request(alice, `/api/documents/${id}/updates`, {
  method: "POST",
  raw: JSON.stringify({ updateId: randomUUID(), update: encoded(updateA) }),
  headers: { "content-type": "text/plain" },
  expected: 400,
});
await request(alice, `/api/documents/${id}/updates`, {
  method: "POST",
  data: { updateId: randomUUID(), update: "A".repeat(180001) },
  expected: 413,
});
for (const query of [
  "after=-1",
  "after=1.5",
  "after=bad",
  "limit=0",
  "limit=101",
  "limit=1.5",
]) {
  await request(alice, `/api/documents/${id}?${query}`, { expected: 400 });
}
await request(alice, `/api/documents/${id}/presence`, {
  method: "POST",
  data: { clientId: "bad" },
  expected: 400,
});
assert.equal(
  (await readAll(alice, id)).rows.length,
  4,
  "Rejected requests must not append updates"
);
pass(
  "invalid cursors, malformed Yjs data, bad sessions, wrong content types and oversized bodies are rejected"
);

for (const [template, expectedText] of [
  ["meeting", "讨论议题"],
  ["plan", "里程碑"],
]) {
  const templateId = (
    await request(bob, "/api/documents", {
      method: "POST",
      data: {
        name: `${template} template`,
        template,
        parentId: folder,
        spaceId: aliceSpaceId,
      },
      expected: 201,
    })
  ).body.id;
  const doc = new Y.Doc();
  await readAll(bob, templateId, [doc]);
  assert.match(content(doc), new RegExp(expectedText));
  assert.equal(doc.getXmlFragment("default").get(0).nodeName, "heading");
  assert.equal(doc.getXmlFragment("default").get(0).getAttribute("level"), 2);
  doc.destroy();
}
await request(alice, "/api/documents", {
  method: "POST",
  data: { name: "invalid", template: "unknown" },
  expected: 400,
});
await request(alice, "/api/documents", {
  method: "POST",
  data: { name: "../invalid" },
  expected: 400,
});
await request(alice, "/api/documents", {
  method: "POST",
  data: { name: created.name, parentId: folder },
  expected: 409,
});
await request(alice, `/api/documents/${folder}`, { expected: 400 });
pass(
  "editors create structured meeting and project templates; invalid templates, names and duplicate siblings are rejected"
);

// A shared document link resolves its own workspace, not whichever home space
// the recipient most recently selected. Personal ownership must not leak into
// the shared document's viewer role.
for (const [user, personalId] of [
  [bob, bobState.workspace.id],
  [viewer, viewerState.workspace.id],
]) {
  await request(user, "/api/workspaces", {
    method: "PATCH",
    data: { id: personalId },
  });
  assert.equal((await state(user)).workspace.id, personalId);
}
const editorLink = await readAll(bob, id);
assert.equal(editorLink.last.workspace.id, ownerState.workspace.id);
assert.equal(editorLink.last.role, "editor");
assert.equal((await readAll(viewer, id)).last.role, "viewer");
const linkedEdit = capture(b, () => {
  const text = b.getXmlFragment("default").get(0).get(0);
  text.insert(text.length, "；从分享链接继续编辑");
});
await submit(bob, id, linkedEdit);
await readAll(alice, id, [a, b]);
assert.equal(content(a), content(b));
await patch(bob, id, { name: "分享链接编辑完成" });
assert.equal(
  (await readAll(viewer, id)).last.document.name,
  "分享链接编辑完成"
);
await request(bob, `/api/files/${id}/comments`, {
  method: "POST",
  data: { body: "在个人空间打开分享链接后仍可评论。" },
  expected: 201,
});
const linkedComments = (await request(viewer, `/api/files/${id}/comments`)).body
  .comments;
assert.ok(
  linkedComments.some(
    (comment) =>
      comment.body === "在个人空间打开分享链接后仍可评论。" &&
      comment.userId === bob.id
  )
);
assert.match(
  (await request(viewer, `/api/files/${id}`)).text,
  /从分享链接继续编辑/
);
await request(viewer, `/api/documents/${id}/presence`, {
  method: "POST",
  data: { clientId: clientV },
});
await submit(viewer, id, linkedEdit, randomUUID(), { expected: 403 });
await patch(viewer, id, { name: "personal owner escalation" }, 403);
await request(viewer, `/api/files/${id}/comments`, {
  method: "POST",
  data: { body: "personal owner escalation" },
  expected: 403,
});
await request(viewer, `/api/files/${id}`, { method: "DELETE", expected: 403 });
assert.equal(
  (await state(bob)).workspace.id,
  bobState.workspace.id,
  "Opening a shared document must not silently switch the home workspace"
);
assert.equal((await state(viewer)).workspace.id, viewerState.workspace.id);
pass(
  "shared document links work from another active workspace and always use the document's actual member role"
);

// Permissions must be checked on every save, even for a client holding valid prior state.
await request(alice, `/api/members/${bob.id}`, {
  method: "PATCH",
  data: { role: "viewer" },
});
assert.equal((await readAll(bob, id)).last.role, "viewer");
await submit(bob, id, updateB, randomUUID(), { expected: 403 });
await request(alice, `/api/members/${viewer.id}`, { method: "DELETE" });
await request(viewer, `/api/documents/${id}`, { expected: 404 });
await request(viewer, `/api/documents/${id}/presence`, {
  method: "POST",
  data: { clientId: clientV },
  expected: 404,
});
const afterRemoval = (await readAll(alice, id)).last.presence;
assert.ok(
  !afterRemoval.some((p) => p.userId === viewer.id),
  "Removed members must immediately disappear from presence"
);
assert.equal((await readAll(alice, id)).rows.length, 5);
pass(
  "role downgrade blocks stale clients' writes and member removal immediately revokes reads and presence"
);

await patch(alice, id, { trashed: true });
await request(alice, `/api/documents/${id}`, { expected: 404 });
await submit(alice, id, updateA, randomUUID(), { expected: 404 });
await request(alice, `/api/documents/${id}/presence`, {
  method: "POST",
  data: { clientId: clientA },
  expected: 404,
});
await patch(alice, id, { trashed: false });
const restored = new Y.Doc();
await readAll(alice, id, [restored]);
assert.equal(content(restored), content(a));
pass(
  "trashed documents reject sync and presence; restoring preserves the merged document"
);

await patch(alice, folder, { trashed: true });
await request(alice, `/api/files/${folder}`, { method: "DELETE" });
await request(alice, `/api/documents/${id}`, { expected: 404 });
await request(alice, `/api/files/${id}`, { expected: 404 });
assert.ok(
  !(await state(alice)).files.some(
    (file) => file.id === folder || file.id === id || file.parentId === folder
  )
);
pass(
  "permanent deletion removes the test document tree and prevents further access"
);

for (const doc of [a, b, fresh, restored]) doc.destroy();
console.log(`\nAll ${checks} document collaboration groups passed (${run}).`);
console.log(
  "Scope: local Worker API and real Yjs clients; browser editor behavior, offline draft recovery and remote network transport require separate UI verification."
);
