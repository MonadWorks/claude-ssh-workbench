import type { Terminal } from "@xterm/xterm";

// SerializeAddon does not include DECTCEM. A viewer attaching halfway
// through a repaint must keep the cursor hidden until the remote shows it.
export function trackCursorVisibility(term: Pick<Terminal, "parser">) {
  let visible = true;
  for (const final of ["h", "l"]) {
    term.parser.registerCsiHandler({ prefix: "?", final }, params => {
      if (params.includes(25)) visible = final === "h";
      return false;
    });
  }
  const reset = () => { visible = true; return false; };
  term.parser.registerCsiHandler({ intermediates: "!", final: "p" }, reset);
  term.parser.registerEscHandler({ final: "c" }, reset);
  return () => visible;
}

export function snapshotCursor(term: Pick<Terminal, "buffer" | "cols" | "modes">, visible: boolean) {
  const b = term.buffer.active;
  // Relative moves in the serialized screen can drift on wide cells. Use the
  // absolute position on Claude's screen, preserving pending wraps at the edge.
  const position = b.type === "alternate" && !term.modes.originMode && b.cursorX < term.cols
    ? `\x1b[${b.cursorY + 1};${b.cursorX + 1}H` : "";
  return position + (visible ? "\x1b[?25h" : "\x1b[?25l");
}

// In Claude's alternate-screen editor the rule and permission footer sit
// outside the editable prompt. A regular shell can use every row.
export function cursorInPromptFooter(term: Pick<Terminal, "buffer" | "rows">) {
  const b = term.buffer.active;
  if (b.type !== "alternate" || b.cursorY < term.rows - 4) return false;
  const line = (y: number) => b.getLine(b.baseY + y)?.translateToString(true).trim() || "";
  const footer = (s: string) => s.includes("bypass permissions") &&
    (/[⏵▶]{2}/.test(s) || s.includes("shift+tab"));
  const rule = (s: string) => /^─{8,}$/.test(s);
  const y = b.cursorY;
  return (footer(line(y)) && (y === term.rows - 1 || rule(line(y - 1)))) ||
    (rule(line(y)) && footer(line(y + 1)));
}

export class CursorGuard {
  private timer?: ReturnType<typeof setTimeout>;
  private attempted = false;
  constructor(private misplaced: () => boolean, private repair: () => void) {}
  parsed() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      // A VT renderer moves through the footer while painting. Inspect only
      // settled frames, and repair once until a healthy frame is observed.
      if (!this.misplaced()) this.attempted = false;
      else if (!this.attempted) {
        this.attempted = true;
        this.repair();
      }
    }, 350);
  }
  dispose() { clearTimeout(this.timer); }
}
