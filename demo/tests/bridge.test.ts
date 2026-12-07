import { describe, it, expect, afterEach } from "bun:test";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CLOSE, startBridge, type BridgeOptions } from "../sandbox/bridge";

const TOKEN = "a-session-credential-of-43-characters-xxxxxx";
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

const scratch = mkdtempSync(join(tmpdir(), "verbum-bridge-"));
const stops: Array<() => void> = [];
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
});
process.on("exit", () => rmSync(scratch, { recursive: true, force: true }));

// A program for the bridge to run: a script file that is exec'd directly.
function program(name: string, source: string): string {
  const path = join(scratch, name);
  writeFileSync(path, `#!${process.execPath}\n${source}\n`);
  chmodSync(path, 0o755);
  return path;
}

// Prints a line, then echoes what it reads until it reads "q".
const echo = program(
  "echo.js",
  // Raw mode first: after "ready" every key is a byte for the program.
  `process.stdin.setRawMode(true);
process.stdout.write("ready " + process.argv.slice(2).length + " " + process.stdout.columns + "x" + process.stdout.rows + "\\n");
process.stdout.on("resize", () => process.stdout.write("size " + process.stdout.columns + "x" + process.stdout.rows + "\\n"));
process.stdin.on("data", (d) => { if (d.toString() === "q") process.exit(0); process.stdout.write("got:" + JSON.stringify(d.toString()) + "\\n"); });`,
);

function bridge(overrides: Partial<BridgeOptions> = {}) {
  let doneReason: string | undefined;
  const done = new Promise<string>((resolve) => {
    const b = startBridge({
      port: 0,
      hostname: "127.0.0.1",
      tokenSha256: sha(TOKEN),
      program: [echo],
      env: { PATH: "/usr/bin:/bin", TERM: "xterm-256color" },
      maxSeconds: 30,
      onDone: (reason) => {
        doneReason = reason;
        resolve(reason);
      },
      ...overrides,
    });
    port = b.port;
    stops.push(b.stop);
  });
  return { port, done, reason: () => doneReason };
}
let port = 0;

interface Client {
  ws: WebSocket;
  text: () => string;
  closed: Promise<{ code: number; reason: string }>;
  until: (pattern: RegExp, ms?: number) => Promise<string>;
}

function connect(p: number, first?: unknown, headers: Record<string, string> = {}): Promise<Client> {
  return new Promise((resolve, reject) => {
    // Bun's WebSocket client accepts headers (a browser cannot set them).
    const ws = new WebSocket(`ws://127.0.0.1:${p}/term`, { headers } as never);
    ws.binaryType = "arraybuffer";
    let received = "";
    const closed = new Promise<{ code: number; reason: string }>((r) => ws.addEventListener("close", (e) => r({ code: e.code, reason: e.reason })));
    ws.addEventListener("message", (e) => {
      received += typeof e.data === "string" ? e.data : new TextDecoder().decode(e.data as ArrayBuffer);
    });
    const client: Client = {
      ws,
      text: () => received,
      closed,
      until: async (pattern, ms = 4000) => {
        const end = Date.now() + ms;
        while (!pattern.test(received)) {
          if (Date.now() > end) throw new Error(`timeout waiting for ${pattern}; got ${JSON.stringify(received)}`);
          await Bun.sleep(10);
        }
        return received;
      },
    };
    ws.addEventListener("open", () => {
      if (first !== undefined) ws.send(typeof first === "string" ? first : JSON.stringify(first));
      resolve(client);
    });
    ws.addEventListener("error", () => reject(new Error("could not connect")));
    void closed.then(() => resolve(client));
  });
}

const auth = (token = TOKEN, cols = 100, rows = 30) => ({ type: "auth", token, cols, rows });
const keys = (text: string) => new TextEncoder().encode(text);

