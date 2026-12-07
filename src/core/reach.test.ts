// What verbum can reach. The demo runs verbum for strangers (docs/demo-security.md):
// from inside the TUI nobody may start a process, open a chosen file path or
// follow a chosen URL. These checks read the source, so a change that adds
// such a way fails here and is decided on purpose.

import { describe, it, expect } from "bun:test";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const root = join(import.meta.dir, "..");

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });

const sources = files(root)
  .map((path) => ({ path: relative(root, path), text: readFileSync(path, "utf8") }))
  // Test helpers are not part of the program.
  .filter((file) => !file.path.startsWith("testing/"));

const using = (pattern: RegExp) => sources.filter((file) => pattern.test(file.text)).map((file) => file.path).sort();

describe("verbum cannot start a process", () => {
  it("no source file uses a process API", () => {
    expect(using(/child_process|Bun\.spawn|Bun\.\$|\bexecSync\b|\bexecFile\b|\bspawnSync\b|\bposix_spawn\b|new Worker\(/)).toEqual([]);
  });
});

describe("verbum opens only its own files", () => {
  it("only the cache, the preferences and the debug log touch the file system", () => {
    expect(using(/node:fs|\bFileSystem\b|KeyValueStore|Bun\.file\(|Bun\.write\(/)).toEqual([
      "api/cached-bible-repository.ts",
      "api/json-preferences-store.ts",
      "runtime/app-layer.ts",
      "tui/run-tui.ts",
    ]);
  });

  it("the TUI takes no file path from the reader: its only file is the debug log named by the environment", () => {
    const tui = sources.filter((file) => file.path.startsWith("tui/"));
    const withFiles = tui.filter((file) => /node:fs|\bFileSystem\b|Bun\.file\(|Bun\.write\(/.test(file.text)).map((file) => file.path);
    expect(withFiles).toEqual(["tui/run-tui.ts"]);
    const runTui = tui.find((file) => file.path === "tui/run-tui.ts")!.text;
    expect(runTui).toContain("VERBUM_DEBUG_LOG");
    expect([...runTui.matchAll(/appendFileSync|writeFileSync|readFileSync|openSync/g)].map((m) => m[0])).toEqual(["appendFileSync", "appendFileSync"]);
  });
});

describe("verbum follows no chosen URL", () => {
  it("only the API client sends a request, to the base URL of the configuration", () => {
    // Comments do not count.
    const code = (text: string) => text.replace(/\/\/.*$/gm, "");
    const network = /HttpClient|\bfetch\(|XMLHttpRequest|WebSocket|node:https?|node:net/;
    expect(sources.filter((file) => network.test(code(file.text))).map((file) => file.path).sort()).toEqual([
      "api/api-client.ts",
      "runtime/app-layer.ts",
    ]);
    const client = sources.find((file) => file.path === "api/api-client.ts")!.text;
    // One place builds a URL: the base URL, then a path of the adapter.
    expect([...client.matchAll(/client\s*\.\s*get\(/g)]).toHaveLength(1);
    expect(client).toContain('redirect: "error"');
  });

  it("nothing opens a browser or a link", () => {
    expect(using(/\bxdg-open\b|\bopen\s+-a\b|from "open"|shell\.openExternal|OSC 8|\\x1b\]8;/)).toEqual([]);
  });
});

describe("what a key of the TUI can do", () => {
  const tui = sources.filter((file) => file.path.startsWith("tui/"));

  it("the TUI has exactly six commands with an effect outside the screen", () => {
    const commands = tui.flatMap((file) => [...file.text.matchAll(/class (\w+) extends Command\.Service/g)].map((m) => m[1]!)).sort();
    expect(commands).toEqual(["FetchChapter", "FetchTranslations", "RememberFavorites", "RememberRedLetter", "RememberSession", "RememberTheme"]);
  });

  it("the TUI cannot run a sync or clear the cache: those are CLI commands only", () => {
    expect(tui.filter((file) => /syncTranslation|clearCache|cacheLocation/.test(file.text)).map((file) => file.path)).toEqual([]);
  });

  it("every key goes through the keymap, and a key handler only makes a message", () => {
    const keymap = tui.find((file) => file.path === "tui/app/keymap.ts")!.text;
    expect(keymap).toContain("type Handler = (state: ReaderState) => AppMessage | undefined;");
    expect(keymap).not.toMatch(/process\.|Bun\.|import\("|require\(|node:/);
  });
});
