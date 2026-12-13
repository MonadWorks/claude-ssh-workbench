import type { HistoryItem, Session, SidebarPositions } from "../shared/types";

export function conversationId(s: Session) { return s.conversationId || s.id; }

export function isUsefulTitle(title: string) {
  return Boolean(title.trim()) && !/^(?:New session|(?:workbench-)?[0-9a-f-]{36})$/i.test(title.trim());
}

export function displayTitle(s: Pick<Session, "title" | "cwd" | "preview">) {
  if (isUsefulTitle(s.title)) return s.title;
  if (s.preview && isUsefulTitle(s.preview)) return s.preview;
  return (s.cwd.split(/[\\/]/).filter(Boolean).at(-1) || "Project") + " · Untitled conversation";
}

export function conversationRows(sessions: Session[], history: HistoryItem[], selected: string, positions: SidebarPositions = {}) {
  const rows = new Map<string, { item: HistoryItem; terminal?: Session }>(
    history.map((item) => [item.id, { item }]));
  for (const s of sessions) {
    const id = conversationId(s);
    const row = rows.get(id);
    if (!row && !positions[id] && s.id !== selected && s.status === "stopped" && !isUsefulTitle(s.title)) continue;
    if (row?.terminal && (row.terminal.id === selected || s.id !== selected && row.terminal.status === "idle")) continue;
    rows.set(id, { item: row?.item || { ...s, id, size: 0 }, terminal: s });
  }
  return [...rows.values()].sort((a,b) => (b.item.lastUserAt || 0) - (a.item.lastUserAt || 0) || a.item.id.localeCompare(b.item.id));
}
