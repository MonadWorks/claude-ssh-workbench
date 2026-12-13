import * as pty from "node-pty";
import xterm from "@xterm/headless";
const { Terminal } = xterm;
import serialize from "@xterm/addon-serialize";
const { SerializeAddon } = serialize;
import { WebSocket } from "ws";
import { ROOT } from "./config.ts";
import { terminalSshArgs } from "./ssh.ts";
import { changed, getSession } from "./sessions.ts";
import type { Session } from "../shared/types.ts";
import { TerminalOutput } from "../shared/terminalOutput.ts";
import { CursorGuard, cursorInPromptFooter, snapshotCursor, trackCursorVisibility } from "../shared/terminalCursor.ts";

type Runtime = {
  process: pty.IPty;
  screen: InstanceType<typeof Terminal>;
  serializer: InstanceType<typeof SerializeAddon>;
  cursorVisible: () => boolean;
  output: TerminalOutput;
  viewers: Set<WebSocket>;
  clients: Set<WebSocket>;
  repair?: { cols: number; rows: number; timer: ReturnType<typeof setTimeout> };
  ended: boolean;
};
const runtimes = new Map<string, Runtime>();
const limit = 8;
export function terminalUsage() {
  return { used: runtimes.size, limit };
}
export function dimensions(cols: unknown, rows: unknown) {
  const c = Number(cols), r = Number(rows);
  if (!Number.isInteger(c) || !Number.isInteger(r) || c < 20 || c > 400 || r < 5 || r > 200)
    throw new Error("Invalid terminal size");
  return { cols: c, rows: r };
}
function send(ws: WebSocket, data: unknown) {
  if (ws.readyState !== WebSocket.OPEN) return;
  if (ws.bufferedAmount > 2 * 1024 * 1024) { ws.close(1013, "Reconnect to restore terminal"); return; }
  ws.send(JSON.stringify(data));
}
type Grid = { cols: number; rows: number };
function resize(runtime: Runtime, size: Grid) {
  const changed = runtime.screen.cols !== size.cols || runtime.screen.rows !== size.rows;
  runtime.screen.resize(size.cols, size.rows);
  for (const client of runtime.clients) send(client, { type: "resize", ...size });
  if (changed) runtime.process.resize(size.cols, size.rows);
}
function snapshot(ws: WebSocket, runtime: Runtime) {
  send(ws, { type: "snapshot", cols: runtime.screen.cols, rows: runtime.screen.rows,
    data: runtime.serializer.serialize() + snapshotCursor(runtime.screen, runtime.cursorVisible()) });
}
function cancelRepair(runtime: Runtime) {
  clearTimeout(runtime.repair?.timer);
  runtime.repair = undefined;
}
function repairViewport(runtime: Runtime, size: Grid, ws?: WebSocket) {
  if (runtime.repair) return;
  if (ws) snapshot(ws, runtime);
  // ConPTY can retain a stale grid even when the viewer and local SSH PTY
  // agree. Give the remote attachment two distinct window-change events.
  const target = { ...size, timer: setTimeout(() => runtime.output.after(() => {
    if (runtime.ended || runtime.repair !== target) return;
    runtime.repair = undefined;
    resize(runtime, size);
  }), 800) };
  runtime.repair = target;
  // Pick a width different from both the local PTY and the requested width.
  const temporaryCols = [size.cols - 1, size.cols + 1, size.cols - 2, size.cols + 2]
    .find(cols => cols >= 20 && cols <= 400 && cols !== runtime.screen.cols)!;
  resize(runtime, { cols: temporaryCols, rows: size.rows });
}
function start(s: Session, cols: number, rows: number): Runtime {
  const existing = runtimes.get(s.id);
  if (existing) return existing;
  if (runtimes.size >= limit) throw new Error(`All ${limit} SSH connections are in use. Disconnect a terminal in another tab, then reconnect here.`);
  s.status = "connecting";
  s.error = undefined;
  changed();
  const screen = new Terminal({ cols, rows, scrollback: 2000, allowProposedApi: true });
  const serializer = new SerializeAddon();
  screen.loadAddon(serializer);
  let process: pty.IPty;
  try {
    process = pty.spawn("ssh", terminalSshArgs(s), {
      name: "xterm-256color", cols, rows, cwd: ROOT,
      env: { ...globalThis.process.env, TERM: "xterm-256color", COLORTERM: "truecolor" },
    });
  } catch (e) { screen.dispose(); throw e; }
  const output = new TerminalOutput(screen);
  const cursorVisible = trackCursorVisibility(screen);
  const runtime: Runtime = { process, screen, serializer, cursorVisible, output, viewers: new Set(), clients: new Set(), ended: false };
  runtimes.set(s.id, runtime);
  const cursorGuard = new CursorGuard(() => !runtime.ended && cursorVisible() && cursorInPromptFooter(screen), () => {
    output.after(() => {
      if (!runtime.ended) repairViewport(runtime, { cols: screen.cols, rows: screen.rows });
    });
  });
  // Answer cursor/device queries once for all viewers.
  screen.onData((data) => { if (!runtime.ended) process.write(data); });
  let queued = 0;
  process.onData((data) => {
    if (runtime.ended) return;
    if (s.status === "connecting") { s.status = "idle"; changed(); }
    queued += data.length;
    if (queued > 1024 * 1024) process.pause();
    output.write(data, () => {
      for (const ws of runtime.clients) send(ws, { type: "data", data });
      cursorGuard.parsed();
      queued -= data.length;
      if (!runtime.ended && queued < 128 * 1024) process.resume();
    });
  });
  process.onExit(({ exitCode }) => {
    runtime.ended = true;
    cursorGuard.dispose();
    cancelRepair(runtime);
    const error = exitCode === 0 ? undefined : `The remote terminal exited (${exitCode}). Check the terminal output, then retry.`;
    if (runtimes.get(s.id) === runtime) {
      runtimes.delete(s.id);
      s.status = error ? "error" : "stopped";
      s.error = error;
      changed();
    }
    output.after(() => {
      for (const ws of runtime.viewers) {
        send(ws, { type: "exit", code: exitCode, error });
        ws.close(1000);
      }
      runtime.clients.clear();
      runtime.viewers.clear();
      output.dispose();
      screen.dispose();
    });
  });
  return runtime;
}
export function attachTerminal(ws: WebSocket, id: string, cols: number, rows: number) {
  const s = getSession(id);
  let runtime: Runtime;
  try { runtime = start(s, cols, rows); }
  catch (e) {
    s.status = "error";
    s.error = (e as Error).message;
    changed();
    send(ws, { type: "exit", code: 1, error: s.error });
    ws.close(1000);
    return;
  }
  // A viewer owns a slot even while its initial screen snapshot is pending.
  runtime.viewers.add(ws);
  ws.once("close", () => {
    runtime.clients.delete(ws);
    runtime.viewers.delete(ws);
    if (runtime.viewers.size || runtime.ended || runtimes.get(id) !== runtime) return;
    runtimes.delete(id);
    runtime.ended = true;
    cancelRepair(runtime);
    s.status = "stopped";
    s.error = undefined;
    changed();
    runtime.process.kill(); // Local SSH viewer only. The remote supervisor owns Claude.
  });
  ws.on("error", () => ws.terminate());
  ws.on("message", (raw, binary) => {
    if (binary || runtime.ended) return;
    try {
      const message = JSON.parse(raw.toString());
      if (message.type === "input" && typeof message.data === "string" && message.data.length <= 32768) {
        runtime.process.write(message.data);
      } else if (message.type === "resize" || message.type === "repair") {
        const size = dimensions(message.cols, message.rows);
        runtime.output.after(() => {
          if (runtime.ended) return;
          if (message.type === "repair") return repairViewport(runtime, size, ws);
          if (runtime.repair?.cols === size.cols && runtime.repair.rows === size.rows) return;
          cancelRepair(runtime);
          resize(runtime, size);
        });
      } else throw new Error("Invalid terminal message");
    } catch { ws.close(1008, "Invalid terminal message"); }
  });
  // A serialized VT screen preserves cursor, colors, alternate buffer and input
  // across refresh/switch, without replaying an unbounded log of control bytes.
  runtime.output.after(() => {
    if (runtime.ended || ws.readyState !== WebSocket.OPEN) return;
    snapshot(ws, runtime);
    runtime.clients.add(ws);
  });
}
export function shutdown() {
  for (const runtime of runtimes.values()) runtime.process.kill();
}
