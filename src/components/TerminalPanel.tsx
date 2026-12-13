import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import { copyTerminalText, localTerminalSelection } from "../terminalSelection";
import "@xterm/xterm/css/xterm.css";
import { clearCommittedInput } from "../terminalInput";
import { Crawl } from "./Holo";
import { emit } from "../motion";
import { TerminalOutput } from "../../shared/terminalOutput";
import { CursorGuard, cursorInPromptFooter, trackCursorVisibility } from "../../shared/terminalCursor";
import { ScrollRepaint } from "../terminalScroll";

const THEME = {
  background: "#04060d", foreground: "#dfe6f3", cursor: "#ffe81f", cursorAccent: "#04060d",
  selectionBackground: "rgba(63, 208, 255, 0.32)",
  black: "#0b0f1a", red: "#ff4d5e", green: "#5dff8a", yellow: "#ffe81f",
  blue: "#4fa8ff", magenta: "#c77dff", cyan: "#3fd0ff", white: "#d4dcec",
  brightBlack: "#5a6784", brightRed: "#ff7a86", brightGreen: "#8dffad", brightYellow: "#fff27a",
  brightBlue: "#7fc1ff", brightMagenta: "#dcaaff", brightCyan: "#8be6ff", brightWhite: "#ffffff",
};

