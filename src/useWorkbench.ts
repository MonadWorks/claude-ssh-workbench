import { useCallback, useEffect, useRef, useState } from "react";
import { api, patch, post } from "./api";
import type { Bootstrap, HistoryItem, Session, SidebarPosition, SidebarPositions, TerminalUsage } from "../shared/types";
import { conversationId } from "./sessionSelection";

const TERMINAL_KEY = "claude-ssh-workbench.selected-session"; // Existing bookmarks.
const NATIVE_KEY = "claude-ssh-workbench.selected-conversation";
const DETACHED_KEY = "claude-ssh-workbench.detached";
function bookmark(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}
type Listing = { sessions: HistoryItem[]; terminals: Session[]; sidebarPositions: SidebarPositions };

export function useWorkbench() {
  const [config, setConfig] = useState<Bootstrap>();
  const [sessions, setSessions] = useState<Session[]>([]);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [pendingTitles, setPendingTitles] = useState<Record<string, string>>({});
  const [sidebarPositions, setSidebarPositions] = useState<SidebarPositions>({});
  const snapshotVersion = useRef(0);
  const [historyError, setHistoryError] = useState("");
  const [selected, setSelected] = useState("");
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  const [connected, setConnected] = useState(false);
  const [usage, setUsage] = useState<TerminalUsage>();
  const [refreshing, setRefreshing] = useState(false);
  const [opening, setOpening] = useState("");
  const [loading, setLoading] = useState(true);
  const intent = useRef(0);
  const restoring = useRef<Promise<void> | null>(null);
  const refreshingHistory = useRef<Promise<Listing | undefined> | null>(null);
  const session = sessions.find((s) => s.id === selected);
  const nativeId = session && conversationId(session);
  useEffect(() => {
    if (selected && nativeId) {
      try {
        localStorage.setItem(TERMINAL_KEY, selected);
        localStorage.setItem(NATIVE_KEY, nativeId);
      } catch { /* Optional storage. */ }
    }
  }, [selected, nativeId]);

  const select = useCallback((s: Session) => {
    try { sessionStorage.removeItem(DETACHED_KEY); } catch { /* Optional storage. */ }
    setSessions((old) => [...old.filter((x) => x.id !== s.id), s]);
    setSelected(s.id);
  }, []);

  const refresh = useCallback(() => {
    if (refreshingHistory.current) return refreshingHistory.current;
    setRefreshing(true);
    const version = snapshotVersion.current;
    const task = api<Listing>("/history").then((data) => {
      if (version === snapshotVersion.current) {
        setHistory(data.sessions);
        setSessions(data.terminals);
        if (data.sidebarPositions) setSidebarPositions(data.sidebarPositions);
      }
      setHistoryError("");
      return data;
    }).catch((e: Error) => { setHistoryError(e.message); return undefined; })
      .finally(() => { setRefreshing(false); refreshingHistory.current = null; });
    refreshingHistory.current = task;
    return task;
  }, []);

  const restore = useCallback(() => {
    if (restoring.current) return restoring.current;
    const version = intent.current;
    setLoading(true);
    const task = (async () => {
      const snapshot = snapshotVersion.current;
      const data = await api<Bootstrap>("/bootstrap");
      setConfig(data);
      if (snapshot === snapshotVersion.current) {
        setSessions(data.sessions);
        setHistory(data.history);
        setPendingTitles(data.pendingTitles ?? {});
        setSidebarPositions(data.sidebarPositions ?? {});
      }
      const background = refresh();
      if (intent.current !== version) return;
      try { if (sessionStorage.getItem(DETACHED_KEY)) return; } catch { /* Optional storage. */ }
      const lastTerminal = bookmark(TERMINAL_KEY);
      const legacy = data.sessions.find((s) => s.id === lastTerminal);
      const previous = bookmark(NATIVE_KEY) || (legacy ? conversationId(legacy) : lastTerminal);
      if (!previous) return;
      const local = data.sessions.find((s) => conversationId(s) === previous);
      if (local && (local.status === "idle" || local.status === "connecting")) {
        select(local);
        return;
      }
      let item = data.history.find((h) => h.id === previous);
      if (!item && !local) item = (await background)?.sessions.find((h) => h.id === previous);
      if (intent.current !== version || (!local && !item)) return;
      const s = await post<Session>("/sessions", { resumeId: previous, cwd: (item || local)!.cwd });
      if (intent.current === version) select(s);
    })().catch((e: Error) => setError(e.message))
      .finally(() => { restoring.current = null; setLoading(false); });
    restoring.current = task;
    return task;
  }, [refresh, select]);

  useEffect(() => {
    let disposed = false, retry: ReturnType<typeof setTimeout>, socket: WebSocket;
    void restore();
    const connect = () => {
      socket = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/events`);
      socket.onopen = () => { if (!disposed) setConnected(true); };
      socket.onmessage = ({ data }) => {
        const message = JSON.parse(data);
        if (!disposed && message.type === "sessions") {
          ++snapshotVersion.current;
          setSessions(message.sessions);
          if (message.history) setHistory(message.history);
          if (message.pendingTitles) setPendingTitles(message.pendingTitles);
          if (message.sidebarPositions) setSidebarPositions(message.sidebarPositions);
          setUsage(message.terminalUsage);
        }
      };
      socket.onclose = () => {
        if (!disposed) { setConnected(false); setUsage(undefined); retry = setTimeout(connect, 2000); }
      };
      socket.onerror = () => socket.close();
    };
    connect();
    const syncVisible = () => { if (!document.hidden && !restoring.current) void refresh(); };
    const poll = setInterval(syncVisible, 45000);
    document.addEventListener("visibilitychange", syncVisible);
    return () => {
      disposed = true; clearTimeout(retry); clearInterval(poll); socket?.close();
      document.removeEventListener("visibilitychange", syncVisible);
    };
  }, [restore, refresh]);

  const activate = async (input: { cwd: string; resumeId?: string }) => {
    const version = ++intent.current;
    setOpening(input.resumeId || "");
    setError("");
    try {
      const s = await post<Session>("/sessions", input);
      if (intent.current !== version) return;
      if (s.id === selected) setRevision((n) => n + 1);
      select(s);
    } catch (e) { if (intent.current === version) setError((e as Error).message); }
    finally { if (intent.current === version) setOpening(""); }
  };
  const onSubmit = useCallback(() => {
    // Enter also confirms menus. Only a timestamp read from Claude can move a row.
    void (async () => { await refreshingHistory.current; await refresh(); })();
  }, [refresh]);
  const disconnect = () => {
    ++intent.current;
    setOpening("");
    setError("");
    setSelected("");
    try { sessionStorage.setItem(DETACHED_KEY, "1"); } catch { /* Optional storage. */ }
  };
  const rename = async (id: string, title: string) => {
    await patch("/conversations/" + encodeURIComponent(id) + "/title", { title });
  };
  const move = async (id: string, position: SidebarPosition) => {
    const version = snapshotVersion.current;
    try {
      const result = await patch<{ sidebarPositions: SidebarPositions }>("/conversations/" + encodeURIComponent(id) + "/position", { position });
      if (snapshotVersion.current === version) {
        ++snapshotVersion.current;
        setSidebarPositions(result.sidebarPositions);
      }
    } catch (e) { setError((e as Error).message); }
  };
  return { onSubmit, config, sessions, history, pendingTitles, rename, sidebarPositions, move, historyError, selected, revision, session, error, setError, usage, disconnect,
    connected, loading, opening, restore, refreshing, refresh, create: (cwd: string) => activate({ cwd }),
    resume: (item: HistoryItem, terminal?: Session) => {
      if (terminal && (terminal.status === "idle" || terminal.status === "connecting") &&
        conversationId(terminal) === item.id) {
        ++intent.current;
        setOpening("");
        setError("");
        if (terminal.id === selected) setRevision((n) => n + 1);
        select(terminal);
        return;
      }
      return activate({ cwd: item.cwd, resumeId: item.id });
    } };
}
