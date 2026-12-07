// Why: the welcome screen, a pure view of the theme and the terminal size.

import { BANNER_ACCENT_LINES, BANNER_DIM_LINES, BANNER_WIDTH } from "@/cli/banner";
import { GENESIS_1_1_TEXT, JOHN_3_16_TEXT, WELCOME_VERSION } from "@/cli/welcome-content";
import { wordWrap } from "@/tui/reader/reader-text";
import { displayWidth, fitWidth } from "@/tui/reader/reader-layout";
import { blankRow, dimText, text, type H, type ScreenSize } from "@/tui/app/view-kit";
import type { Theme } from "@/tui/theme/theme";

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
const WELCOME_HINTS = [
  "  any key to start  •  ↑↓ verse  •  [ ] page  •  n p chapter  •  / palette  •  q quit",
  "  any key to start  •  / palette  •  q quit",
  "  any key to start  •  q quit",
];

// The open book: two pages of 35 columns between three `│`. A verse is
// wrapped by words to PAGE_TEXT_WIDTH and padded to the page, so the right
// border stays in place (defect A3: slices by index cut "that H / e gave").
const PAGE_TEXT_WIDTH = 32;
const PAGE_PAD_WIDTH = 33;
export const BOOK_WIDTH = displayWidth(REF_ROW);
const BOOK_ROWS = 14; // edges, reference, verses, shadow and ribbon

export function bookVerseRows(left: string, right: string): Array<readonly [string, string]> {
  const l = wordWrap(left, PAGE_TEXT_WIDTH);
  const r = wordWrap(right, PAGE_TEXT_WIDTH);
  return Array.from({ length: Math.max(l.length, r.length) }, (_, i) => [
    fitWidth(l[i] ?? "", PAGE_PAD_WIDTH),
    fitWidth(r[i] ?? "", PAGE_PAD_WIDTH),
  ]);
}

const verseRow = (h: H, t: Theme, left: string, right: string) =>
  text(h).children(
    h.span.style(t.stone).children("│  "),
    left,
    h.span.style(t.stone).children("│  "),
    right,
    h.span.style(t.stone).children("│"),
  );

export function welcomeView(h: H, t: Theme, size: ScreenSize) {
  // The wordmark, its version and the hint take 10 rows; the book is shown
  // only in a terminal that has room for it.
  const showBook = size.columns >= BOOK_WIDTH && size.rows >= 10 + BOOK_ROWS;
  const hint = WELCOME_HINTS.find((line) => displayWidth(line) <= size.columns) ?? "";
  return h.box.style({ flexDirection: "column" }).children(
    ...BANNER_DIM_LINES.map((dimLine, i) =>
      text(h).children(
        h.span.style(t.dim).children(dimLine),
        h.span.style(t.gold).children(BANNER_ACCENT_LINES[i] ?? ""),
      ),
    ),
    dimText(h, t, WELCOME_VERSION.padStart(BANNER_WIDTH)),
    blankRow(h),
    ...(showBook
      ? [
          h.text.style(t.stone).children(TOP_EDGE),
          h.text.style(t.stone).children(REF_ROW),
          h.text.style(t.stone).children(UNDERLINE),
          ...bookVerseRows(GENESIS_1_1_TEXT, JOHN_3_16_TEXT).map(([l, r]) => verseRow(h, t, l, r)),
          h.text.style(t.stone).children(BLANK_INNER),
          h.text.style(t.stone).children(BOTTOM_EDGE),
          h.text.style(t.stone).children(SHADOW),
          ...RIBBON.map((line) => h.text.style(t.stone).children(line)),
          blankRow(h),
        ]
      : []),
    dimText(h, t, hint),
  );
}
