import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SessionSidebar } from "../src/components/SessionSidebar.tsx";
import { batchDirectoryFilter, conversationRows, displayTitle } from "../src/sessionSelection.ts";
import type { HistoryItem, Session } from "../shared/types.ts";

const base = { cwd: "C:\\Projects\\demo", updatedAt: "2026-01-01T02:00:00Z" };
const terminal: Session = { ...base, id: "original", title: "New session", status: "idle", persisted: true };
const saved: HistoryItem = { ...base, id: "switched", title: "修复导出", preview: "检查分页", size: 100 };

test("batch roots are opt-in, relative to the workspace and respect Windows directory boundaries", () => {
  const batch = batchDirectoryFilter("C:\\Projects\\", " demo/.local/runs/ ; studies\\jobs ; ; ../other ; / ; .");
  assert.ok(batch("c:\\PROJECTS\\demo\\.local\\runs"));
  assert.ok(batch("C:/projects/demo/.local/runs/next/job-1"));
  assert.ok(batch("C:\\projects\\studies\\jobs\\task"));
  assert.equal(batch("C:\\Projects\\demo"), false);
  assert.equal(batch("C:\\Projects\\demo\\.local\\runs-manual"), false);
  assert.equal(batch("C:\\Other\\demo\\.local\\runs"), false);
  assert.equal(batchDirectoryFilter(base.cwd)("C:\\Projects\\demo\\runs"), false);
});

test("batch history stays folded across refresh and can be restored individually", () => {
  const main = { ...saved, title: "Conference plan" };
  const job = { ...main, cwd: base.cwd + "\\jobs\\01", id: "job", title: "Worker 01", lastUserAt: 100 };
  const next = { ...job, cwd: base.cwd + "\\jobs\\02", id: "next", title: "Worker 02", lastUserAt: 200 };
  const render = (restore: boolean) => renderToStaticMarkup(createElement(SessionSidebar, {
    sessions: [], history: [next, job, main], selected: "", openFailed: false, pendingTitles: {},
    workspace: "C:\\Projects", batchDirectories: "demo/jobs", cwd: next.cwd,
    positions: { job: restore ? "recent" : "bottom" }, refreshing: false, historyError: "",
    onRefresh() {}, onCreate() {}, onCwd() {}, onResume() {}, async onMove() {}, async onRename() {},
  }));
  const folded = render(false);
  assert.match(folded, /Conference plan/);
  assert.match(folded, /Batch sessions \(2\)/);
  assert.doesNotMatch(folded, /Worker 0|<option value="[^"]*jobs/);
  const restored = render(true);
  assert.match(restored, /Worker 01/);
  assert.match(restored, /Batch sessions \(1\)/);
  assert.doesNotMatch(restored, /Worker 02/);
});

test("a native switch highlights the right conversation while the original remains independently resumable", () => {
  const rows = conversationRows([{ ...terminal, conversationId: "switched" }],
    [saved, { ...saved, id: "original", title: "之前的任务" }], terminal.id);
  assert.deepEqual(rows.map((r) => [r.item.title, r.terminal?.id]),
    [["之前的任务", undefined], ["修复导出", "original"]]);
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

test("only a new user message changes recency across refresh, tool output and reopening", () => {
  const a = { ...saved, id: "a", lastUserAt: 100 };
  const b = { ...saved, id: "b", lastUserAt: 200 };
  const unknown = { ...saved, id: "c" };
  const order = (items: HistoryItem[]) => conversationRows([], items, "").map((r) => r.item.id);
  assert.deepEqual(order([a, unknown, b]), ["b", "a", "c"]);
  assert.deepEqual(order([unknown, { ...a, updatedAt: "2030-01-01T00:00:00Z" }, b]), ["b", "a", "c"]);
  assert.deepEqual(order([b, unknown, { ...a, lastUserAt: 300 }]), ["a", "b", "c"]);
});
