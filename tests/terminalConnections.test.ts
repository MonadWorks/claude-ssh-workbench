import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { WebSocket } from "ws";
import type { Bootstrap, Session } from "../shared/types.ts";

async function until(check: () => boolean | Promise<boolean>) {
  for (let i = 0; i < 250; i++) {
    if (await check()) return;
    await delay(20);
  }
  assert.fail("Timed out waiting for connection state");
}

test("connection meter counts distinct viewed SSH terminals and reclaims their slots", { timeout: 30000 }, async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "workbench-connections-"));
  // Never contact the configured host. The PTY and both WebSocket endpoints are real.
  await writeFile(path.join(dir, "ssh"), [
    "#!/bin/sh",
    'if [ "$1" = "-T" ]; then',
    '  payload=$(cat)',
    '  [ -n "$payload" ] || exit 1', // Fail process discovery while transcripts are available.
    '  [ ! -f "$WORKBENCH_STATE_DIR/history-offline" ] || exit 1',
    '  echo \'{"sessions":[],"unchanged":[]}\'',
    '  exit 0',
    'fi', 'echo "viewer-pid=$$"', 'exec cat',
  ].join("\n"), { mode: 0o755 });
  const listener = createServer().listen(0, "127.0.0.1");
  await once(listener, "listening");
  const address = listener.address();
  assert.ok(address && typeof address !== "string");
  const { port } = address;
  await new Promise<void>((resolve) => listener.close(() => resolve()));
  const base = "http://127.0.0.1:" + port;
  const service = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], {
    env: { ...process.env, PORT: String(port), WORKBENCH_STATE_DIR: dir,
      SSH_HOST: "fixture.invalid", PATH: dir + path.delimiter + process.env.PATH },
    stdio: ["ignore", "ignore", "inherit"],
  });
  const sockets: WebSocket[] = [];
  t.after(async () => {
    for (const ws of sockets) ws.terminate();
    if (service.exitCode === null && service.signalCode === null) {
      const exited = once(service, "exit");
      service.kill();
      await exited;
    }
    await rm(dir, { recursive: true, force: true });
  });
  const state = async (): Promise<Bootstrap> => (await fetch(base + "/api/bootstrap")).json();
  await until(() => state().then(() => true, () => false));
  const validHistory = await fetch(base + "/api/history");
  assert.equal(validHistory.status, 200, "an unavailable process list must not invalidate history");
  assert.deepEqual((await validHistory.json()).sessions, []);
  await writeFile(path.join(dir, "history-offline"), "");
  assert.equal((await fetch(base + "/api/history")).ok, false, "a real history failure is reported");
  function connect(route: string) {
    const ws = new WebSocket(base.replace("http:", "ws:") + route, { origin: base });
    sockets.push(ws);
    return ws;
  }
  const events = connect("/events");
  let meter: number | undefined;
  events.on("message", (data) => { meter = JSON.parse(data.toString()).terminalUsage.used; });
  async function count(expected: number) {
    await until(async () => meter === expected && (await state()).terminalUsage.used === expected);
  }
  async function attach(id: string, full = false) {
    const ws = connect("/terminal?id=" + id + "&cols=80&rows=24");
    const [raw] = await once(ws, "message");
    const frame = JSON.parse(raw.toString());
    assert.equal(frame.type, full ? "exit" : "snapshot");
    if (full) assert.match(frame.error, /SSH connections are in use/);
    return ws;
  }
  const { limit } = (await state()).terminalUsage;
  assert.equal(limit, 8);
  const ids: string[] = [];
  for (let i = 0; i <= limit; i++) {
    const res = await fetch(base + "/api/sessions", {
      method: "POST", headers: { "content-type": "application/json", "x-workbench-request": "1" },
      body: JSON.stringify({ cwd: "C:\\Demo" }),
    });
    assert.equal(res.status, 200);
    ids.push(((await res.json()) as Session).id);
  }
  await count(0);
  // Visit more sessions than the cap in one tab. A previous SSH exit can race the next attach.
  let current = await attach(ids[0]);
  for (const id of ids.slice(1)) {
    current.close();
    current = await attach(id);
    await count(1);
  }
  const same = await attach(ids.at(-1)!);
  const sizes: number[] = [];
  same.on("message", raw => {
    const frame = JSON.parse(raw.toString());
    if (frame.type === "resize") sizes.push(frame.cols);
  });
  same.send(JSON.stringify({ type: "repair", cols: 80, rows: 24 }));
  await until(() => sizes.length === 2);
  assert.deepEqual(sizes, [79, 80]);
  await count(1);
  current.terminate();
  await until(() => current.readyState === WebSocket.CLOSED);
  const reply = new Promise<void>((resolve) => same.on("message", (data) => {
    if (JSON.parse(data.toString()).data?.includes("still-attached")) resolve();
  }));
  same.send(JSON.stringify({ type: "input", data: "still-attached\r" }));
  await reply;
  await count(1);
  same.close();
  await count(0);

  const viewers = [];
  for (const id of ids.slice(0, limit)) viewers.push(await attach(id));
  await count(limit);
  await attach(ids[limit], true);
  await count(limit);
  viewers[0].close();
  await count(limit - 1);
  // Reattach to the same ID while the old child may still be exiting.
  const replacement = await attach(ids[0]);
  await count(limit);
  await until(async () => (await state()).sessions.find((s) => s.id === ids[0])?.status === "idle");
  replacement.close();
  await count(limit - 1);
  const retry = await attach(ids[limit]);
  await count(limit);
  for (const ws of [...viewers.slice(1), retry]) ws.close();
  await count(0);
  assert.ok((await state()).sessions.every((s) => s.status === "stopped" && !s.error));
});
