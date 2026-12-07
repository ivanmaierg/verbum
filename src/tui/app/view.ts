// Why: the screens of the app as pure Effect UI view functions of `h`
// (OpenTUI elements). Every view fits the terminal it is given.

import { backdrop, type H, type ScreenSize } from "@/tui/app/view-kit";
import type { readerView } from "@/tui/app/reader-view";
import type { welcomeView } from "@/tui/app/welcome-view";

export type { ScreenSize } from "@/tui/app/view-kit";
export { readerView, pickerColumns } from "@/tui/app/reader-view";
export { welcomeView, bookVerseRows, BOOK_WIDTH } from "@/tui/app/welcome-view";

// screen — the root of every view: the backdrop, then the content.
export const screen = (
  h: H,
  size: ScreenSize,
  content: ReturnType<typeof welcomeView> | ReturnType<typeof readerView>,
) => h.box.style({ flexDirection: "column", flexGrow: 1 }).children(backdrop(h, size), content);
