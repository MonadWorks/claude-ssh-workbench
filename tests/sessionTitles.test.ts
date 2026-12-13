import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

test("sidebar names survive restart, stale scans and native conversation switches without opening SSH", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "workbench-names-"));
  process.env.WORKBENCH_STATE_DIR = dir;
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = await import("../server/sessions.ts");
  const draft = store.createSession({ cwd: "C:\\Demo" });
  const row = { id: draft.id, cwd: draft.cwd, title: "Original", size: 200,
    updatedAt: "2026-01-02T00:00:00Z", lastUserAt: 200 };
  const other = { ...row, id: "11111111-2222-4333-8444-555555555555", lastUserAt: 300 };
  store.syncHistory({ sessions: [other], unchanged: [] });
  store.renameConversation(draft.id, "第一版");
  store.renameConversation(other.id, "无终端历史");
  assert.equal(store.sessions.size, 1);
  assert.throws(() => store.renameConversation(draft.id, " \n "));
  assert.throws(() => store.renameConversation("wrong", "name"));
  store.renameConversation(draft.id, "第二版");
  store.syncHistory({ sessions: [{ ...row, title: "第一版" }], unchanged: [other.id], renamed: { [draft.id]: "第一版" } });
  assert.equal(draft.title, "第二版");
  const recovered = await import(new URL("../server/sessions.ts?restart", import.meta.url).href) as typeof store;
  assert.deepEqual(recovered.pendingTitles, { [draft.id]: "第二版", [other.id]: "无终端历史" });
  recovered.syncHistory({ sessions: [{ ...row, title: "第二版" }, { ...other, title: "无终端历史" }], unchanged: [],
    renamed: { [draft.id]: "第二版", [other.id]: "无终端历史" } });
  assert.deepEqual(recovered.pendingTitles, {});
  assert.deepEqual(recovered.history.map((h) => [h.title, h.lastUserAt]), [["无终端历史", 300], ["第二版", 200]]);
  assert.equal(recovered.getSession(draft.id).status, "stopped");
  recovered.syncBindings([{ terminalId: draft.id, id: other.id, cwd: draft.cwd }]);
  assert.equal(recovered.getSession(draft.id).title, "无终端历史");
});
