import type { Terminal } from "@xterm/xterm";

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
