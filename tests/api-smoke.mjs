import assert from "node:assert/strict";
import http from "node:http";
import { registerCookieUser } from "./_api-auth.mjs";

const base = new URL(process.argv[2] || "http://127.0.0.1:8787").origin;
assert.ok(
  ["127.0.0.1", "localhost"].includes(new URL(base).hostname),
  "Run only against a local preview"
);
const run = `qa_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
const alice = await registerCookieUser(base, {
  name: "Alice",
  email: `${run}_alice@example.test`,
});
const bob = await registerCookieUser(base, {
  name: "Bob",
  email: `${run}_bob@example.test`,
});
const charlie = await registerCookieUser(base, {
  name: "Charlie",
  email: `${run}_charlie@example.test`,
});
let checks = 0;
const pass = (name) => {
  checks++;
  console.log(`PASS ${checks}: ${name}`);
};

async function request(user, path, options = {}, attempt = 1) {
  const {
    method = "GET",
    data,
    form,
    origin = base,
    headers = {},
    expected = 200,
  } = options;
  const h = new Headers(headers);
  h.set("connection", "close");
  if (user) {
    h.set("cookie", user.cookie);
  }
  if (method !== "GET" && origin) h.set("origin", origin);
  if (data !== undefined) h.set("content-type", "application/json");
  let payload =
    data === undefined ? undefined : Buffer.from(JSON.stringify(data));
  if (form) {
    const encoded = new Response(form);
    h.set("content-type", encoded.headers.get("content-type"));
    payload = Buffer.from(await encoded.arrayBuffer());
  }
  if (payload) h.set("content-length", String(payload.length));
  let response;
  try {
    response = await new Promise((resolve, reject) => {
      const req = http.request(
        `${base}${path}`,
        { method, headers: Object.fromEntries(h), agent: false },
        (res) => {
          const chunks = [];
          res.on("data", (c) => chunks.push(c));
          res.on("end", () =>
            resolve(
              new Response(Buffer.concat(chunks), {
                status: res.statusCode,
                headers: res.headers,
              })
            )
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
    const retryable =
      error &&
      (error.code === "ETIMEDOUT" ||
        error.code === "ECONNRESET" ||
        /Timeout/.test(error.message || ""));
    if (retryable && attempt < 3) {
      await new Promise((r) => setTimeout(r, 300 * attempt));
      return request(user, path, options, attempt + 1);
    }
    throw error;
  }
  const text = await response.text();
  if (
    response.status === 503 &&
    /worker restarted/i.test(text) &&
    attempt < 3
  ) {
    await new Promise((r) => setTimeout(r, 350 * attempt));
    return request(user, path, options, attempt + 1);
  }
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  assert.ok(
    [expected].flat().includes(response.status),
    `${method} ${path}: expected ${expected}, got ${
      response.status
    }: ${text.slice(0, 500)}`
  );
  return { response, body };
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
async function folder(user, name, parentId = null, spaceId = null) {
  const result = await request(user, "/api/files", {
    method: "POST",
    data: { kind: "folder", name, parentId, ...(spaceId ? { spaceId } : {}) },
    expected: [200, 201],
  });
  const id = result.body.id || result.body.file?.id;
  assert.ok(
    id,
    `Folder response must include id: ${JSON.stringify(result.body)}`
  );
  return id;
}
async function upload(
  user,
  name,
  text,
  parentId = null,
  expected = [200, 201],
  spaceId = null
) {
  const form = new FormData();
  form.append("file", new Blob([text], { type: "text/html" }), name);
  if (parentId) form.append("parentId", parentId);
  if (spaceId) form.append("spaceId", spaceId);
  const result = await request(user, "/api/files", {
    method: "POST",
    form,
    expected,
  });
  return result.body.id || result.body.file?.id;
}
const row = (s, id) => {
  const file = s.files.find((f) => f.id === id);
  assert.ok(file, `File ${id} missing from state`);
  return file;
};

await request(null, "/api/state", { expected: 401 });
await request(null, "/api/files", {
  method: "POST",
  data: { kind: "folder", name: "anonymous" },
  expected: 401,
});
pass("anonymous requests cannot access or mutate private workspaces");

const initialAlice = await state(alice);
const initialBob = await state(bob);
const initialCharlie = await state(charlie);
const aliceSpaceId = initialAlice.workspace.id;
assert.equal(initialAlice.workspace.role, "owner");
assert.notEqual(initialAlice.workspace.id, initialBob.workspace.id);
assert.notEqual(initialAlice.workspace.id, initialCharlie.workspace.id);
pass("new identities receive separate owner workspaces");

const root = await folder(alice, `共享项目-${run}`);
const nested = await folder(alice, "子文件夹", root);
const content = "<script>window.untrusted = true;</script>\n中文协作文件内容";
const fileId = await upload(alice, "协作样例.html", content, nested);
assert.ok(fileId);
let download = await request(alice, `/api/files/${fileId}`);
assert.equal(download.body, content);
assert.match(
  download.response.headers.get("content-disposition") || "",
  /^attachment;/
);
assert.equal(
  download.response.headers.get("x-content-type-options"),
  "nosniff"
);
assert.match(download.response.headers.get("cache-control") || "", /no-store/);
pass("owner uploads real bytes and downloads safely as private attachments");

const outsiderFolder = await folder(charlie, "外部私有文件夹");
const outsiderFile = await upload(
  charlie,
  "private.txt",
  "private payload",
  outsiderFolder
);
await request(bob, `/api/files/${fileId}`, { expected: 404 });
await patch(bob, fileId, { name: "illicit.txt" }, 404);
await patch(bob, fileId, { starred: true }, 404);
await request(bob, `/api/files/${fileId}/comments`, { expected: 404 });
await request(bob, `/api/files/${fileId}/comments`, {
  method: "POST",
  data: { body: "unauthorized" },
  expected: 404,
});
await request(bob, `/api/files/${fileId}`, { method: "DELETE", expected: 404 });
await patch(alice, fileId, { parentId: outsiderFolder }, 404);
await request(alice, `/api/files/${outsiderFile}`, { expected: 404 });
pass(
  "download, edit, star, comments, deletion and move enforce workspace boundaries"
);

await request(alice, "/api/files", {
  method: "POST",
  data: { kind: "folder", name: "csrf" },
  origin: "https://attacker.example",
  expected: 403,
});
await request(alice, "/api/files", {
  method: "POST",
  data: { kind: "folder", name: "csrf" },
  origin: null,
  expected: 403,
});
await request(alice, "/api/files", {
  method: "POST",
  data: { kind: "folder", name: "csrf" },
  headers: { "sec-fetch-site": "cross-site" },
  expected: 403,
});
pass("mutations reject missing Origin, foreign Origin and cross-site requests");

await patch(alice, root, { parentId: nested }, 400);
await patch(alice, nested, { parentId: nested }, 400);
await request(alice, "/api/files", {
  method: "POST",
  data: { kind: "folder", name: "../unsafe" },
  expected: 400,
});
await folder(alice, "唯一名称", root);
await request(alice, "/api/files", {
  method: "POST",
  data: { kind: "folder", name: "唯一名称", parentId: root },
  expected: 409,
});
pass("folder cycles, invalid names and existing sibling names are rejected");

const viewerInvite = (
  await request(alice, "/api/invites", {
    method: "POST",
    data: { role: "viewer" },
    expected: [200, 201],
  })
).body;
assert.ok(viewerInvite.token && viewerInvite.expiresAt);
await request(bob, "/api/join", {
  method: "POST",
  data: { token: viewerInvite.token },
  expected: [200, 201],
});
const viewerState = await state(bob, aliceSpaceId);
assert.equal(viewerState.workspace.id, initialAlice.workspace.id);
assert.equal(viewerState.workspace.role, "viewer");
assert.equal((await request(bob, `/api/files/${fileId}`)).body, content);
await request(bob, "/api/files", {
  method: "POST",
  data: { kind: "folder", name: "viewer folder", spaceId: aliceSpaceId },
  expected: 403,
});
await upload(bob, "viewer.html", "not allowed", null, 403, aliceSpaceId);
await patch(bob, fileId, { name: "viewer rename" }, 403);
await patch(bob, fileId, { trashed: true }, 403);
await request(bob, `/api/files/${fileId}/comments`, {
  method: "POST",
  data: { body: "not allowed" },
  expected: 403,
});
await request(bob, "/api/invites", {
  method: "POST",
  data: { role: "editor", spaceId: aliceSpaceId },
  expected: 403,
});
await request(bob, `/api/members/${alice.id}`, {
  method: "PATCH",
  data: { role: "viewer", spaceId: aliceSpaceId },
  expected: 403,
});
await patch(bob, fileId, { starred: true });
assert.equal(row(await state(bob, aliceSpaceId), fileId).starred, true);
assert.equal(row(await state(alice), fileId).starred, false);
pass(
  "viewer can read/download/star personally but cannot write, comment or manage members"
);

const editorInvite = (
  await request(alice, "/api/invites", {
    method: "POST",
    data: { role: "editor" },
    expected: [200, 201],
  })
).body;
await request(charlie, "/api/join", {
  method: "POST",
  data: { token: editorInvite.token },
  expected: [200, 201],
});
assert.equal((await state(charlie, aliceSpaceId)).workspace.role, "editor");
const editorFile = await upload(
  charlie,
  "编辑者文件.html",
  "editor data",
  root,
  [200, 201],
  aliceSpaceId
);
await patch(charlie, editorFile, { name: "已改名.html" });
await request(charlie, `/api/files/${fileId}/comments`, {
  method: "POST",
  data: { body: "请查看这个版本。" },
  expected: [200, 201],
});
const comments = (await request(bob, `/api/files/${fileId}/comments`)).body
  .comments;
assert.ok(comments.some((c) => c.body === "请查看这个版本。"));
await request(charlie, "/api/invites", {
  method: "POST",
  data: { role: "viewer", spaceId: aliceSpaceId },
  expected: 403,
});
await request(
  charlie,
  `/api/members/${bob.id}?spaceId=${encodeURIComponent(aliceSpaceId)}`,
  { method: "DELETE", expected: 403 }
);
await patch(charlie, editorFile, { trashed: true });
await request(charlie, `/api/files/${editorFile}`, {
  method: "DELETE",
  expected: 403,
});
await patch(charlie, editorFile, { trashed: false });
pass(
  "editor can upload/rename/comment/trash/restore but cannot administer or permanently delete"
);

const separatelyTrashed = await upload(
  alice,
  "单独删除.html",
  "remain deleted",
  nested
);
await patch(alice, separatelyTrashed, { trashed: true });
await patch(alice, root, { trashed: true });
const trashedState = await state(alice);
assert.equal(row(trashedState, root).trashed, true);
assert.equal(row(trashedState, nested).trashed, true);
assert.equal(row(trashedState, fileId).trashed, true);
await request(alice, `/api/files/${fileId}`, { expected: 404 });
await patch(alice, root, { trashed: false });
const restoredState = await state(alice);
assert.equal(row(restoredState, root).trashed, false);
assert.equal(row(restoredState, nested).trashed, false);
assert.equal(row(restoredState, fileId).trashed, false);
assert.equal(row(restoredState, separatelyTrashed).trashed, true);
assert.equal((await request(bob, `/api/files/${fileId}`)).body, content);
pass(
  "folder trash cascades and restore preserves files already deleted separately"
);

await request(alice, `/api/members/${alice.id}`, {
  method: "PATCH",
  data: { role: "viewer" },
  expected: [400, 403],
});
await request(alice, `/api/members/${alice.id}`, {
  method: "DELETE",
  expected: [400, 403],
});
await request(alice, `/api/members/${charlie.id}`, {
  method: "PATCH",
  data: { role: "viewer" },
});
assert.equal((await state(charlie, aliceSpaceId)).workspace.role, "viewer");
await patch(charlie, fileId, { name: "downgraded-write" }, 403);
await request(charlie, "/api/join", {
  method: "POST",
  data: { token: editorInvite.token },
  expected: [200, 400, 403, 404, 409],
});
assert.equal(
  (await state(charlie, aliceSpaceId)).workspace.role,
  "viewer",
  "Replaying an old invitation must not undo an owner role downgrade"
);
await request(alice, `/api/members/${bob.id}`, { method: "DELETE" });
assert.equal((await state(bob)).workspace.id, initialBob.workspace.id);
await request(bob, `/api/files/${fileId}`, { expected: 404 });
await request(bob, "/api/join", {
  method: "POST",
  data: { token: viewerInvite.token },
  expected: [400, 403, 404, 409, 410],
});
assert.equal(
  (await state(bob)).workspace.id,
  initialBob.workspace.id,
  "Replaying an old invitation must not undo member removal"
);
await request(bob, "/api/join", {
  method: "POST",
  data: { token: "not-a-valid-token" },
  expected: [400, 404],
});
pass(
  "owner remains protected and role downgrade/removal cannot be bypassed with old invitations"
);

await patch(alice, root, { trashed: true });
await request(alice, `/api/files/${root}`, { method: "DELETE" });
const deletedState = await state(alice);
assert.ok(
  !deletedState.files.some((f) =>
    [root, nested, fileId, separatelyTrashed, editorFile].includes(f.id)
  )
);
await request(alice, `/api/files/${fileId}`, { expected: 404 });
assert.ok(deletedState.activities.length > 0);
pass(
  "owner permanent folder deletion removes descendants and records activity"
);

console.log(`\nAll ${checks} integration groups passed (${run}).`);
