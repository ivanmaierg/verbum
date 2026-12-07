// The terminal bridge: the one program a sandbox exposes. It gives one
// browser one terminal that runs one program (verbum), and nothing else.
//
// Why not ttyd: ttyd's credentials are HTTP basic auth (a page on another
// origin cannot send it with a WebSocket) or a secret path in the URL. This
// bridge takes the credential in the first message and checks its SHA-256,
// so the sandbox never holds the credential and the URL is not the secret.
// It serves no page, no file transfer and no options: less to attack. It is
// built with the same pinned Bun as verbum, so there is no other binary to
// download and verify.
//
// The rules:
// - One WebSocket path. Every other request is a 404.
// - The first message must be the credential, within AUTH_SECONDS. A wrong
//   or late credential closes the socket.
// - One client, once. After a client is accepted, every other socket is
//   refused, also after that client is gone. The program is never restarted.
// - The program is started directly (exec, no shell) with fixed arguments
//   and a fixed environment. Nothing from the client becomes an argument, an
//   environment variable or a path.
// - When the program ends, or the client goes away, or the time limit
//   passes, the bridge ends everything and exits.

import { createHash, timingSafeEqual } from "node:crypto";

export interface BridgeOptions {
  readonly port: number;
  readonly hostname?: string;
  // SHA-256 (hex) of the credential.
  readonly tokenSha256: string;
  // The program and its arguments. The demo passes the verbum binary alone.
  readonly program: ReadonlyArray<string>;
  // The whole environment of the program.
  readonly env: Record<string, string>;
  readonly cwd?: string;
  // When set, only a page of this origin may connect.
  readonly allowedOrigin?: string;
  readonly maxSeconds: number;
  readonly authSeconds?: number;
  // Called once, when the bridge is done (the caller exits the process).
  readonly onDone?: (reason: string) => void;
}

export const WS_PATH = "/term";
export const AUTH_SECONDS = 10;
const MAX_PENDING = 4; // sockets that have not sent the credential yet
const MAX_MESSAGE_BYTES = 8 * 1024; // one message of input from the browser
const MAX_BUFFERED_BYTES = 4 * 1024 * 1024; // output waiting for a slow client
const MIN_SIZE = { cols: 20, rows: 5 };
const MAX_SIZE = { cols: 400, rows: 200 };

// WebSocket close codes of the bridge.
export const CLOSE = { badCredential: 4401, taken: 4409, timeLimit: 4408, programEnded: 4000 } as const;

type SocketData = { authed: boolean; timer?: ReturnType<typeof setTimeout> };

const clamp = (value: unknown, min: number, max: number, fallback: number) =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.floor(value))) : fallback;

