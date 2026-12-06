// Why: the welcome and reader screens as pure Effect UI view functions of
// `h` (OpenTUI elements). Same layout and strings as the former React
// components (reader-screen.tsx, welcome-screen.tsx).

import { TextAttributes } from "@opentui/core";
import type { OpenTui } from "@effect/ui-opentui";
import { BANNER_ACCENT_LINES, BANNER_DIM_LINES, BANNER_WIDTH } from "@/cli/banner";
import { GENESIS_1_1_TEXT, JOHN_3_16_TEXT, WELCOME_VERSION } from "@/cli/welcome-content";
import { SPINNER_FRAMES } from "@/cli/loading";
import { ACCENT_HEX } from "@/presentation/colors";
import type { Verse } from "@/domain/passage";
import {
  VERSES_PER_PAGE,
  type ReaderState,
  type TranslationPickerSubState,
} from "@/tui/reader/reader-reducer";
import {
  CONTINUATION_INDENT,
  GRID_COLUMNS,
  PREFIX_LEN,
  bottomTitleFor,
  numberGridRows,
  titleFor,
  wordWrap,
} from "@/tui/reader/reader-text";
import { AppMessage } from "@/tui/app/messages";
import type { DimmedPage } from "@/tui/app/session";

type H = OpenTui.H<AppMessage>;

const DIM = TextAttributes.DIM;
const accent = (on: boolean) => (on ? { fg: ACCENT_HEX } : {});

// ─── Welcome ──────────────────────────────────────────────────────────────────

const TOP_EDGE = " ╱‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾╲╱‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾╲";
const REF_ROW = "│  ✦ Genesis 1:1                    │  ✦ John 3:16                      │";
const UNDERLINE = "│   ‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾ │ ‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾‾   │";
const BLANK_INNER = "│                                   │                                   │";
const BOTTOM_EDGE = " ╲__________________________________╲╱_________________________________╱";
const SHADOW = "  ╲░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░╲╱░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░╱";
const RIBBON = [
  "                                                                  ┃",
  "                                                                /",
  "                                                                ▼",
];
const WELCOME_HINT =
  "  any key to start  •  ↑↓ verse  •  [ ] page  •  n p chapter  •  / palette  •  q quit";

const dimText = (h: H, s: string) => h.text.style({ attributes: DIM }).children(s);

const verseRow = (h: H, left: string, right: string) =>
  h.text.children(
    h.span.style({ attributes: DIM }).children("│  "),
    left.padEnd(33),
    h.span.style({ attributes: DIM }).children(" │  "),
    right.padEnd(33),
    h.span.style({ attributes: DIM }).children(" │"),
  );

export function welcomeView(h: H) {
  const g = GENESIS_1_1_TEXT;
  const j = JOHN_3_16_TEXT;
  return h.box.style({ flexDirection: "column" }).children(
    ...BANNER_DIM_LINES.map((dimLine, i) =>
      h.text.children(
        h.span.style({ attributes: DIM }).children(dimLine),
        h.span.style({ fg: ACCENT_HEX }).children(BANNER_ACCENT_LINES[i] ?? ""),
      ),
    ),
    dimText(h, WELCOME_VERSION.padStart(BANNER_WIDTH)),
    h.text.children(" "),
    dimText(h, TOP_EDGE),
    dimText(h, REF_ROW),
    dimText(h, UNDERLINE),
    verseRow(h, g.slice(0, 33), j.slice(0, 33)),
    verseRow(h, g.slice(33, 66), j.slice(33, 66)),
    verseRow(h, g.slice(66, 99), j.slice(66, 99)),
    verseRow(h, g.slice(99), j.slice(99, 132)),
    verseRow(h, "", j.slice(132)),
    dimText(h, BLANK_INNER),
    dimText(h, BOTTOM_EDGE),
    dimText(h, SHADOW),
    ...RIBBON.map((line) => dimText(h, line)),
    h.text.children(" "),
    dimText(h, WELCOME_HINT),
  );
}

// ─── Reader ───────────────────────────────────────────────────────────────────

const numberGrid = (h: H, items: readonly number[], selectedIndex: number) => {
  const colWidth = String(items[items.length - 1] ?? 0).length + 1;
  return h.box.style({ flexDirection: "column", marginTop: 1, marginLeft: 2 }).children(
    ...numberGridRows(items).map((row, rowIdx) =>
      h.text.children(
        ...row.map((num, colIdx) => {
          const selected = rowIdx * GRID_COLUMNS + colIdx === selectedIndex;
          const label = String(num).padEnd(colWidth);
          return h.span.style(accent(selected)).children(selected ? `▶${label}` : ` ${label}`);
        }),
      ),
    ),
  );
};

const paletteBody = (h: H, state: Extract<ReaderState, { kind: "awaiting" }>) =>
  h.box.style({ flexDirection: "column" }).children(
    dimText(h, "  Type a reference, press Enter"),
    h.text.children(" "),
    h.box.style({ width: 50, marginLeft: 2 }).children(
      h.input
        .value(state.query)
        .focused(true)
        .on("input", ({ value }) =>
          AppMessage.DispatchedReaderAction({ action: { type: "QueryTyped", query: value } }),
        )
        .on("enter", AppMessage.DispatchedReaderAction({ action: { type: "QuerySubmitted" } })),
    ),
    state.parseError !== null && h.text.children(`  ⚠ couldn't parse "${state.query}"`),
    state.phase === "chapter"
      ? numberGrid(h, state.chapters, state.selectedIndex)
      : state.suggestions.length > 0 &&
          h.box.style({ flexDirection: "column", marginTop: 1, marginLeft: 2 }).children(
            ...state.suggestions.map((s, i) => {
              const selected = i === state.selectedIndex;
              return h.text.children(
                h.span.style(accent(selected)).children(selected ? "▶ " : "  "),
                h.span.style(accent(selected)).children(s.displayName),
                "  ",
                h.span.style({ attributes: DIM }).children(s.canonical),
              );
            }),
          ),
  );

