import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DEFAULT_CWD, HOST, STATE_DIR } from "./config.ts";
import type { HistoryItem, Session, SidebarPositions } from "../shared/types.ts";

export const changes = new EventEmitter();
export const sessions = new Map<string, Session>();
const file = path.join(STATE_DIR, "sessions.json");
mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
if (existsSync(file)) {
  for (const s of JSON.parse(readFileSync(file, "utf8"))) {
    sessions.set(s.id, { id: s.id, title: s.title, cwd: s.cwd,
      conversationId: s.conversationId, preview: s.preview, lastUserAt: s.lastUserAt, persisted: Boolean(s.persisted), updatedAt: s.updatedAt, status: "stopped" });
  }
}
function save() {
  const records = [...sessions.values()].map(({ error, ...s }) => ({ ...s, status: "stopped" }));
  writeFileSync(file + ".tmp", JSON.stringify(records, null, 2), { mode: 0o600 });
  renameSync(file + ".tmp", file);
}
let timer: NodeJS.Timeout | undefined;
export function changed(persist = false) {
  if (persist) save();
  if (!timer) timer = setTimeout(() => {
    timer = undefined;
    changes.emit("change");
  }, 80);
}
export function getSession(id: string): Session {
  const s = sessions.get(id);
  if (!s) throw new Error("Session not found");
  return s;
}
export function createSession(input: { resumeId?: string; cwd?: string; title?: string }): Session {
  const nativeId = input.resumeId || randomUUID();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(nativeId))
    throw new Error("Invalid session ID");
  const binding = bindings.find((b) => b.id === nativeId);
  const existing = binding ? sessions.get(binding.terminalId)
    : [...sessions.values()].find((s) => (s.conversationId || s.id) === nativeId);
  if (existing) return existing;
  const nameInUse = sessions.has(nativeId) || bindings.some((b) => b.terminalId === nativeId);
  const id = binding?.terminalId || (nameInUse ? randomUUID() : nativeId);
  const item = history.find((h) => h.id === nativeId);
  if (sessions.size >= 200) throw new Error("The workbench keeps at most 200 session entries");
  const cwd = item?.cwd || binding?.cwd || input.cwd || DEFAULT_CWD;
  if (typeof cwd !== "string" || !/^[A-Za-z]:[\\/]/.test(cwd) || /[\0\r\n]/.test(cwd))
    throw new Error("Enter a full local Windows path");
  const s: Session = { id, cwd, conversationId: nativeId, preview: item?.preview, lastUserAt: item?.lastUserAt, title: String(item?.title || input.title || "New session").slice(0, 200),
    persisted: Boolean(input.resumeId), status: "stopped", updatedAt: item?.updatedAt || new Date().toISOString() };
  sessions.set(id, s);
  changed(true);
  return s;
}
export interface Binding { terminalId: string; id: string; cwd: string }
export interface HistoryDelta { sessions: HistoryItem[]; unchanged: string[]; renamed?: Record<string, string> }
const historyFile = path.join(STATE_DIR, "history.json");
export let history: HistoryItem[] = [];
export let pendingTitles: Record<string, string> = {};
export let sidebarPositions: SidebarPositions = {};
let bindings: Binding[] = [];
if (existsSync(historyFile)) {
  const cached = JSON.parse(readFileSync(historyFile, "utf8"));
  if (cached.host === HOST) {
    history = cached.sessions;
    pendingTitles = cached.pendingTitles ?? {};
    sidebarPositions = cached.sidebarPositions ?? {};
  }
}
function saveHistory(positions = sidebarPositions) {
  writeFileSync(historyFile + ".tmp", JSON.stringify({ host: HOST, sessions: history, pendingTitles, sidebarPositions: positions }), { mode: 0o600 });
  renameSync(historyFile + ".tmp", historyFile);
}
function requireConversation(id: string) {
  if (!history.some((h) => h.id === id) && ![...sessions.values()].some((s) => (s.conversationId || s.id) === id))
    throw new Error("Conversation not found");
}
export function setConversationPosition(id: string, position: unknown) {
  requireConversation(id);
  if (position !== "bottom" && position !== "recent") throw new Error("Choose a valid sidebar position");
  if (sidebarPositions[id] === position) return sidebarPositions;
  const positions = { ...sidebarPositions };
  // Native UUID keys retain insertion order. Moving a restored row down appends it last.
  delete positions[id];
  positions[id] = position;
  saveHistory(positions);
  sidebarPositions = positions;
  changed();
  return positions;
}
export function renameConversation(id: string, value: unknown) {
  requireConversation(id);
  const title = typeof value === "string" ? value.trim() : "";
  if (!title || title.length > 200 || /[\u0000-\u001f\u007f]/.test(title))
    throw new Error("Enter a name between 1 and 200 characters on one line.");
  pendingTitles[id] = title;
  saveHistory();
  updateMetadata();
  return title;
}
export function syncHistory(delta: HistoryDelta) {
  const unchanged = new Set(delta.unchanged);
  history = [...history.filter((item) => unchanged.has(item.id)), ...delta.sessions]
    .sort((a, b) => (b.lastUserAt || 0) - (a.lastUserAt || 0) || a.id.localeCompare(b.id));
  for (const [id, title] of Object.entries(delta.renamed ?? {})) {
    if (pendingTitles[id] === title && history.some((h) => h.id === id && h.title === title)) delete pendingTitles[id];
  }
  saveHistory();
  updateMetadata();
}
export function syncBindings(current: Binding[]) {
  bindings = current;
  updateMetadata();
}
function updateMetadata() {
  const native = new Map(history.map((item) => [item.id, item]));
  for (const s of sessions.values()) {
    const binding = bindings.find((b) => b.terminalId === s.id);
    if (binding && binding.id !== (s.conversationId || s.id)) {
      Object.assign(s, { conversationId: binding.id, title: "New session", preview: undefined, lastUserAt: undefined,
        cwd: binding.cwd, persisted: true });
    }
    const item = native.get(s.conversationId || s.id);
    if (item) Object.assign(s, { title: item.title, preview: item.preview, lastUserAt: item.lastUserAt,
      cwd: item.cwd, updatedAt: item.updatedAt, persisted: true });
    const pending = pendingTitles[s.conversationId || s.id];
    if (pending) s.title = pending;
  }
  changed(true);
}
