import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { conversationRows } from "../src/sessionSelection.ts";

test("sidebar moves follow native conversations and survive restart and remote history updates", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "workbench-sidebar-"));
  process.env.WORKBENCH_STATE_DIR = dir;
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = await import("../server/sessions.ts");
  const draft = store.createSession({ cwd: "C:\\Projects" });
  const older = { id: "11111111-2222-4333-8444-555555555555", title: "Saved topic", cwd: draft.cwd,
    size: 100, updatedAt: "2026-01-01T00:00:00Z", lastUserAt: 100 };
  const newer = { ...older, id: "22222222-2222-4333-8444-555555555555", lastUserAt: 200 };
  store.syncHistory({ sessions: [newer, older], unchanged: [] });
  store.setConversationPosition(newer.id, "bottom");
  store.setConversationPosition(older.id, "bottom");
  store.setConversationPosition(newer.id, "bottom");
  assert.deepEqual(Object.keys(store.sidebarPositions), [newer.id, older.id]);
  assert.throws(() => store.setConversationPosition("unknown", "bottom"));
  assert.throws(() => store.setConversationPosition(older.id, "delete"));
  store.setConversationPosition(draft.id, "bottom");
  const restarted = await import(new URL("../server/sessions.ts?restart", import.meta.url).href) as typeof store;
  assert.deepEqual(restarted.sidebarPositions, store.sidebarPositions);
  assert.equal(restarted.sessions.size, 1);
  assert.equal(restarted.getSession(draft.id).status, "stopped");
  restarted.setConversationPosition(draft.id, "recent");
  const rows = conversationRows([...restarted.sessions.values()], restarted.history, "", restarted.sidebarPositions);
  assert.deepEqual(rows.map((r) => r.item.id), [newer.id, older.id, draft.id]);
  restarted.setConversationPosition(newer.id, "recent");
  restarted.setConversationPosition(newer.id, "bottom");
  restarted.syncBindings([{ terminalId: draft.id, id: newer.id, cwd: draft.cwd }]);
  restarted.syncHistory({ sessions: [{ ...older, lastUserAt: 300 }], unchanged: [newer.id] });
  assert.deepEqual(Object.entries(restarted.sidebarPositions).filter(([, p]) => p === "bottom").map(([id]) => id), [older.id, newer.id]);
  restarted.setConversationPosition(older.id, "recent");
  assert.deepEqual(restarted.history.map((h) => [h.id, h.lastUserAt]), [[older.id, 300], [newer.id, 200]]);
});
