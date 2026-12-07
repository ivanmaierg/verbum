"use client";

// The whole page: one terminal screen. The frieze on top, the actions as
// rows, the session in an aedicula, the HUD as the last line. Keyboard
// first, as verbum: the arrows move between rows, Enter activates, ? shows
// the keys, Escape closes what is open.

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Aedicula, G, Rule } from "@/components/frame";
import { Terminal, type EndReason, type LiveSession } from "@/components/terminal";

const REPOSITORY = "https://github.com/ivanmaierg/verbum";

type State =
  | { kind: "ready"; notice?: string; problem?: string }
  | { kind: "starting" }
  | { kind: "live"; session: LiveSession };

const END_NOTICES: Record<EndReason, string> = {
  quit: "verbum closed",
  limit: "the 10 minute limit was reached",
  lost: "the terminal disconnected",
  failed: "the terminal could not connect",
};

const clock = (ms: number) => {
  const left = Math.max(0, Math.round(ms / 1000));
  return `${String(Math.floor(left / 60)).padStart(2, "0")}:${String(left % 60).padStart(2, "0")}`;
};

// Tells the site that the session is over, so the sandbox stops now.
function reportEnd(session: LiveSession) {
  const body = JSON.stringify({ sessionId: session.sessionId, token: session.token });
  if (!navigator.sendBeacon("/api/session-end", new Blob([body], { type: "text/plain" }))) {
    void fetch("/api/session-end", { method: "POST", body, keepalive: true, credentials: "omit" }).catch(() => {});
  }
}

