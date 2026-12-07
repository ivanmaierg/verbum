// The frames of the screen, drawn with the same box-drawing characters as
// the TUI. The characters are decoration: they are hidden from a screen
// reader, and the structure is real markup (header, nav, section, footer).

import type { ReactNode } from "react";

const FILL = 240;

// Rule — one row of a line character, cut at the width of the screen.
export function Rule({ double = false }: { double?: boolean }) {
  return (
    <div className="rule" aria-hidden="true">
      {(double ? "═" : "─").repeat(FILL)}
    </div>
  );
}

// Aedicula — a double-line frame with a Latin title, as verbum's overlays.
export function Aedicula({ title, label, children }: { title: string; label: string; children: ReactNode }) {
  const side = "║\n".repeat(FILL);
  return (
    <section className="aed" aria-label={label}>
      <div className="aed-edge" aria-hidden="true">
        <span>╔</span>
        <span className="fill">{"═".repeat(FILL)}</span>
        <span className="au"> {title} </span>
        <span className="fill">{"═".repeat(FILL)}</span>
        <span>╗</span>
      </div>
      <div className="aed-body">
        <span className="aed-side" aria-hidden="true">
          {side}
        </span>
        <div className="aed-content">{children}</div>
        <span className="aed-side" aria-hidden="true">
          {side}
        </span>
      </div>
      <div className="aed-edge" aria-hidden="true">
        <span>╚</span>
        <span className="fill">{"═".repeat(FILL)}</span>
        <span>╝</span>
      </div>
    </section>
  );
}

// G — a glyph that takes exactly one column, whatever font draws it.
export function G({ children, className }: { children: string; className?: string }) {
  return (
    <i className={className === undefined ? "g" : `g ${className}`} aria-hidden="true">
      {children}
    </i>
  );
}
