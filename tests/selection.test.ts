import { test } from "node:test";
import assert from "node:assert/strict";
import { conversationRows, displayTitle } from "../src/sessionSelection.ts";
import type { HistoryItem, Session } from "../shared/types.ts";

const base = { cwd: "C:\\Projects\\demo", updatedAt: "2026-01-01T02:00:00Z" };
const terminal: Session = { ...base, id: "original", title: "New session", status: "idle", persisted: true };
const saved: HistoryItem = { ...base, id: "switched", title: "修复导出", preview: "检查分页", size: 100 };

test("a native switch highlights the right conversation while the original remains independently resumable", () => {
  const rows = conversationRows([{ ...terminal, conversationId: "switched" }],
    [saved, { ...saved, id: "original", title: "之前的任务" }], terminal.id);
  assert.deepEqual(rows.map((r) => [r.item.title, r.terminal?.id]),
    [["修复导出", "original"], ["之前的任务", undefined]]);
});
test("hide inactive empty launch records and preserve the selected draft", () => {
  const empty = { ...terminal, status: "stopped" as const };
  assert.equal(conversationRows([empty], [saved], "").length, 1);
  const rows = conversationRows([empty], [saved], empty.id);
  assert.equal(rows.length, 2);
  assert.equal(displayTitle(empty), "demo · Untitled conversation");
});
test("legacy machine identifiers use the available human preview", () => {
  assert.equal(displayTitle({ ...terminal, title: "workbench-12345678-abcd-1234-abcd-123456789abc", preview: "检查分页" }), "检查分页");
});
