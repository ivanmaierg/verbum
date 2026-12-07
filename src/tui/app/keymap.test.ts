// Why: the keys view (CLAVES) must not drift from the real keys. The keymap
// is the single definition: messageForKey handles a key only through it, and
// the view lists its rows. These tests fail when a handled key is missing
// from the view, or when the view lists a key that nothing handles.

import { describe, it, expect } from "bun:test";
import { KEYMAP, KEY_CONTEXTS, contextFor, keysViewRows, type KeyContext } from "@/tui/app/keymap";
import { messageForKey } from "@/tui/app/keys";
import { initialReaderState, readerReducer } from "@/tui/reader/reader-reducer";
import type { ReaderState } from "@/tui/reader/reader-reducer";
import type { Passage } from "@/domain/passage";
import type { Reference } from "@/domain/reference";
import { DEFAULT_TRANSLATION_ID } from "@/domain/translations";

const johnRef: Reference = { book: "JHN" as import("@/domain/book-id").BookId, chapter: 3, verses: { start: 1, end: 1 } };
const passage: Passage = { reference: johnRef, verses: [{ number: 1, text: "one" }, { number: 2, text: "two" }] };
const loaded: Extract<ReaderState, { kind: "loaded" }> = {
  kind: "loaded",
  passage,
  ref: johnRef,
  cursorIndex: 0,
  pageStartIndex: 0,
  versePicker: null,
  translationPicker: null,
  translationId: DEFAULT_TRANSLATION_ID,
  translationName: "Berean Standard Bible",
};
const palette = readerReducer(loaded, { type: "PaletteReopened" });
const typedJohn = readerReducer(initialReaderState, { type: "QueryTyped", query: "john" });

// A state of the app for every context, as messageForKey receives it.
const SITUATIONS: Record<KeyContext, { screen: "welcome" | "reader"; state: ReaderState; keysOpen: boolean }> = {
  keys: { screen: "reader", state: loaded, keysOpen: true },
  welcome: { screen: "welcome", state: typedJohn, keysOpen: false },
  reading: { screen: "reader", state: loaded, keysOpen: false },
  palette: { screen: "reader", state: palette, keysOpen: false },
  "chapter-grid": { screen: "reader", state: readerReducer(typedJohn, { type: "QuerySubmitted" }), keysOpen: false },
  "verse-grid": { screen: "reader", state: { ...loaded, versePicker: { selectedIndex: 0 } }, keysOpen: false },
  translations: {
    screen: "reader",
    state: { ...loaded, translationPicker: { status: "ready", query: "", items: [], visibleItems: [], selectedIndex: 0, favorites: [] } },
    keysOpen: false,
  },
};

// Every key a terminal can send that verbum could handle: the named keys, and
// every printable ASCII character.
const NAMED = ["up", "down", "left", "right", "tab", "return", "enter", "escape", "backspace", "delete", "space", "home", "end", "pageup", "pagedown", "f1", "insert"];
const PRINTABLE = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i));
const sequenceOf = (key: string) => (key.length === 1 ? key : key === "space" ? " " : "\u001b[x");

const press = (context: KeyContext, key: string) => {
  const { screen, state, keysOpen } = SITUATIONS[context];
  return messageForKey(screen, state, key, { sequence: sequenceOf(key) }, keysOpen);
};

describe("the situations cover every context", () => {
  it("each situation is the context it stands for", () => {
    for (const context of KEY_CONTEXTS) {
      const { screen, state, keysOpen } = SITUATIONS[context];
      expect(contextFor(screen, state, keysOpen)).toBe(context);
    }
  });
});

