import { describe, it, expect } from "bun:test";
import { paletteItems, paletteSections, type PaletteItem } from "@/tui/reader/palette-items";
import { suggestBooks } from "@/domain/book-suggestions";

const itemsFor = (query: string, canSwitchTranslation = true) =>
  paletteItems(query, suggestBooks(bookPartOf(query)), canSwitchTranslation);
// The reducer keeps the book suggestions for the book part of the query.
const bookPartOf = (query: string) => query.replace(/\s*\d[\d:,\s-]*$/, "");

const labels = (items: PaletteItem[]) => items.map((i) => `${i.kind}:${i.label}`);

const THEME_COMMANDS = ["command:Theme terminal", "command:Theme Fresco", "command:Theme Incunable", "command:Theme auto"];

describe("paletteItems (References, Books, Commands)", () => {
  it("a book name gives its books, in the order of the suggestions", () => {
    const items = itemsFor("john");
    expect(items.every((i) => i.kind === "book")).toBe(true);
    expect(items[0]).toMatchObject({ kind: "book", label: "John", detail: "21 chapters" });
    expect(labels(items)).toEqual(suggestBooks("john").map((s) => `book:${s.displayName}`));
  });

  it("a book and a chapter give the reference first, then the same chapter of the other matches, then the books", () => {
    const items = itemsFor("john 3");
    expect(items[0]).toMatchObject({ kind: "reference", label: "John 3", detail: "chapter 3 of 21" });
    expect(labels(items)).toContain("reference:1 John 3");
    const kinds = items.map((i) => i.kind);
    expect(kinds.lastIndexOf("reference")).toBeLessThan(kinds.indexOf("book"));
    expect(labels(items)).toContain("book:John");
  });

  it("a verse stays in the reference", () => {
    expect(itemsFor("john 3:16")[0]).toMatchObject({ kind: "reference", label: "John 3:16" });
    // The parser has no verse ranges yet: a range is not offered as a reference.
    expect(itemsFor("john 3:16-18").filter((i) => i.kind === "reference")).toEqual([]);
  });

  it("offers a chapter only in a book that has it", () => {
    // John has 21 chapters, 1 John has 5.
    const items = itemsFor("john 20");
    expect(labels(items)).toContain("reference:John 20");
    expect(labels(items)).not.toContain("reference:1 John 20");
  });

  it("one book has one row, whatever aliases matched", () => {
    const items = itemsFor("jo");
    const books = items.filter((i) => i.kind === "book").map((i) => i.label);
    expect(new Set(books).size).toBe(books.length);
  });

  it("a command shows when the query matches the start of one of its words", () => {
    expect(labels(itemsFor("tr"))).toContain("command:Switch translation");
    expect(labels(itemsFor("swi"))).toContain("command:Switch translation");
    expect(labels(itemsFor("john"))).not.toContain("command:Switch translation");
  });

  it("an empty query lists every command", () => {
    expect(labels(itemsFor(""))).toEqual(["command:Switch translation", "command:Red letter", ...THEME_COMMANDS, "command:Show keybindings", "command:Quit"]);
  });

  it("one Theme command per theme, each saying what the theme is for", () => {
    const commands = itemsFor("theme").filter((i) => i.kind === "command");
    expect(commands.map((c) => [c.label, c.detail, c.kind === "command" && c.id])).toEqual([
      ["Theme terminal", "the terminal's colors", "theme-terminal"],
      ["Theme Fresco", "for a dark terminal", "theme-fresco"],
      ["Theme Incunable", "for a light terminal", "theme-incunable"],
      ["Theme auto", "Fresco or Incunable", "theme-auto"],
    ]);
    expect(labels(itemsFor("fresco"))).toEqual(["command:Theme Fresco"]);
  });

  it("without a chapter behind the palette there is no translation to switch", () => {
    expect(labels(itemsFor("", false))).toEqual(["command:Red letter", ...THEME_COMMANDS, "command:Show keybindings", "command:Quit"]);
    expect(itemsFor("tr", false).filter((i) => i.kind === "command")).toEqual([]);
  });

  it("a query that matches nothing gives nothing", () => {
    expect(itemsFor("zzzz")).toEqual([]);
  });
});

describe("paletteSections (the list as the overlay shows it)", () => {
  it("groups the items under their headers and hides an empty section", () => {
    const sections = paletteSections(itemsFor("john 3"));
    expect(sections.map((s) => s.title)).toEqual(["References", "Books"]);
    expect(sections[0]!.items[0]).toMatchObject({ index: 0, item: { label: "John 3" } });
    // The indexes run through the whole list, so the selection maps to one row.
    const indexes = sections.flatMap((s) => s.items.map((r) => r.index));
    expect(indexes).toEqual(indexes.map((_, i) => i));
  });

  it("an empty query shows only the commands", () => {
    expect(paletteSections(itemsFor("")).map((s) => s.title)).toEqual(["Commands"]);
  });
});