describe("the terminal bridge", () => {
  it("with the credential: runs the program in a terminal of the asked size, and passes keys and output", async () => {
    const b = bridge();
    const c = await connect(b.port, auth(TOKEN, 90, 28));
    await c.until(/ready 0 90x28/);
    c.ws.send(keys("a"));
    await c.until(/got:"a"/);
    c.ws.close();
  });

  it("the program gets no argument and only the fixed environment: nothing from the client", async () => {
    const dump = program("env.js", `process.stdout.write("ENV " + JSON.stringify({ argv: process.argv.slice(2), env: Object.keys(process.env).sort() }) + " END\\n"); setTimeout(() => {}, 5000);`);
    const b = bridge({ program: [dump], env: { PATH: "/usr/bin:/bin", TERM: "xterm-256color", VERBUM_CACHE_DIR: "/x" } });
    const c = await connect(b.port, { ...auth(), command: "/bin/sh", args: ["-c", "id"], env: { EVIL: "1" }, program: "/bin/sh" });
    const text = await c.until(/ENV .* END/);
    const seen = JSON.parse(/ENV (.*) END/.exec(text)![1]!) as { argv: string[]; env: string[] };
    expect(seen.argv).toEqual([]);
    expect(seen.env.filter((name) => !name.startsWith("__")).sort()).toEqual(["PATH", "TERM", "VERBUM_CACHE_DIR"]);
    c.ws.close();
  });

  it("without the credential: the socket is closed and the program never starts", async () => {
    const marker = join(scratch, "started-1");
    const touch = program("touch1.js", `require("fs").writeFileSync(${JSON.stringify(marker)}, "x"); setTimeout(() => {}, 5000);`);
    const b = bridge({ program: [touch] });
    for (const first of [auth("wrong"), auth(""), { type: "auth" }, { token: TOKEN }, "not json", { type: "resize", cols: 80, rows: 24 }]) {
      const c = await connect(b.port, first);
      expect((await c.closed).code).toBe(CLOSE.badCredential);
    }
    // Binary input before the credential is not input.
    const c = await connect(b.port);
    c.ws.send(keys("ls\n"));
    expect((await c.closed).code).toBe(CLOSE.badCredential);
    await Bun.sleep(100);
    expect(existsSync(marker)).toBe(false);
  });

  it("a socket that sends no credential in time is closed", async () => {
    const b = bridge({ authSeconds: 0.2 });
    const c = await connect(b.port);
    expect((await c.closed).code).toBe(CLOSE.badCredential);
  });

  it("one client only: a second socket is refused, also with the right credential", async () => {
    const b = bridge();
    const first = await connect(b.port, auth());
    await first.until(/ready/);
    await expect(connect(b.port, auth())).rejects.toThrow();
    first.ws.close();
  });

  it("serves nothing but the terminal path", async () => {
    const b = bridge();
    for (const path of ["/", "/term", "/token", "/index.html", "/../etc/passwd", "/term/x"]) {
      const res = await fetch(`http://127.0.0.1:${b.port}${path}`);
      expect(res.status).toBe(404);
    }
  });

  it("refuses a page of another origin when an origin is set", async () => {
    const b = bridge({ allowedOrigin: "https://verbum-demo.vercel.app" });
    await expect(connect(b.port, auth(), { origin: "https://evil.example" })).rejects.toThrow();
    const ok = await connect(b.port, auth(), { origin: "https://verbum-demo.vercel.app" });
    await ok.until(/ready/);
    ok.ws.close();
  });

  it("when the program quits: the socket closes, the bridge is done, and nothing is started again", async () => {
    const counter = join(scratch, "starts-quit");
    const counted = program(
      "counted.js",
      `const fs = require("fs"); fs.appendFileSync(${JSON.stringify(counter)}, "x"); process.stdout.write("ready\\n"); process.stdin.setRawMode(true); process.stdin.on("data", () => process.exit(0));`,
    );
    const b = bridge({ program: [counted] });
    const c = await connect(b.port, auth());
    await c.until(/ready/);
    c.ws.send(keys("q"));
    expect((await c.closed).code).toBe(CLOSE.programEnded);
    expect(await b.done).toBe("the program ended");
    // The port is closed: no new client, no second program.
    await expect(connect(b.port, auth())).rejects.toThrow();
    expect(readFileSync(counter, "utf8")).toBe("x");
  });

  // The program kills itself (a crash without a core dump, which can take seconds on Linux).
  it("when the program crashes: the same, and no shell or other program takes its place", async () => {
    const counter = join(scratch, "starts-crash");
    const crash = program("crash.js", `require("fs").appendFileSync(${JSON.stringify(counter)}, "x"); process.stdout.write("ready\\n"); setTimeout(() => process.kill(process.pid, "SIGKILL"), 50);`);
    const b = bridge({ program: [crash] });
    const c = await connect(b.port, auth());
    expect((await c.closed).code).toBe(CLOSE.programEnded);
    expect(await b.done).toBe("the program ended");
    expect(readFileSync(counter, "utf8")).toBe("x");
    expect(c.text()).not.toMatch(/\$ |sh-|bash/);
  }, 15_000);

  it("when the client disconnects: the program is ended and the bridge is done", async () => {
    const pidFile = join(scratch, "pid-disconnect");
    const stay = program("stay.js", `require("fs").writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); process.stdout.write("ready\\n"); process.on("SIGHUP", () => {}); setInterval(() => {}, 1000);`);
    const b = bridge({ program: [stay] });
    const c = await connect(b.port, auth());
    await c.until(/ready/);
    c.ws.close();
    expect(await b.done).toBe("the client left");
    const pid = Number(readFileSync(pidFile, "utf8"));
    // The program ignored SIGHUP, so it was killed.
    expect(() => process.kill(pid, 0)).toThrow();
  }, 10_000);

  it("at the time limit: the session ends", async () => {
    const b = bridge({ maxSeconds: 1 });
    const c = await connect(b.port, auth());
    expect((await c.closed).code).toBe(CLOSE.timeLimit);
    expect(await b.done).toBe("time limit");
  });

  it("a resize message changes the size of the terminal, inside fixed bounds", async () => {
    const b = bridge();
    const c = await connect(b.port, auth(TOKEN, 100, 30));
    await c.until(/ready 0 100x30/);
    c.ws.send(JSON.stringify({ type: "resize", cols: 120, rows: 40 }));
    await c.until(/size 120x40/);
    c.ws.send(JSON.stringify({ type: "resize", cols: 100000, rows: -5 }));
    await c.until(/size 400x5/);
    c.ws.close();
  });

  it("control keys are bytes for the program, not signals for a shell: Ctrl+C, Ctrl+Z, Ctrl+D, Ctrl+\\\\", async () => {
    const b = bridge();
    const c = await connect(b.port, auth());
    await c.until(/ready/);
    for (const [key, shown] of [["\x03", "\\u0003"], ["\x1a", "\\u001a"], ["\x04", "\\u0004"], ["\x1c", "\\u001c"]] as const) {
      c.ws.send(keys(key));
      await c.until(new RegExp(`got:"${shown.replace("\\", "\\\\")}"`));
    }
    // The program is still the one that answers.
    c.ws.send(keys("z"));
    await c.until(/got:"z"/);
    c.ws.close();
  });

  it("a message larger than the limit closes the socket", async () => {
    const b = bridge();
    const c = await connect(b.port, auth());
    await c.until(/ready/);
    c.ws.send(new Uint8Array(64 * 1024));
    const { code } = await c.closed;
    expect(code).not.toBe(1000);
  });
});