describe("the keymap and the keys the app handles are the same", () => {
  for (const context of KEY_CONTEXTS) {
    it(`${context}: every key that is handled is a row of the keymap`, () => {
      const listed = new Set(KEYMAP[context].flatMap((b) => Object.keys(b.handlers ?? {})));
      const typesText = KEYMAP[context].some((b) => b.printable !== undefined);
      const unlisted = [...NAMED, ...PRINTABLE].filter((key) => {
        if (press(context, key) === undefined) return false;
        if (listed.has(key.toLowerCase())) return false;
        // A context with a "type" row takes every printable character
        // (the space key sends one).
        return !(typesText && sequenceOf(key).length === 1);
      });
      expect(unlisted).toEqual([]);
    });

    it(`${context}: every key of the keymap is handled`, () => {
      const dead = KEYMAP[context].flatMap((b) => Object.keys(b.handlers ?? {})).filter((key) => press(context, key) === undefined);
      expect(dead).toEqual([]);
      for (const b of KEYMAP[context].filter((x) => x.printable !== undefined)) {
        expect(press(context, "x")).toBeDefined();
        expect(b.handlers ?? {}).not.toHaveProperty("x");
      }
    });

    it(`${context}: a row that the text input handles has a text input, and its keys are left to it`, () => {
      for (const b of KEYMAP[context].filter((x) => x.input !== undefined)) {
        expect(["palette", "chapter-grid", "translations"]).toContain(context);
        // The key is not ours: it goes on to the focused input.
        for (const key of b.input!) expect(press(context, key)).toBeUndefined();
      }
    });

    it(`${context}: every row has a label and a description, and something handles it`, () => {
      for (const b of KEYMAP[context]) {
        expect(b.label.length).toBeGreaterThan(0);
        expect(b.description.length).toBeGreaterThan(0);
        const handled = Object.keys(b.handlers ?? {}).length > 0 || b.printable !== undefined || b.input !== undefined;
        expect(handled).toBe(true);
      }
    });
  }
});

describe("the keys view lists the keymap", () => {
  const rows = keysViewRows();
  const bindings = rows.filter((r) => r.kind === "binding");

  it("has one row for every row of the keymap, in the keymap's order", () => {
    const fromKeymap = KEY_CONTEXTS.flatMap((context) => KEYMAP[context].map((b) => `${b.label}|${b.description}`));
    expect(bindings.map((r) => (r.kind === "binding" ? `${r.label}|${r.description}` : ""))).toEqual(fromKeymap);
  });

  it("has a group header for every context, and no other rows but blanks between groups", () => {
    expect(rows.filter((r) => r.kind === "header")).toHaveLength(KEY_CONTEXTS.length);
    expect(rows.filter((r) => r.kind === "blank")).toHaveLength(KEY_CONTEXTS.length - 1);
    expect(rows[0]!.kind).toBe("header");
  });

  it("names the groups in English: where the keys work", () => {
    expect(rows.flatMap((r) => (r.kind === "header" ? [r.title] : []))).toEqual([
      "Reading",
      "Palette",
      "Chapter grid",
      "Verse grid",
      "Translation picker",
      "Welcome",
      "This list",
    ]);
  });

  it("every row fits a 60-column terminal without being cut", () => {
    // The frame at 60 columns has 52 columns inside; a row has a 2-column
    // margin at each side.
    for (const r of bindings) {
      if (r.kind !== "binding") continue;
      expect(r.label.length).toBeLessThanOrEqual(12);
      expect(r.description.length).toBeLessThanOrEqual(52 - 4 - 14);
    }
  });
});

describe("contextFor", () => {
  it("the keys view is over everything; then the translation picker; then the screen", () => {
    expect(contextFor("reader", SITUATIONS.translations.state, true)).toBe("keys");
    expect(contextFor("welcome", typedJohn, true)).toBe("keys");
    expect(contextFor("reader", SITUATIONS.translations.state, false)).toBe("translations");
    expect(contextFor("welcome", typedJohn, false)).toBe("welcome");
  });

  it("a load and the error page take the reading keys", () => {
    const loading: ReaderState = { kind: "loading", ref: johnRef, intent: "view", translationId: DEFAULT_TRANSLATION_ID, translationName: "x" };
    const failed: ReaderState = { kind: "network-error", ref: johnRef, reason: { _tag: "NetworkError", message: "x" }, translationId: DEFAULT_TRANSLATION_ID, translationName: "x" };
    expect(contextFor("reader", loading, false)).toBe("reading");
    expect(contextFor("reader", failed, false)).toBe("reading");
  });
});

