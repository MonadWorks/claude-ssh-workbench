import { useState } from "react";
import type { HistoryItem, Session } from "../../shared/types";
import { conversationRows, displayTitle } from "../sessionSelection";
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
  opening: string;
  cwd: string;
  onCwd: (cwd: string) => void;
  onResume: (s: HistoryItem, terminal?: Session) => void;
  onCreate: () => void;
}
export function SessionSidebar(p: Props) {
  const [search, setSearch] = useState("");
  const rows = conversationRows(p.sessions, p.history, p.selected);
  const query = search.trim().toLocaleLowerCase();
  const visible = rows.filter(({ item }) => [displayTitle(item), item.preview, item.cwd]
    .some((value) => value?.toLocaleLowerCase().includes(query)));
  const projectPaths = [...new Set(rows.map(({ item }) => item.cwd))];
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
          Conversations<span className="count">{visible.length}</span>
        </h2>
        {p.historyError ? <div className="history-notice" role="status">
          <p>Couldn’t refresh remote history. This list may be out of date. You can keep using a connected terminal.</p>
          <button onClick={p.onRefresh} disabled={p.refreshing}>
            {p.refreshing ? "Refreshing…" : "Retry history"}
          </button>
          <details>
            <summary>Error details</summary>
            <p>{p.historyError}</p>
          </details>
        </div> : null}
        {visible.map(({ item, terminal }, i) => {
          const title = displayTitle(item);
          const project = item.cwd.split(/[\\/]/).filter(Boolean).at(-1) || item.cwd;
          return <button className="session-row" key={item.id}
            data-status={terminal?.status} aria-current={terminal?.id === p.selected ? "true" : undefined}
            style={cssVars({ "--i": Math.min(i, 20) })} onClick={() => p.onResume(item, terminal)}
            title={[title, item.preview, item.cwd].filter(Boolean).join("\n")}>
            <i className="blade" aria-hidden="true" />
            <span>{title}</span>
            {item.preview && item.preview !== title ? <span className="session-preview">{item.preview}</span> : null}
            <small>{p.opening === item.id ? "Opening… · " : ""}{project}{item.lastUserAt ? " · " + new Date(item.lastUserAt).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" }) : ""}
              {terminal && terminal.status !== "stopped" ? " · " + STATUS_LABELS[terminal.status] : ""}</small>
          </button>;
        })}
        {!visible.length ? <p className="muted void-note">
          {search ? "No conversations match your search." : p.refreshing ? "Loading conversations…" :
            "Your conversations will appear here when you start chatting."}</p> : null}
      </div>
    </aside>
  );
}
