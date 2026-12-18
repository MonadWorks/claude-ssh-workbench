import { useState } from "react";
import type { HistoryItem, Session, SidebarPosition, SidebarPositions } from "../../shared/types";
import { batchDirectoryFilter, conversationRows, displayTitle } from "../sessionSelection";
import { cssVars } from "../motion";

export const STATUS_LABELS: Record<Session["status"], string> = {
  stopped: "Disconnected",
  connecting: "Connecting to remote Claude…",
  idle: "Terminal online",
  error: "Needs retry",
};
interface Props {
  sessions: Session[];
  history: HistoryItem[];
  historyError: string;
  refreshing: boolean;
  onRefresh: () => void;
  selected: string;
  opening?: string;
  openFailed: boolean;
  cwd: string;
  workspace: string;
  batchDirectories?: string;
  onCwd: (cwd: string) => void;
  onResume: (s: HistoryItem, terminal?: Session) => void;
  onCreate: () => void;
  pendingTitles: Record<string, string>;
  positions: SidebarPositions;
  onMove: (id: string, position: SidebarPosition) => Promise<void>;
  onRename: (id: string, title: string) => Promise<void>;
}
export function SessionSidebar(p: Props) {
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState("");
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [renameError, setRenameError] = useState("");
  const [bottomOpen, setBottomOpen] = useState(false);
  const [batchOpen, setBatchOpen] = useState(false);
  const rows = conversationRows(p.sessions, p.history, p.selected || p.opening || "", p.positions);
  const inBatch = batchDirectoryFilter(p.workspace, p.batchDirectories);
  const batchIds = new Set(rows.filter(({ item }) => p.positions[item.id] !== "recent" && inBatch(item.cwd))
    .map(({ item }) => item.id));
  const query = search.trim().toLocaleLowerCase();
  const visible = rows.filter(({ item }) => [p.pendingTitles[item.id] || displayTitle(item), item.preview, item.cwd]
    .some((value) => value?.toLocaleLowerCase().includes(query)));
  const projectPaths = [...new Set(rows.filter(({ item }) => !batchIds.has(item.id)).map(({ item }) => item.cwd))];
  const batch = visible.filter(({ item }) => batchIds.has(item.id));
  const regular = visible.filter(({ item }) => !batchIds.has(item.id));
  const recent = regular.filter(({ item }) => p.positions[item.id] !== "bottom");
  const byId = new Map(regular.map((row) => [row.item.id, row]));
  const bottom = Object.keys(p.positions).flatMap((id) => {
    const row = byId.get(id);
    return p.positions[id] === "bottom" && row ? [row] : [];
  });
  function renderRow({ item, terminal }: (typeof rows)[number], i: number) {
    const title = p.pendingTitles[item.id] || displayTitle(item);
    const atBottom = p.positions[item.id] === "bottom" || batchIds.has(item.id);
    const moveLabel = atBottom ? "Return to recent" : "Move to bottom";
    const project = item.cwd.split(/[\\/]/).filter(Boolean).at(-1) || item.cwd;
    if (editing === item.id) return <form key={item.id} className="session-name-form" onSubmit={async (e) => {
      e.preventDefault();
      if (saving || !name.trim()) return;
      setSaving(true);
      try { await p.onRename(item.id, name.trim()); setEditing(""); }
      catch (error) { setRenameError((error as Error).message); }
      finally { setSaving(false); }
    }}>
      <label>Session name<input autoFocus value={name} maxLength={200} disabled={saving}
        onFocus={(e) => e.target.select()} onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) {
            return;
          }
          if (e.key === "Escape") setEditing("");
        }} /></label>
      <button type="submit" disabled={saving || !name.trim()}>Save</button>
      <button type="button" disabled={saving} onClick={() => setEditing("")}>Cancel</button>
      {renameError ? <p role="alert">{renameError}</p> : null}
    </form>;
    const opening = p.opening === item.id;
    const status = opening ? (p.openFailed ? "error" : "connecting") : terminal?.status;
    return <div className="session-card" key={item.id}><button className="session-row"
      data-status={status} aria-current={opening || terminal?.id === p.selected ? "true" : undefined}
      style={cssVars({ "--i": Math.min(i, 20) })} onClick={() => p.onResume(item, terminal)}
      title={[title, item.preview, item.cwd].filter(Boolean).join("\n")}>
      <i className="blade" aria-hidden="true" />
      <span>{title}</span>
      {item.preview && item.preview !== title ? <span className="session-preview">{item.preview}</span> : null}
      <small>{opening ? (p.openFailed ? "Needs retry · " : "Opening… · ") : ""}{project}{item.lastUserAt ? " · " + new Date(item.lastUserAt).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" }) : ""}
        {p.pendingTitles[item.id] ? " · Name saved locally" : ""}
        {!opening && terminal && terminal.status !== "stopped" ? " · " + STATUS_LABELS[terminal.status] : ""}</small>
    </button>
      <div className="session-actions">
        <button aria-label={"Rename " + title} title="Rename session" disabled={saving}
          onClick={() => { setEditing(item.id); setName(title); setRenameError(""); }}>✎</button>
        <button aria-label={moveLabel + " · " + title} title={moveLabel}
          onClick={() => void p.onMove(item.id, atBottom ? "recent" : "bottom")}>{atBottom ? "↑" : "↓"}</button>
      </div>
    </div>;
  }
  return (
    <aside className="panel sessions-panel" aria-label="Projects and sessions">
      <span className="rail" aria-hidden="true">FLEET COMMAND</span>
      <span className="panel-index" aria-hidden="true">01</span>
      <div className="panel-scroll">
        <p className="kicker" aria-hidden="true">01 // FLEET COMMAND</p>
        <label>
          New session directory
          <input
            aria-label="Project directory"
            list="projects"
            value={p.cwd}
            onChange={(e) => p.onCwd(e.target.value)}
          />
        </label>
        <datalist id="projects">
          {projectPaths.map((cwd) => (
            <option key={cwd} value={cwd} />
          ))}
        </datalist>
        <button className="ignite" onClick={p.onCreate} disabled={!p.cwd}>
          <span>New session</span>
        </button>
        <label className="search">
          Filter sessions
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Title, message or project"
          />
        </label>
        <h2>
          Conversations<span className="count">{recent.length}</span>
        </h2>
        {p.historyError ? <div className="history-notice" role="status">
          <p>Remote history refresh failed. Retrying automatically.</p>
          <button onClick={p.onRefresh} disabled={p.refreshing}>
            {p.refreshing ? "Refreshing…" : "Retry history"}
          </button>
          <details>
            <summary>Error details</summary>
            <p>{p.historyError}</p>
          </details>
        </div> : null}
        {recent.map(renderRow)}
        {bottom.length > 0 && <section className="bottom-sessions" aria-label="Moved to bottom">
          {query ? <h3>Moved to bottom ({bottom.length})</h3> :
            <button className="bottom-toggle" aria-expanded={bottomOpen} aria-controls="bottom-session-list"
              onClick={() => setBottomOpen(!bottomOpen)}>
              <span aria-hidden="true">{bottomOpen ? "▾" : "▸"}</span> Moved to bottom ({bottom.length})
            </button>}
          <div id="bottom-session-list" hidden={!query && !bottomOpen}>
            {(query || bottomOpen) ? bottom.map(renderRow) : null}
          </div>
        </section>}
        {batch.length > 0 && <section className="bottom-sessions" aria-label="Batch sessions">
          <button className="bottom-toggle" aria-expanded={batchOpen} aria-controls="batch-session-list"
            onClick={() => setBatchOpen(!batchOpen)}>
            <span aria-hidden="true">{batchOpen ? "▾" : "▸"}</span> Batch sessions ({batch.length})
          </button>
          <div id="batch-session-list" hidden={!batchOpen}>
            {batchOpen ? batch.map(renderRow) : null}
          </div>
        </section>}
        {!visible.length ? <p className="muted void-note">
          {search ? "No conversations match your search." : p.refreshing ? "Loading conversations…" :
            "Your conversations will appear here when you start chatting."}</p> : null}
      </div>
    </aside>
  );
}