describe("opening and closing the keys view with keys", () => {
  it("? opens it from the views with no text input", () => {
    expect(press("reading", "?")).toEqual({ _tag: "OpenedKeys" });
    expect(press("verse-grid", "?")).toEqual({ _tag: "OpenedKeys" });
  });

  it("? is a character to type where there is a text input", () => {
    expect(press("palette", "?")).toBeUndefined();
    expect(press("chapter-grid", "?")).toBeUndefined();
    expect(press("translations", "?")).toBeUndefined();
    expect(press("welcome", "?")).toMatchObject({ _tag: "DispatchedReaderAction" });
  });

  it("in the view: Escape closes it, the arrows scroll, q quits, and no other key does anything", () => {
    expect(press("keys", "escape")).toEqual({ _tag: "ClosedKeys" });
    expect(press("keys", "down")).toEqual({ _tag: "ScrolledKeys", by: 1 });
    expect(press("keys", "up")).toEqual({ _tag: "ScrolledKeys", by: -1 });
    expect(press("keys", "q")).toEqual({ _tag: "RequestedQuit" });
    for (const key of ["n", "t", "r", "/", "tab", "return", "x"]) expect(press("keys", key)).toBeUndefined();
  });

  it("a key with Ctrl or Meta is never ours, in any context", () => {
    for (const context of KEY_CONTEXTS) {
      const { screen, state, keysOpen } = SITUATIONS[context];
      expect(messageForKey(screen, state, "q", { ctrl: true }, keysOpen)).toBeUndefined();
      expect(messageForKey(screen, state, "escape", { meta: true }, keysOpen)).toBeUndefined();
    }
  });
});

// Seen after PR #53: q quit verbum while the reader typed a query. The rows
// of the keys view say where q quits, and the keys do what the rows say.
describe("q where the reader types", () => {
  const qRow = (context: KeyContext) => KEYMAP[context].find((b) => b.handlers?.q !== undefined);
  const emptyWelcome = initialReaderState;
  const typedPalette = readerReducer(palette, { type: "QueryTyped", query: "e" });

  it("the keys view says q quits while nothing is typed, in the palette and on the welcome screen", () => {
    expect(qRow("palette")).toMatchObject({ label: "q", description: "quit, when nothing is typed" });
    expect(qRow("welcome")).toMatchObject({ label: "q", description: "quit, when nothing is typed" });
    expect(qRow("reading")).toMatchObject({ label: "q", description: "quit" });
  });

  it("palette: q quits an empty input; with text it is a letter for the input", () => {
    expect(messageForKey("reader", palette, "q", { sequence: "q" })).toEqual({ _tag: "RequestedQuit" });
    expect(messageForKey("reader", typedPalette, "q", { sequence: "q" })).toBeUndefined();
  });

  it("welcome: q quits an empty prompt; with text it is typed", () => {
    expect(messageForKey("welcome", emptyWelcome, "q", { sequence: "q" })).toEqual({ _tag: "RequestedQuit" });
    expect(press("welcome", "q")).toEqual(
      expect.objectContaining({ _tag: "DispatchedReaderAction", action: { type: "QueryTyped", query: "johnq" } }),
    );
  });

  it("chapter grid and translation picker: no q row, and q is a letter", () => {
    expect(qRow("chapter-grid")).toBeUndefined();
    expect(qRow("translations")).toBeUndefined();
    expect(press("chapter-grid", "q")).toBeUndefined();
    expect(press("translations", "q")).toBeUndefined();
  });
});
