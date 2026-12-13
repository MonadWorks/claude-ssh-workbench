import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { api, patch, post } from "./api";
import type { Bootstrap, HistoryItem, Session, SidebarPosition, SidebarPositions, TerminalUsage } from "../shared/types";
import { conversationId, displayTitle } from "./sessionSelection";
import { initialViews, terminalViews, type OpenTarget } from "./terminalViews";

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
  const [{ view, open }, dispatch] = useReducer(terminalViews, initialViews);
  const [error, setError] = useState("");
  const [connected, setConnected] = useState(false);
  const [usage, setUsage] = useState<TerminalUsage>();
  const [refreshing, setRefreshing] = useState(false);
  const [loading, setLoading] = useState(true);
  const intent = useRef(0);
  const restoring = useRef<Promise<void> | null>(null);
  const refreshingHistory = useRef<Promise<Listing | undefined> | null>(null);
  const selected = view.session?.id ?? "";
  const session = sessions.find((s) => s.id === selected) ?? view.session;
  const nativeId = session && conversationId(session);
  useEffect(() => {
    if (selected && nativeId) {
      try {
        localStorage.setItem(TERMINAL_KEY, selected);
        localStorage.setItem(NATIVE_KEY, nativeId);
      } catch { /* Optional storage. */ }
    }
  }, [selected, nativeId]);

  const select = useCallback((s: Session, key: number) => {
    try { sessionStorage.removeItem(DETACHED_KEY); } catch { /* Optional storage. */ }
    setSessions((old) => [...old.filter((x) => x.id !== s.id), s]);
    dispatch({ type: "select", key, session: s });
  }, []);

  const activate = useCallback(async (target: OpenTarget, key = ++intent.current) => {
    dispatch({ type: "opening", key, target });
    setError("");
    try {
      const s = await post<Session>("/sessions", { cwd: target.cwd, resumeId: target.resumeId });
      if (intent.current === key) select(s, key);
    } catch (e) {
      if (intent.current === key) dispatch({ type: "opening", key, target, error: (e as Error).message });
    }
  }, [select]);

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

  useEffect(() => {
    if (!historyError) return;
    const retry = setTimeout(() => { if (!document.hidden) void refresh(); }, 5000);
    return () => clearTimeout(retry);
  }, [historyError, refresh]);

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
        select(local, version);
        return;
      }
      let item = data.history.find((h) => h.id === previous);
      if (!item && !local) item = (await background)?.sessions.find((h) => h.id === previous);
      if (intent.current !== version || (!local && !item)) return;
      const target = (item || local)!;
      await activate({ resumeId: previous, cwd: target.cwd, title: data.pendingTitles?.[previous] || displayTitle(target) }, version);
    })().catch((e: Error) => { if (intent.current === version) setError(e.message); })
      .finally(() => { restoring.current = null; setLoading(false); });
    restoring.current = task;
    return task;
  }, [refresh, select, activate]);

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

  const onSubmit = useCallback(() => {
    // Enter also confirms menus. Only a timestamp read from Claude can move a row.
    void (async () => { await refreshingHistory.current; await refresh(); })();
  }, [refresh]);
  const disconnect = (key = view.key) => {
    if (key === view.key) {
      ++intent.current;
      setError("");
      if (!open.some((v) => v.key !== key)) {
        try { sessionStorage.setItem(DETACHED_KEY, "1"); } catch { /* Optional storage. */ }
      }
    }
    dispatch({ type: "close", key });
  };
  const focusSession = (s: Session) => {
    if (view.session?.id === s.id && open.some((v) => v.key === view.key)) return;
    setError("");
    select(s, ++intent.current);
  };
  const onTerminalState = useCallback((key: number, attached: boolean) => {
    dispatch({ type: attached ? "attached" : "exited", key });
  }, []);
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
  return { onSubmit, config, sessions, history, pendingTitles, rename, sidebarPositions, move, historyError, selected, view, open, onTerminalState, focusSession, session, error, setError, usage, disconnect,
    connected, loading, restore, refreshing, refresh, create: (cwd: string) => activate({ cwd, title: "New session" }),
    retryOpening: () => { if (view.opening) void activate(view.opening); },
    resume: (item: HistoryItem, terminal?: Session) => {
      const retained = open.map((v) => sessions.find((s) => s.id === v.session.id) ?? v.session)
        .find((s) => conversationId(s) === item.id);
      if (retained) return focusSession(retained);
      if (terminal && (terminal.status === "idle" || terminal.status === "connecting") &&
        conversationId(terminal) === item.id) {
        focusSession(terminal);
        return;
      }
      return activate({ cwd: item.cwd, resumeId: item.id, title: pendingTitles[item.id] || displayTitle(item) });
    } };
}
