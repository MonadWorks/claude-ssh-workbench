import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

test("restore both conversations after /resume changes a running terminal's native ID", async () => {
  const state = mkdtempSync(path.join(os.tmpdir(), "workbench-history-"));
  process.env.WORKBENCH_STATE_DIR = state;
  try {
    const { createSession, syncHistory, syncBindings } = await import("../server/sessions.ts");
    const cwd = "C:\\Projects\\test";
    const terminal = createSession({ cwd });
    const next = "11111111-2222-4333-8444-555555555555";
    const record = { cwd, size: 200, updatedAt: new Date().toISOString() };
    const items = [{ ...record, id: next, title: "Fix export" },
      { ...record, id: terminal.id, title: "Review changes" }];
    const bindings = [{ terminalId: terminal.id, id: next, cwd }];
    syncBindings(bindings);
    syncHistory({ sessions: items, unchanged: [] });
    assert.equal(createSession({ resumeId: next }).id, terminal.id);
    const original = createSession({ resumeId: terminal.id });
    assert.notEqual(original.id, terminal.id);
    assert.equal(original.conversationId, terminal.id);
    assert.equal(original.title, "Review changes");
    assert.equal(original.persisted, true);
    syncHistory({ sessions: [], unchanged: items.map((i) => i.id) });
    assert.equal(createSession({ resumeId: original.conversationId }).id, original.id);
    assert.equal(terminal.title, "Fix export");
  } finally { rmSync(state, { recursive: true, force: true }); }
});
