import type { Session } from "../shared/types";

export type OpenTarget = { cwd: string; resumeId?: string; title: string };
export type TerminalView = { key: number; session?: Session; opening?: OpenTarget; openError?: string };
type OpenTerminal = { key: number; session: Session; lastUsed: number };
type State = { view: TerminalView; open: OpenTerminal[] };
export const initialViews: State = { view: { key: 0 }, open: [] };
type Action =
  | { type: "opening"; key: number; target: OpenTarget; error?: string }
  | { type: "select"; key: number; session: Session }
  | { type: "close" | "exited" | "attached"; key: number };

export function terminalViews(state: State, action: Action): State {
  switch (action.type) {
    case "opening":
      return { ...state, view: { key: action.key, opening: action.target, openError: action.error } };
    case "select": {
      const existing = state.open.find((v) => v.session.id === action.session.id);
      const tab = { key: existing?.key ?? action.key, session: action.session, lastUsed: action.key };
      const open = existing ? state.open.map((v) => v === existing ? tab : v) : [...state.open, tab];
      return { open, view: tab };
    }
    case "close": {
      const open = state.open.filter((v) => v.key !== action.key);
      if (state.view.key !== action.key) return { open, view: state.view };
      const previous = open.reduce<OpenTerminal | undefined>((last, v) =>
        !last || v.lastUsed > last.lastUsed ? v : last, undefined);
      return { open, view: previous ?? { key: action.key } };
    }
    case "exited":
      // Keep an active error screen and its Reconnect button until the user leaves it.
      return { ...state, open: state.open.filter((v) => v.key !== action.key) };
    case "attached": {
      const { view } = state;
      if (view.key !== action.key || !view.session || state.open.some((v) => v.key === action.key)) return state;
      return { ...state, open: [...state.open, { key: view.key, session: view.session, lastUsed: action.key }] };
    }
  }
}