export function Screen({ version }: { version: string }) {
  const [state, setState] = useState<State>({ kind: "ready" });
  const [active, setActive] = useState(0);
  const [keys, setKeys] = useState(false);
  const [now, setNow] = useState(0);
  const rows = useRef<Array<HTMLElement | null>>([]);
  const live = state.kind === "live" ? state.session : undefined;

  const end = useCallback((notice: string) => {
    setState((current) => {
      if (current.kind === "live") reportEnd(current.session);
      return { kind: "ready", notice };
    });
  }, []);

  const start = useCallback(async () => {
    setState({ kind: "starting" });
    try {
      // The only thing the page tells the session function: less motion or not.
      const motion = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? { motion: "reduce" } : {};
      const res = await fetch("/api/session", {
        method: "POST",
        credentials: "omit",
        cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(motion),
      });
      const body = (await res.json()) as Partial<LiveSession> & { message?: string };
      if (res.ok && typeof body.url === "string" && typeof body.token === "string" && typeof body.sessionId === "string") {
        setState({ kind: "live", session: body as LiveSession });
      } else {
        setState({ kind: "ready", problem: typeof body.message === "string" ? body.message : "The demo could not start a terminal. Try again in a minute." });
      }
    } catch {
      setState({ kind: "ready", problem: "The demo could not start a terminal. Check your connection and try again." });
    }
  }, []);

  // The clock of a live session.
  useEffect(() => {
    if (live === undefined) return;
    setNow(Date.now());
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    const leave = () => reportEnd(live);
    window.addEventListener("pagehide", leave);
    return () => {
      window.clearInterval(tick);
      window.removeEventListener("pagehide", leave);
    };
  }, [live]);

  // The keys of the page. Keys typed in the terminal belong to verbum.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest(".term") !== null && target?.closest(".term") !== undefined) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const count = rows.current.filter((row) => row !== null).length;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const next = (active + (event.key === "ArrowDown" ? 1 : count - 1)) % count;
        setActive(next);
        rows.current[next]?.focus();
      } else if (event.key === "Enter" && !(target instanceof HTMLButtonElement || target instanceof HTMLAnchorElement)) {
        event.preventDefault();
        rows.current[active]?.click();
      } else if (event.key === "?") {
        setKeys((shown) => !shown);
      } else if (event.key === "Escape") {
        if (keys) setKeys(false);
        else if (live !== undefined) end("session ended");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, keys, live, end]);

  const row = (index: number) => ({
    ref: (element: HTMLElement | null) => {
      rows.current[index] = element;
    },
    active: active === index,
    onFocus: () => setActive(index),
    onMouseEnter: () => setActive(index),
  });
  const mark = (index: number) => (active === index ? <G>▸</G> : " ");

  return (
    <main className="screen">
      <Rule double />
      <header className="frieze">
        <h1 className="au m-0 text-[1em] font-normal">VERBVM</h1>
        <span className="st" aria-hidden="true">
          D E M O N S T R A T I O
        </span>
        <span className="dm">v{version}</span>
      </header>
      <Rule />

      <div className="line" />
      <p className="line m-0 pl-[3ch]">Read the Bible from your terminal.</p>
      <p className="line dm m-0 pl-[3ch]">A real session of verbum, in your browser, for up to 10 minutes.</p>
      <div className="line" />

      <nav aria-label="Actions">
        {live === undefined ? (
          <Button {...row(0)} onClick={() => void start()} disabled={state.kind === "starting"}>
            {mark(0)} {state.kind === "starting" ? "starting a session…" : "start a session"}
          </Button>
        ) : (
          <Button {...row(0)} variant="danger" onClick={() => end("session ended")}>
            {mark(0)} end the session
          </Button>
        )}
        <Button {...row(1)} asChild>
          <a href={REPOSITORY} rel="noopener noreferrer">
            {mark(1)} view on GitHub
          </a>
        </Button>
        <Button {...row(2)} asChild>
          <a href={`${REPOSITORY}#install`} rel="noopener noreferrer">
            {mark(2)} how to install
          </a>
        </Button>
        <Button {...row(3)} onClick={() => setKeys((shown) => !shown)} aria-expanded={keys}>
          {mark(3)} {keys ? "hide the keys" : "show the keys"}
        </Button>
      </nav>
      <div className="line" />

      {keys ? (
        <>
          <Aedicula title="CLAVES" label="Keys">
            <dl className="m-0">
              {[
                ["↑ ↓", "move between the rows"],
                ["Enter", "open the active row"],
                ["?", "show or hide the keys"],
                ["Esc", "close the keys; end the session (outside the terminal)"],
                ["q", "inside the terminal: quit verbum"],
              ].map(([key, what]) => (
                <div className="line flex gap-[2ch]" key={key}>
                  <dt className="gh w-[8ch] shrink-0">{key}</dt>
                  <dd className="m-0">{what}</dd>
                </div>
              ))}
            </dl>
          </Aedicula>
          <div className="line" />
        </>
      ) : null}

      <Aedicula title="SESSIO" label="Session">
        {live !== undefined ? (
          <Terminal session={live} onEnd={(reason) => end(END_NOTICES[reason])} />
        ) : (
          <div aria-hidden="true">
            <div className="line">
              <span className="au">IOANNES · III</span>
              {"  "}
              <span className="st">E V A N G E L I V M</span>
              {"  "}
              <span className="la">BSB</span>
            </div>
            <div className="line" />
            <div className="line">
              <span className="dm">{"    15"}</span>
              {"  that everyone who believes in Him"}
            </div>
            <div className="line">{"        may have eternal life."}</div>
            <div className="line">
              <span className="gh">
                {" "}
                <G>☞</G>
                {"  16"}
              </span>
              {"  For God so loved the world that He"}
            </div>
            <div className="line">{"        gave His one and only Son,"}</div>
            <div className="line" />
            <div className="line">
              <span className="gh">JHN·03·016</span>
              <span className="dm"> │ </span>
              <span className="la">BSB</span>
              <span className="dm"> │ </span>
              <G className="gh">◆</G>
              <span className="dm"> mem</span>
            </div>
          </div>
        )}
      </Aedicula>

      <div className="line" />
      <p className="line dm m-0 pl-[3ch]">One person: 5 sessions in 24 hours, one at a time. Nothing is stored on your device. No analytics.</p>
      <p className="line dm m-0 pl-[3ch]">Bible text: the Free Use Bible API (AO Lab).</p>
      <div className="line" />

      <Rule />
      <footer className="hud">
        <span role="status" aria-live="polite">
          {state.kind === "live" ? (
            <>
              <G className="gh">●</G>
              <span className="gh"> live</span>
              <span className="dm"> │ </span>
              {clock(state.session.expiresAt - now)}
              <span className="dm"> left</span>
            </>
          ) : state.kind === "starting" ? (
            <>
              <G className="gh">◆</G>
              <span className="gh"> starting</span>
            </>
          ) : state.problem !== undefined ? (
            <>
              <G className="ru">⚠</G>
              <span className="ru"> {state.problem}</span>
            </>
          ) : (
            <>
              <G className="dm">○</G>
              <span className="dm"> ready{state.notice !== undefined ? ` │ ${state.notice}` : ""}</span>
            </>
          )}
        </span>
        <span className="dm hud-keys" aria-hidden="true">
          ↵ open  esc end  ? keys
        </span>
      </footer>
    </main>
  );
}
