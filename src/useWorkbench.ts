import { useCallback, useEffect, useRef, useState } from "react";
import { api, post } from "./api";
import type { Bootstrap, HistoryItem, Session } from "../shared/types";
import { conversationId } from "./sessionSelection";

const TERMINAL_KEY = "claude-ssh-workbench.selected-session"; // Existing bookmarks.
const NATIVE_KEY = "claude-ssh-workbench.selected-conversation";
function bookmark(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}
type Listing = { sessions: HistoryItem[]; terminals: Session[] };

export function useWorkbench() {
  const [config, setConfig] = useState<Bootstrap>();
  const [sessions, setSessions] = useState<Session[]>([]);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [historyError, setHistoryError] = useState("");
  const [selected, setSelected] = useState("");
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  const [connected, setConnected] = useState(false);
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
    setSessions((old) => [...old.filter((x) => x.id !== s.id), s]);
    setSelected(s.id);
  }, []);

  const refresh = useCallback(() => {
    if (refreshingHistory.current) return refreshingHistory.current;
    setRefreshing(true);
    const task = api<Listing>("/history").then((data) => {
      setHistory(data.sessions);
      setSessions(data.terminals);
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
      const data = await api<Bootstrap>("/bootstrap");
      setConfig(data);
      setSessions(data.sessions);
      setHistory(data.history);
      const remote = await refresh();
      if (intent.current !== version) return;
      const terminals = remote?.terminals || data.sessions;
      const lastTerminal = bookmark(TERMINAL_KEY);
      const legacy = terminals.find((s) => s.id === lastTerminal);
      const previous = bookmark(NATIVE_KEY) || (legacy ? conversationId(legacy) : lastTerminal);
      const item = (remote?.sessions || data.history).find((h) => h.id === previous);
      if (item && remote) {
        const s = await post<Session>("/sessions", { resumeId: item.id, cwd: item.cwd });
        if (intent.current === version) select(s);
      } else {
        const local = terminals.find((s) => conversationId(s) === previous);
        if (local) select(local);
      }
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
        if (!disposed && message.type === "sessions") setSessions(message.sessions);
      };
      socket.onclose = () => {
        if (!disposed) { setConnected(false); retry = setTimeout(connect, 2000); }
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
  return { config, sessions, history, historyError, selected, revision, session, error, setError,
    connected, loading, opening, restore, refreshing, refresh, create: (cwd: string) => activate({ cwd }),
    resume: (item: HistoryItem) => activate({ cwd: item.cwd, resumeId: item.id }) };
}
