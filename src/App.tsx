import { useEffect, useRef, useState } from "react";
import { displayTitle } from "./sessionSelection";
import { useWorkbench } from "./useWorkbench";
import { SessionSidebar, STATUS_LABELS } from "./components/SessionSidebar";
import { TerminalPanel, type TerminalHandle } from "./components/TerminalPanel";
import { FilePanel } from "./components/FilePanel";
import { Starfield } from "./components/Starfield";
import { Crawl, Decode } from "./components/Holo";
import { DropZone, UplinkDock, UplinkIcon } from "./components/Uplink";
import { cssVars, emit, listen, useMotion } from "./motion";
import { useUplink } from "./useUplink";

const TITLE = "CLAUDE SSH WORKBENCH";

function Stardate() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);
  const day = Math.floor((now.getTime() - new Date(now.getFullYear(), 0, 0).getTime()) / 86400000);
  return <span className="stardate">
    {now.getFullYear()}.{String(day).padStart(3, "0")}
    <b>{now.toLocaleTimeString("en-GB")}</b>
  </span>;
}

export default function App() {
  const w = useWorkbench();
  const terminal = useRef<TerminalHandle>(null);
  const [newSessionCwd, setNewSessionCwd] = useState<string | null>(null);
  const [motion, setMotion] = useMotion();
  const s = w.session;
  const { opening, openError } = w.view;
  const viewing = Boolean(opening || s);
  const panels = viewing && !openError && !w.open.some((tab) => tab.key === w.view.key)
    ? [...w.open, w.view] : w.open;
  const status = openError ? "error" : opening ? "connecting" : s?.status;
  const terminalCwd = opening?.cwd ?? s?.cwd;
  // A running Claude session can cd into an untrusted subdirectory.
  // Only the user's explicit directory choice overrides the launch root.
  const project = newSessionCwd ?? w.config?.defaultCwd ?? "";
  const workspace = useRef<HTMLElement>(null);
  const energy = useRef<HTMLElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const uplink = useUplink(s?.id, (text) => terminal.current?.paste(text) ?? false);
  const [dock, setDock] = useState(false);
  const host = w.config?.host || "remote host";
  useEffect(() => { if (opening && !openError) emit("hyperspace"); }, [opening, openError]);
  // Keystrokes surge through the viewport's energy border.
  useEffect(() => listen("keystroke", () => {
    if (motion) energy.current?.animate(
      [{ filter: "brightness(2.6) saturate(1.5)" }, { filter: "none" }],
      { duration: 420, easing: "ease-out" });
  }), [motion]);
  // Panels catch a holographic glint that follows the pointer.
  useEffect(() => {
    const el = workspace.current!;
    let frame = 0;
    const move = (e: PointerEvent) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        el.style.setProperty("--mx", `${e.clientX}px`);
        el.style.setProperty("--my", `${e.clientY}px`);
      });
    };
    el.addEventListener("pointermove", move, { passive: true });
    return () => { cancelAnimationFrame(frame); el.removeEventListener("pointermove", move); };
  }, []);
  return <div className="app-shell" data-link={w.connected ? "up" : "down"} data-dragging={uplink.dragging || undefined}>
    <Starfield motion={motion} />
    <div className="cosmos" aria-hidden="true">
      <span className="cosmos-word">REMOTE · HYPERSPACE · TERMINAL · REMOTE · HYPERSPACE · TERMINAL ·</span>
      <i className="planet" />
      <i className="orbit" />
    </div>
    <header className="app-header">
      <div className="brand">
        <span className="kicker" aria-hidden="true">⟊ Hyperspace uplink · Remote bridge</span>
        <strong className="title">
          <span className="sr-only">Claude SSH Workbench</span>
          {Array.from(TITLE, (c, i) => <span key={i} aria-hidden="true" style={cssVars({ "--i": i })}>{c === " " ? " " : c}</span>)}
        </strong>
      </div>
      <dl className="telemetry">
        <div className="pod">
          <dt>Target host</dt>
          <dd><Decode text={w.config?.host || "—"} /></dd>
        </div>
        <div className="pod" data-full={(w.usage && w.usage.used >= w.usage.limit) || undefined}
          title="Distinct connected terminals across all workbench windows. Close an open terminal with × to release its viewer.">
          <dt>SSH connections</dt>
          <dd>
            <span className="cells" aria-hidden="true">
              {Array.from({ length: w.usage?.limit ?? 0 }, (_, i) =>
                <i key={i} className={i < w.usage!.used ? "lit" : undefined} style={cssVars({ "--i": i })} />)}
            </span>
            {w.usage ? `${w.usage.used}/${w.usage.limit}` : "—"}
          </dd>
        </div>
        <div className="pod">
          <dt>Stardate</dt>
          <dd><Stardate /></dd>
        </div>
      </dl>
      <span className="beacon" role="status">{w.connected ? "Local service online" : "Connecting to local service…"}</span>
      <div className="header-actions">
        <button className="warp-toggle" aria-pressed={motion} onClick={() => setMotion((m) => !m)}
          title="Starfield, hyperspace jumps and ambient animation">
          Warp FX
        </button>
        <button onClick={() => void w.refresh()} disabled={w.refreshing}>{w.refreshing ? "Refreshing…" : "Refresh sessions"}</button>
      </div>
      <i className="saber" aria-hidden="true" />
    </header>
    {w.error ? <div className="error-banner" role="alert">
      <span className="alert-tag" aria-hidden="true">ALERT</span>
      <span className="alert-text">{w.error}</span>
      <button onClick={() => w.setError("")}>Dismiss</button>
    </div> : null}
    <main className="workspace" ref={workspace}>
      <SessionSidebar opening={opening?.resumeId} openFailed={Boolean(openError)} sessions={w.sessions} history={w.history} selected={w.selected} cwd={project}
        workspace={w.config?.defaultCwd ?? ""} batchDirectories={import.meta.env.VITE_BATCH_SESSION_DIRS}
        pendingTitles={w.pendingTitles} onRename={w.rename}
        positions={w.sidebarPositions} onMove={w.move}
        historyError={w.historyError} refreshing={w.refreshing} onRefresh={() => void w.refresh()}
        onCwd={setNewSessionCwd} onCreate={() => {
          setNewSessionCwd(null);
          void w.create(project);
        }}
        onResume={(item, term) => {
          if (term?.id === w.selected) terminal.current?.focus();
          setNewSessionCwd(null); void w.resume(item, term);
        }} />
      <div className="viewport">
        <i className="energy" ref={energy} aria-hidden="true" />
        <div className="viewport-inner">
          {w.open.length > 0 && <nav className="open-terminals" aria-label="Open terminals in this browser tab">
            {w.open.map((tab) => {
              const current = w.sessions.find((entry) => entry.id === tab.session.id) ?? tab.session;
              const title = displayTitle(current);
              return <div className="open-terminal" key={tab.key} data-current={tab.key === w.view.key || undefined}>
                <button title={title} aria-current={tab.key === w.view.key || undefined}
                  onClick={() => {
                    if (tab.key === w.view.key) terminal.current?.focus();
                    setNewSessionCwd(null); w.focusSession(current);
                  }}>{title}</button>
                <button title={`Close ${title}`} aria-label={`Close terminal · ${title}`}
                  onClick={() => {
                    if (tab.key !== w.view.key) terminal.current?.focus();
                    w.disconnect(tab.key);
                  }}>×</button>
              </div>;
            })}
          </nav>}
          <div className="viewport-bar" data-status={status}>
            <i className="blade" aria-hidden="true" />
            <span className="vb-title">{opening ? opening.title : s ? displayTitle(s) : "NO SIGNAL"}</span>
            {status ? <span className="vb-status">{opening && !openError ? "Opening…" : STATUS_LABELS[status]}</span> : null}
            <span className="vb-path" title={terminalCwd}>{terminalCwd}</span>
            <button disabled={!s} onMouseDown={(e) => e.preventDefault()} onClick={() => terminal.current?.copy()}
              title="Drag to select terminal text, then copy to this computer">Copy</button>
            <button disabled={!s || s.status !== "idle"} onClick={() => terminal.current?.redraw()}
              title="Resync the screen and remote terminal size while keeping the current draft">Redraw</button>
            <button className="uplink-btn" aria-expanded={dock} data-busy={uplink.job?.status === "sending" || undefined}
              title="Send files to the remote host (or paste / drop them)" onClick={() => setDock((open) => !open)}>
              <UplinkIcon />Uplink
              {uplink.log.length ? <span className="badge">{uplink.log.length}</span> : null}
            </button>
            {viewing ? <button onClick={() => w.disconnect()}
              title={opening ? "Cancel opening this session" : "Close this terminal in this browser tab. Claude keeps running remotely."}>{opening ? "Cancel" : "Disconnect"}</button> : null}
            <input ref={picker} type="file" multiple hidden
              onChange={(e) => { if (e.target.files?.length) void uplink.send(Array.from(e.target.files)); e.target.value = ""; }} />
            <svg className="reticle" viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="12" cy="12" r="9" />
              <path d="M12 1v5M12 18v5M1 12h5M18 12h5" />
              <circle cx="12" cy="12" r="1.6" />
            </svg>
          </div>
          <div className="session-area">
            {panels.map((panel) => <TerminalPanel key={panel.key} panelKey={panel.key}
              active={panel.key === w.view.key} ref={panel.key === w.view.key ? terminal : null}
              sessionId={panel.session?.id} openingTitle={panel.key === w.view.key ? opening?.title : undefined}
              onTerminalState={w.onTerminalState} onSubmit={w.onSubmit} />)}
            {openError ? <section className="terminal-panel"><div className="terminal-notice" role="alert">
              <span>{openError}</span><button onClick={w.retryOpening}>Retry</button>
            </div></section> : !viewing && <div className="empty-state">
                <Crawl status={w.loading ? "Restoring terminal…" : w.config ? "Choose a conversation or start a new session." : "The workbench is not connected."}>
                  {!w.loading && !w.config ? <button className="ignite" onClick={() => void w.restore()}><span>Retry</span></button> : null}
                </Crawl>
              </div>}
          </div>
          <UplinkDock host={host} open={dock} job={uplink.job} log={uplink.log}
            onClose={() => { setDock(false); uplink.dismiss(); }} onChoose={() => picker.current?.click()}
            onRetry={uplink.retry} onDismiss={uplink.dismiss} onClear={uplink.clear}
            onInsert={uplink.insertPaths} onCopy={uplink.copyPaths} />
          {uplink.dragging ? <DropZone host={host} /> : null}
        </div>
      </div>
      {terminalCwd || project ? <FilePanel key={`${w.view.key}:${terminalCwd || project}`} cwd={terminalCwd || project} onAttach={(path) => {
        if (!terminal.current?.paste(path)) w.setError("Wait for the terminal to connect before inserting a path.");
      }} /> : null}
    </main>
  </div>;
}