export function startBridge(options: BridgeOptions) {
  const expected = Buffer.from(options.tokenSha256, "hex");
  if (expected.length !== 32) throw new Error("bridge: the credential hash must be a SHA-256 in hex");
  let taken = false; // a client was accepted (now or before)
  let pending = 0;
  let done = false;
  let proc: ReturnType<typeof Bun.spawn> | undefined;
  let client: import("bun").ServerWebSocket<SocketData> | undefined;

  const finish = (reason: string, code: number = CLOSE.programEnded) => {
    if (done) return;
    done = true;
    clearTimeout(limit);
    try {
      client?.close(code, reason);
    } catch {}
    try {
      proc?.kill("SIGHUP");
    } catch {}
    // A program that ignores SIGHUP is killed.
    const hard = setTimeout(() => {
      try {
        proc?.kill("SIGKILL");
      } catch {}
    }, 2000);
    const settle = async () => {
      await proc?.exited.catch(() => {});
      clearTimeout(hard);
      server.stop(true);
      options.onDone?.(reason);
    };
    void settle();
  };

  const limit = setTimeout(() => finish("time limit", CLOSE.timeLimit), options.maxSeconds * 1000);

  const accept = (ws: import("bun").ServerWebSocket<SocketData>, cols: number, rows: number) => {
    taken = true;
    client = ws;
    ws.data.authed = true;
    clearTimeout(ws.data.timer);
    pending--;
    proc = Bun.spawn([...options.program], {
      ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
      env: options.env,
      terminal: {
        cols,
        rows,
        name: "xterm-256color",
        data(_terminal, bytes) {
          if (done) return;
          // A client that does not read is disconnected: output is not kept without bound.
          if (ws.getBufferedAmount() > MAX_BUFFERED_BYTES) return finish("the client is too slow");
          ws.sendBinary(bytes);
        },
      },
    });
    void proc.exited.then(() => finish("the program ended"));
  };

  const server = Bun.serve<SocketData, never>({
    port: options.port,
    hostname: options.hostname ?? "0.0.0.0",
    fetch(request, srv) {
      const url = new URL(request.url);
      if (url.pathname !== WS_PATH || request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
        return new Response("not found\n", { status: 404 });
      }
      if (options.allowedOrigin !== undefined && request.headers.get("origin") !== options.allowedOrigin) {
        return new Response("forbidden\n", { status: 403 });
      }
      if (taken || done) return new Response("gone\n", { status: 410 });
      if (pending >= MAX_PENDING) return new Response("busy\n", { status: 503 });
      return srv.upgrade(request, { data: { authed: false } }) ? undefined : new Response("upgrade failed\n", { status: 400 });
    },
    websocket: {
      maxPayloadLength: MAX_MESSAGE_BYTES,
      idleTimeout: 120,
      open(ws) {
        pending++;
        ws.data.timer = setTimeout(() => ws.close(CLOSE.badCredential, "no credential"), (options.authSeconds ?? AUTH_SECONDS) * 1000);
      },
      message(ws, message) {
        if (!ws.data.authed) {
          // The first message: { "type": "auth", "token": "...", "cols": n, "rows": n }.
          let auth: { type?: unknown; token?: unknown; cols?: unknown; rows?: unknown };
          try {
            auth = JSON.parse(typeof message === "string" ? message : "") as typeof auth;
          } catch {
            return ws.close(CLOSE.badCredential, "bad credential");
          }
          const presented =
            auth.type === "auth" && typeof auth.token === "string"
              ? createHash("sha256").update(auth.token).digest()
              : Buffer.alloc(32);
          if (auth.type !== "auth" || !timingSafeEqual(presented, expected)) return ws.close(CLOSE.badCredential, "bad credential");
          if (taken) return ws.close(CLOSE.taken, "the terminal is taken");
          return accept(ws, clamp(auth.cols, MIN_SIZE.cols, MAX_SIZE.cols, 100), clamp(auth.rows, MIN_SIZE.rows, MAX_SIZE.rows, 30));
        }
        if (typeof message === "string") {
          // A text message is a control message; the only one is a resize.
          try {
            const control = JSON.parse(message) as { type?: unknown; cols?: unknown; rows?: unknown };
            if (control.type === "resize") {
              proc?.terminal?.resize(
                clamp(control.cols, MIN_SIZE.cols, MAX_SIZE.cols, 100),
                clamp(control.rows, MIN_SIZE.rows, MAX_SIZE.rows, 30),
              );
            }
          } catch {}
          return;
        }
        // A binary message is keyboard input for the program.
        proc?.terminal?.write(message);
      },
      close(ws) {
        clearTimeout(ws.data.timer);
        if (ws.data.authed) finish("the client left");
        else pending--;
      },
    },
  });

  return { port: server.port ?? options.port, stop: () => finish("stopped") };
}

// The program a sandbox runs. Everything comes from the environment the
// session function sets; nothing comes from the visitor.
if (import.meta.main) {
  const need = (name: string) => {
    const value = process.env[name];
    if (value === undefined || value === "") {
      console.error(`bridge: ${name} is not set`);
      process.exit(2);
    }
    return value;
  };
  const program = need("BRIDGE_PROGRAM");
  // The environment of verbum: a fixed list. The bridge's own variables and
  // everything else in the bridge's environment stay out.
  const env: Record<string, string> = {
    TERM: "xterm-256color",
    COLORTERM: "truecolor",
    LANG: "C.UTF-8",
    LC_ALL: "C.UTF-8",
    PATH: "/usr/bin:/bin",
    HOME: process.env.HOME ?? "/tmp",
  };
  for (const name of ["VERBUM_API_BASE_URL", "VERBUM_CACHE_DIR", "VERBUM_CONFIG_DIR", "VERBUM_NO_MOTION"]) {
    const value = process.env[name];
    if (value !== undefined) env[name] = value;
  }
  const origin = process.env.BRIDGE_ALLOWED_ORIGIN;
  const bridge = startBridge({
    port: Number(need("BRIDGE_PORT")),
    ...(process.env.BRIDGE_HOSTNAME === undefined ? {} : { hostname: process.env.BRIDGE_HOSTNAME }),
    tokenSha256: need("BRIDGE_TOKEN_SHA256"),
    program: [program],
    env,
    cwd: process.env.HOME ?? "/tmp",
    ...(origin === undefined || origin === "" ? {} : { allowedOrigin: origin }),
    maxSeconds: Number(need("BRIDGE_MAX_SECONDS")),
    onDone: (reason) => {
      console.log(`bridge: done (${reason})`);
      process.exit(0);
    },
  });
  console.log(`bridge: listening on ${bridge.port}`);
}
