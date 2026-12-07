import { describe, it, expect } from "bun:test";
import { BOOK_ALIASES, parseReference } from "@/domain/reference";

describe("parseReference", () => {
  it("parses 'john 3:16' to JHN reference", () => {
    const result = parseReference("john 3:16");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.book as string).toBe("JHN");
    expect(result.value.chapter).toBe(3);
    expect(result.value.verses).toEqual({ start: 16, end: 16 });
  });

  it("parses 'JOHN 3:16' case-insensitively — SCN-6", () => {
    const result = parseReference("JOHN 3:16");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.book as string).toBe("JHN");
    expect(result.value.chapter).toBe(3);
    expect(result.value.verses).toEqual({ start: 16, end: 16 });
  });

  it("parses alias 'Jn 3:16' to JHN", () => {
    const result = parseReference("Jn 3:16");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.book as string).toBe("JHN");
  });

  it("returns unknown_book for 'xyzzy 99:99' — SCN-3", () => {
    const result = parseReference("xyzzy 99:99");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error._tag).toBe("UnknownBook");
    if (result.error._tag === "UnknownBook") {
      expect(result.error.input).toBe("xyzzy");
    }
  });

  it("returns malformed_chapter_verse for 'john abc'", () => {
    const result = parseReference("john abc");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error._tag).toBe("MalformedChapterVerse");
  });

  it("returns empty_input for an empty string", () => {
    const result = parseReference("");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error._tag).toBe("EmptyInput");
  });

  it("returns empty_input for whitespace-only string", () => {
    const result = parseReference("   ");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error._tag).toBe("EmptyInput");
  });

  it("returns malformed_chapter_verse for non-integer chapter token without colon", () => {
    const result = parseReference("john 3abc");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error._tag).toBe("MalformedChapterVerse");
  });

  it("returns malformed_chapter_verse for zero chapter", () => {
    const result = parseReference("john 0:16");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error._tag).toBe("MalformedChapterVerse");
  });

  it("parses 'john 3' to whole-chapter ref", () => {
    const result = parseReference("john 3");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.book as string).toBe("JHN");
    expect(result.value.chapter).toBe(3);
    expect(result.value.verses).toEqual({ start: 1, end: Number.MAX_SAFE_INTEGER });
  });

  it("parses 'john 3 ' (trailing space) to whole-chapter ref", () => {
    const result = parseReference("john 3 ");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.chapter).toBe(3);
    expect(result.value.verses).toEqual({ start: 1, end: Number.MAX_SAFE_INTEGER });
  });

  it("parses 'JOHN 3' case-insensitively to whole-chapter ref", () => {
    const result = parseReference("JOHN 3");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.book as string).toBe("JHN");
    expect(result.value.chapter).toBe(3);
  });

  it("rejects 'jhn 3x' with malformed_chapter_verse", () => {
    const result = parseReference("jhn 3x");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error._tag).toBe("MalformedChapterVerse");
  });

  it("rejects 'john 0' — chapter must be ≥1", () => {
    const result = parseReference("john 0");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error._tag).toBe("MalformedChapterVerse");
  });
});

// Found 2026-12-06: "1 John 3", the way the book's name is written, failed
// with unknown book "1". Only "1john 3" and "1jn 3" parsed.
describe("parseReference: a numbered book written with a space", () => {
  const bookOf = (input: string) => {
    const result = parseReference(input);
    return result.ok ? `${result.value.book} ${result.value.chapter}:${result.value.verses.start}` : result.error._tag;
  };

  it("parses '1 John 3' to the whole chapter of 1 John", () => {
    const result = parseReference("1 John 3");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.book as string).toBe("1JN");
    expect(result.value.chapter).toBe(3);
    expect(result.value.verses).toEqual({ start: 1, end: Number.MAX_SAFE_INTEGER });
  });

  it("parses a verse, any case, and more than one space", () => {
    expect(bookOf("1 john 3:16")).toBe("1JN 3:16");
    expect(bookOf("2 PETER 1:5")).toBe("2PE 1:5");
    expect(bookOf("3  john 1:4")).toBe("3JN 1:4");
    expect(bookOf("  1 cor 13:4  ")).toBe("1CO 13:4");
  });

  it("gives the same reference as the form without the space", () => {
    for (const [alias] of Object.entries(BOOK_ALIASES).filter(([a]) => /^[123][a-z]/.test(a))) {
      const spaced = `${alias[0]} ${alias.slice(1)} 2:3`;
      expect(parseReference(spaced)).toEqual(parseReference(`${alias} 2:3`));
      expect(parseReference(spaced).ok).toBe(true);
    }
  });

  it("a numeral that is not followed by a book and a chapter is still an error", () => {
    expect(bookOf("1 3")).toBe("UnknownBook");
    expect(bookOf("4 john 3")).toBe("UnknownBook");
    expect(bookOf("1 john")).toBe("MalformedChapterVerse");
    expect(bookOf("1 xyzzy 3")).toBe("UnknownBook");
  });

  it("names the book as it was typed in the error, not a joined form", () => {
    const result = parseReference("1 xyzzy 3");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toEqual({ _tag: "UnknownBook", input: "1 xyzzy" });
  });
});

// Every form that parsed before the numbered-book change parses to the same
// reference: each alias with a chapter, and with a chapter and a verse.
describe("parseReference: every alias still parses to its book", () => {
  it("<alias> <chapter> and <alias> <chapter>:<verse>, for all aliases", () => {
    const wrong: string[] = [];
    for (const [alias, canonical] of Object.entries(BOOK_ALIASES)) {
      const chapter = parseReference(`${alias} 1`);
      const verse = parseReference(`${alias.toUpperCase()} 1:2`);
      if (!chapter.ok || (chapter.value.book as string) !== canonical || chapter.value.chapter !== 1) wrong.push(`${alias} 1`);
      if (!verse.ok || (verse.value.book as string) !== canonical || verse.value.verses.start !== 2) wrong.push(`${alias} 1:2`);
    }
    expect(wrong).toEqual([]);
    expect(Object.keys(BOOK_ALIASES).length).toBeGreaterThan(100);
  });

  it("the errors of the single-book forms are unchanged", () => {
    expect(parseReference("")).toEqual({ ok: false, error: { _tag: "EmptyInput" } });
    expect(parseReference("john")).toEqual({ ok: false, error: { _tag: "MalformedChapterVerse", input: "john" } });
    expect(parseReference("xyzzy 3")).toEqual({ ok: false, error: { _tag: "UnknownBook", input: "xyzzy" } });
  });
});