// The translation picker overlay (port of PR #16): a filter input and the
// matching translations, at most 50.
const translationPicker = (h: H, picker: TranslationPickerSubState) => {
  if (picker.status === "loading") return dimText(h, "  Loading translations…");
  if (picker.status === "error") return h.text.children("  ⚠ could not load translations — Esc to dismiss");
  return h.box.style({ flexDirection: "column" }).children(
    h.box.style({ width: 50, marginLeft: 2, marginTop: 1 }).children(
      h.input
        .value(picker.query)
        .focused(true)
        .on("input", ({ value }) =>
          AppMessage.DispatchedReaderAction({ action: { type: "TranslationPickerQueryTyped", query: value } }),
        )
        .on("enter", AppMessage.DispatchedReaderAction({ action: { type: "TranslationPickerAccepted" } })),
    ),
    dimText(h, "  Tab ★ favorite"),
    h.box.style({ flexDirection: "column", marginLeft: 2 }).children(
      ...picker.visibleItems.map((t, i) => {
        const selected = i === picker.selectedIndex;
        // Favorites come first (the reducer orders them) and carry a star.
        const favorite = picker.favorites.includes(t.id);
        return h.text.children(
          h.span.style(accent(selected)).children(selected ? "▶ " : "  "),
          h.span.style({ fg: ACCENT_HEX }).children(favorite ? "★ " : "  "),
          h.span.style(accent(selected)).children(t.name),
          "  ",
          h.span.style({ attributes: DIM }).children(t.languageEnglishName),
        );
      }),
    ),
  );
};

const loadedBody = (
  h: H,
  pageVerses: readonly Verse[],
  cursorIndex: number,
  pageStartIndex: number,
  boxWidth: number,
  // dim: the page is the previous chapter, kept on screen while the next one
  // loads (Ivan, 2026-12-06): everything dim, no cursor accent.
  dim = false,
) => {
  const wrapWidth = Math.max(20, boxWidth - 2 - PREFIX_LEN);
  const accent = (on: boolean) => (dim ? { attributes: DIM } : on ? { fg: ACCENT_HEX } : {});
  return h.box.style({ flexDirection: "column", paddingTop: 1, paddingBottom: 1 }).children(
    ...pageVerses.flatMap((v, i) => {
      const focused = pageStartIndex + i === cursorIndex;
      const rows = wordWrap(v.text, wrapWidth).map((line, lineIdx) =>
        h.text.children(
          ...(lineIdx === 0
            ? [
                h.span
                  .style(focused && !dim ? { fg: ACCENT_HEX } : { attributes: DIM })
                  .children(focused ? "▶" : " "),
                h.span.style({ attributes: DIM }).children(` ${String(v.number).padStart(2)} `),
              ]
            : [h.span.children(CONTINUATION_INDENT)]),
          h.span.style(accent(focused)).children(line),
        ),
      );
      // Blank row between verses (not after the last) — the sketch's vertical rhythm.
      return i < pageVerses.length - 1 ? [...rows, h.text.children(" ")] : rows;
    }),
  );
};

const readerBody = (
  h: H,
  state: ReaderState,
  frame: number,
  boxWidth: number,
  dimmed: DimmedPage | null,
) => {
  switch (state.kind) {
    case "awaiting":
      return paletteBody(h, state);
    case "loading":
      if (dimmed !== null) {
        const { passage, cursorIndex, pageStartIndex } = dimmed;
        const pageVerses = passage.verses.slice(pageStartIndex, pageStartIndex + VERSES_PER_PAGE);
        return loadedBody(h, pageVerses, cursorIndex, pageStartIndex, boxWidth, true);
      }
      return dimText(h, `  ${SPINNER_FRAMES[frame % SPINNER_FRAMES.length]} loading…`);
    case "network-error":
      return h.text.children(
        state.reason._tag === "ChapterNotFound"
          ? "  ⚠ last chapter reached"
          : "  ⚠ could not load — network unreachable",
      );
    case "loaded": {
      const { passage, cursorIndex, pageStartIndex, versePicker } = state;
      if (state.translationPicker !== null) return translationPicker(h, state.translationPicker);
      if (versePicker !== null) {
        return numberGrid(
          h,
          Array.from({ length: passage.verses.length }, (_, i) => i + 1),
          versePicker.selectedIndex,
        );
      }
      const pageVerses = passage.verses.slice(pageStartIndex, pageStartIndex + VERSES_PER_PAGE);
      return loadedBody(h, pageVerses, cursorIndex, pageStartIndex, boxWidth);
    }
  }
};

export function readerView(
  h: H,
  state: ReaderState,
  frame: number,
  boxWidth: number,
  dimmed: DimmedPage | null = null,
) {
  return h.box
    .style({ flexDirection: "column", alignItems: "center", flexGrow: 1, paddingTop: 1 })
    .children(
      h.box
        .style({
          border: true,
          borderStyle: "single",
          title: titleFor(state),
          bottomTitle: bottomTitleFor(state),
          width: boxWidth,
        })
        .children(readerBody(h, state, frame, boxWidth, dimmed)),
    );
}