export interface TerminalHandle { paste: (text: string) => boolean; redraw: () => void; copy: () => void; focus: () => void; }
interface Props {
  sessionId?: string;
  openingTitle?: string;
  active: boolean;
  panelKey: number;
  onTerminalState: (key: number, attached: boolean) => void;
  onSubmit: () => void;
}
export const TerminalPanel = forwardRef<TerminalHandle, Props>(
  function TerminalPanel({ sessionId, openingTitle, active, panelKey, onTerminalState, onSubmit }, ref) {
    const host = useRef<HTMLDivElement>(null);
    const terminal = useRef<Terminal | null>(null);
    const writable = useRef(false);
    const visible = useRef(active);
    useLayoutEffect(() => {
      visible.current = active;
      if (active && writable.current) terminal.current?.focus();
    }, [active]);
    const redraw = useRef<() => void>(() => {});
    const [attempt, setAttempt] = useState(0);
    const [notice, setNotice] = useState("Connecting to the remote terminal…");
    const [ended, setEnded] = useState(false);
    const [copyNotice, setCopyNotice] = useState("");
    const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const copy = () => {
      const term = terminal.current;
      const text = term?.getSelection() || "";
      const notify = (message: string) => {
        if (terminal.current !== term) return;
        clearTimeout(copyTimer.current);
        setCopyNotice(message);
        copyTimer.current = setTimeout(() => setCopyNotice(""), 3500);
      };
      if (!text) { notify("Drag over terminal text, then press Copy or ⌘C / Ctrl+Shift+C."); return; }
      void copyTerminalText(text).then(() => notify("Copied to clipboard."),
        () => notify("Clipboard access failed. Keep this window active and try Copy again."));
    };
    // The crawl covers the terminal until its first output, then plays a short exit.
    const [boot, setBoot] = useState<"on" | "exit" | "off">("on");
    useEffect(() => {
      if (boot !== "exit") return;
      const timer = setTimeout(() => setBoot("off"), 700);
      return () => clearTimeout(timer);
    }, [boot]);
    useImperativeHandle(ref, () => ({ paste(text) {
      if (!visible.current || !writable.current || !terminal.current) return false;
      terminal.current.paste(text);
      terminal.current.focus();
      return true;
    }, redraw: () => redraw.current(), copy, focus: () => {
      if (visible.current && writable.current) terminal.current?.focus();
    } }), []);
    useEffect(() => {
      if (!sessionId) return;
      let disposed = false, exited = false, socket: WebSocket;
      let retry: ReturnType<typeof setTimeout>, resizeTimer: ReturnType<typeof setTimeout>;
      let requestedSize = "";
      let submitted: ReturnType<typeof setTimeout> | undefined;
      setNotice("Connecting to the remote terminal…");
      setEnded(false);
      setBoot("on");
      const live = () => {
        setNotice("");
        setBoot((b) => (b === "on" ? "exit" : b));
      };
      const term = new Terminal({
        fontFamily: 'Menlo, Consolas, "Liberation Mono", monospace', fontSize: 13,
        cursorBlink: true, scrollback: 2000, theme: THEME,
      });
      const fit = new FitAddon();
      term.loadAddon(fit);
      term.open(host.current!);
      // Fixed-cell rendering avoids DOM font shaping expanding CJK punctuation.
      try {
        const renderer = new WebglAddon();
        renderer.onContextLoss(() => renderer.dispose());
        term.loadAddon(renderer);
      } catch { /* xterm keeps its DOM renderer when WebGL is unavailable. */ }
      const output = new TerminalOutput(term);
      const ime = clearCommittedInput(term);
      terminal.current = term;
      fit.fit();
      const send = (value: unknown) => {
        if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(value));
      };
      const scrollRepaint = new ScrollRepaint(() => {
        if (visible.current && !disposed && writable.current) send({ type: "input", data: "\x0c" });
      });
      const selection = localTerminalSelection(term, () => scrollRepaint.cancel());
      const size = (force = false, type: "resize" | "repair" = "resize") => {
        if (!visible.current || disposed || !writable.current || !host.current?.clientWidth || !host.current?.clientHeight) return;
        const proposed = fit.proposeDimensions();
        if (!proposed) return;
        const cols = Math.max(20, Math.min(400, proposed.cols)), rows = Math.max(5, Math.min(200, proposed.rows));
        const key = `${cols}:${rows}`;
        if (!force && key === requestedSize) return;
        requestedSize = key;
        // Do not resize optimistically: buffered output still uses the old grid.
        send({ type, cols, rows });
      };
      const cursorVisible = trackCursorVisibility(term);
      const cursorGuard = new CursorGuard(() => visible.current && writable.current && cursorVisible() && cursorInPromptFooter(term),
        () => size(true, "repair"));
      const parsed = term.onWriteParsed(() => cursorGuard.parsed());
      const observer = new ResizeObserver(() => {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(size, 120);
      });
      observer.observe(host.current!);
      const focus = () => size(true);
      term.textarea?.addEventListener("focus", focus);
      redraw.current = () => {
        if (!writable.current) return;
        size(true, "repair");
        term.focus();
      };
      const input = term.onData((data) => {
        if (!visible.current || !writable.current) return;
        // The server's VT emulator answers these device/cursor queries once.
        if (/^\x1b\[(?:\??\d+;\d+R|[?>]?[\d;]*c)$/.test(data)) return;
        if (data === "\r" || data === "\n") {
          clearTimeout(submitted);
          submitted = setTimeout(onSubmit, 1000);
        }
        scrollRepaint.input(data);
        emit("keystroke");
        for (let i = 0; i < data.length;) {
          let end = Math.min(i + 16384, data.length);
          if (end < data.length && /[\uD800-\uDBFF]/.test(data[end - 1])) end--;
          send({ type: "input", data: data.slice(i, end) });
          i = end;
        }
      });
      term.attachCustomKeyEventHandler((event) => {
        if (event.type === "keydown" && event.key.toLowerCase() === "c" &&
          (event.metaKey || (event.ctrlKey && event.shiftKey)) && term.hasSelection()) {
          event.preventDefault();
          copy();
          return false;
        }
        return true;
      });
      const connect = () => {
        if (disposed) return;
        writable.current = false;
        requestedSize = "";
        const query = new URLSearchParams({ id: sessionId, cols: String(Math.max(20, term.cols)), rows: String(Math.max(5, term.rows)) });
        socket = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/terminal?${query}`);
        socket.onmessage = ({ data }) => {
          if (disposed) return;
          const message = JSON.parse(data);
          if (message.type === "snapshot") {
            output.restore(message.cols, message.rows, message.data, () => {
              if (disposed || exited) return;
              writable.current = true;
              onTerminalState(panelKey, true);
              if (message.data) live();
              size(true);
              if (visible.current) term.focus();
            });
          } else if (message.type === "resize") {
            output.resize(message.cols, message.rows);
          } else if (message.type === "data") {
            live();
            output.write(message.data);
          } else if (message.type === "exit") {
            exited = true;
            writable.current = false;
            setEnded(true);
            setBoot("off");
            setNotice(message.error || "Terminal exited. Session history is kept.");
            onTerminalState(panelKey, false);
          }
        };
        socket.onclose = () => {
          scrollRepaint.cancel();
          writable.current = false;
          if (!disposed && !exited) {
            setNotice("Connection lost. Reconnecting…");
            retry = setTimeout(connect, 2000);
          }
        };
        socket.onerror = () => socket.close();
      };
      connect();
      return () => {
        disposed = true;
        writable.current = false;
        clearTimeout(retry);
        clearTimeout(resizeTimer);
        clearTimeout(submitted);
        observer.disconnect();
        term.textarea?.removeEventListener("focus", focus);
        redraw.current = () => {};
        scrollRepaint.cancel();
        clearTimeout(copyTimer.current);
        cursorGuard.dispose();
        parsed.dispose();
        selection.dispose();
        output.dispose();
        input.dispose();
        ime.dispose();
        socket?.close();
        terminal.current = null;
        term.dispose();
      };
    }, [sessionId, attempt, onSubmit, onTerminalState, panelKey]);
    return <section className="terminal-panel" aria-label="Claude Code terminal" aria-hidden={!active} inert={!active}>
      <div className="terminal-host" ref={host} />
      {copyNotice ? <div className="terminal-copy-notice" role="status">{copyNotice}</div> : null}
      {boot !== "off" ? <Crawl status={openingTitle ? `Opening ${openingTitle}…` : notice || "Jump complete"} exiting={boot === "exit"} />
        : notice ? <div className="terminal-notice" role="status">
          <span>{notice}</span>
          {ended ? <button onClick={() => setAttempt((n) => n + 1)}>Reconnect</button> : null}
        </div> : null}
    </section>;
  },
);
