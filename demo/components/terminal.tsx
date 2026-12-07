"use client";

// The live terminal: xterm.js from our own bundle, drawn by this page. No
// frame, no script from another origin. It sits on the same surface as the
// page: its background and text are the visitor's system colors, resolved
// here (xterm.js needs concrete values).

import { useEffect, useRef } from "react";
import type { ITheme } from "@xterm/xterm";
import { authMessage, inertTerminalOptions, resizeMessage, swallowUnneededSequences } from "@/lib/terminal-policy";

export interface LiveSession {
  readonly sessionId: string;
  readonly url: string;
  readonly token: string;
  readonly expiresAt: number;
}

export type EndReason = "quit" | "limit" | "lost" | "failed";

// The visitor's Canvas and CanvasText as rgb() values, and whether the
// surface is dark (for verbum's accent set).
function systemSurface(host: HTMLElement): { theme: ITheme; mode: "dark" | "light" } {
  const probe = document.createElement("span");
  probe.className = "surface-probe";
  host.appendChild(probe);
  const style = getComputedStyle(probe);
  const background = style.backgroundColor;
  const foreground = style.color;
  const signal = style.outlineColor;
  probe.remove();
  const [r = 0, g = 0, b = 0] = (background.match(/[\d.]+/g) ?? []).map(Number);
  const mode = 0.2126 * r + 0.7152 * g + 0.0722 * b < 128 ? "dark" : "light";
  return { theme: { background, foreground, cursor: signal, cursorAccent: background, selectionBackground: signal, selectionForeground: background }, mode };
}

// verbum needs 60 columns. On a narrow screen the terminal uses a smaller
// character, as a terminal program with a smaller font, so 64 columns fit.
const MIN_COLUMNS = 64;

// The character size of the terminal: the size of the page around it, or
// smaller when the room is under MIN_COLUMNS columns.
function fittingFontSize(host: HTMLElement): number {
  const page = Number.parseFloat(getComputedStyle(host).fontSize);
  const probe = document.createElement("span");
  probe.className = "surface-probe";
  probe.textContent = "0".repeat(20);
  host.appendChild(probe);
  const column = probe.getBoundingClientRect().width / 20;
  probe.remove();
  const columns = column > 0 ? host.clientWidth / column : MIN_COLUMNS;
  const size = columns >= MIN_COLUMNS ? page : (page * columns) / MIN_COLUMNS;
  return Math.max(4, Math.floor(size * 2) / 2);
}

export function Terminal({ session, onEnd }: { session: LiveSession; onEnd: (reason: EndReason) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const ended = useRef(onEnd);
  ended.current = onEnd;

  useEffect(() => {
    const element = host.current;
    if (element === null) return;
    let disposed = false;
    let cleanup = () => {};

    void (async () => {
      const [{ Terminal: Xterm }, { FitAddon }, { WebglAddon }] = await Promise.all([
        import("@xterm/xterm"),
        import("@xterm/addon-fit"),
        import("@xterm/addon-webgl"),
      ]);
      if (disposed) return;

      const { theme, mode } = systemSurface(element);
      const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const terminal = new Xterm({
        ...inertTerminalOptions,
        theme,
        fontSize: fittingFontSize(element),
        cursorBlink: !reducedMotion,
      });
      swallowUnneededSequences(terminal, mode);
      const fit = new FitAddon();
      terminal.loadAddon(fit);
      terminal.open(element);
      try {
        // The WebGL renderer draws on a canvas and adds no style element, so
        // the Content-Security-Policy needs no 'unsafe-inline' for styles.
        terminal.loadAddon(new WebglAddon());
      } catch {
        // Without WebGL the terminal still runs with its default renderer.
      }
      fit.fit();

      const socket = new WebSocket(session.url);
      socket.binaryType = "arraybuffer";
      const encoder = new TextEncoder();
      let done = false;
      const finish = (reason: EndReason) => {
        if (done) return;
        done = true;
        ended.current(reason);
      };

      const onResize = () => fit.fit();
      window.addEventListener("resize", onResize);

      socket.addEventListener("open", () => {
        // The credential goes in the first message, not in the address.
        socket.send(authMessage(session.token, terminal.cols, terminal.rows));
        terminal.focus();
      });
      socket.addEventListener("message", (event) => {
        if (event.data instanceof ArrayBuffer) terminal.write(new Uint8Array(event.data));
      });
      socket.addEventListener("close", (event) => finish(event.code === 4408 ? "limit" : event.code === 4000 ? "quit" : "lost"));
      socket.addEventListener("error", () => finish("failed"));

      const send = (data: string | Uint8Array<ArrayBuffer>) => {
        if (socket.readyState === WebSocket.OPEN) socket.send(data);
      };
      terminal.onData((data) => send(encoder.encode(data)));
      terminal.onBinary((data) => send(Uint8Array.from(data, (c) => c.charCodeAt(0))));
      terminal.onResize(({ cols, rows }) => send(resizeMessage(cols, rows)));

      cleanup = () => {
        done = true;
        window.removeEventListener("resize", onResize);
        try {
          socket.close();
        } catch {}
        terminal.dispose();
      };
    })();

    return () => {
      disposed = true;
      cleanup();
    };
  }, [session]);

  return <div ref={host} className="term" role="application" aria-label="verbum terminal. Press q to quit verbum." />;
}
