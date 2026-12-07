import { describe, it, expect } from "bun:test";
import { lineParts, wrapWords } from "@/tui/reader/red-letter";
import { wordWrap } from "@/tui/reader/reader-text";

const JOHN_3_3 = "Jesus replied, “Truly, truly, I tell you, no one can see the kingdom of God unless he is born again. ”";
// The words of Jesus in John 3:3: from the opening quote to the end.
const JOHN_3_3_SPANS = [{ start: 15, end: JOHN_3_3.length }];

describe("wrapWords (word wrap that remembers where each word was)", () => {
  it("breaks the lines exactly where wordWrap does", () => {
    const texts = [
      JOHN_3_3,
      "For God so loved the world that He gave His one and only Son, that everyone who believes in Him shall not perish but have eternal life.",
      "short",
      "  spaces   at   both ends  ",
      "",
    ];
    for (const text of texts) {
      for (const width of [20, 47, 60]) {
        const lines = wrapWords(text, width).map((line) => line.map((w) => w.text).join(" "));
        expect(lines).toEqual(wordWrap(text, width));
      }
    }
  });

  it("each word knows its place in the text", () => {
    for (const line of wrapWords(JOHN_3_3, 30)) {
      for (const word of line) expect(JOHN_3_3.slice(word.start, word.end)).toBe(word.text);
    }
  });

  it("an empty text is one empty line", () => {
    expect(wrapWords("", 40)).toEqual([[]]);
  });
});

describe("lineParts (the parts of a line that are the words of Jesus)", () => {
  const partsOf = (text: string, spans: ReadonlyArray<{ start: number; end: number }> | undefined, width: number) =>
    wrapWords(text, width).map((line) => lineParts(line, spans));

  it("splits a line at the start of His words", () => {
    const [first, second] = partsOf(JOHN_3_3, JOHN_3_3_SPANS, 60);
    expect(first).toEqual([
      { text: "Jesus replied, ", jesus: false },
      { text: "“Truly, truly, I tell you, no one can see the", jesus: true },
    ]);
    expect(second).toEqual([{ text: "kingdom of God unless he is born again. ”", jesus: true }]);
  });

  it("the parts of a line join into the line's text", () => {
    for (const width of [20, 33, 60]) {
      const lines = wordWrap(JOHN_3_3, width);
      partsOf(JOHN_3_3, JOHN_3_3_SPANS, width).forEach((parts, i) => {
        expect(parts.map((p) => p.text).join("")).toBe(lines[i]);
      });
    }
  });

  it("a verse with no spans is one plain part per line", () => {
    expect(partsOf("Now there was a man of the Pharisees", undefined, 60)).toEqual([
      [{ text: "Now there was a man of the Pharisees", jesus: false }],
    ]);
    expect(partsOf("Now there was a man", [], 60)).toEqual([[{ text: "Now there was a man", jesus: false }]]);
  });

  it("a verse that is all His words is one marked part per line", () => {
    const text = "For God so loved the world";
    expect(partsOf(text, [{ start: 0, end: text.length }], 60)).toEqual([[{ text, jesus: true }]]);
  });

  it("His words, a narrator, His words again: three parts", () => {
    const text = "“Follow Me,” He said, “and I will make you fishers of men.”";
    const spans = [
      { start: 0, end: 12 },
      { start: 22, end: text.length },
    ];
    expect(partsOf(text, spans, 80)).toEqual([
      [
        { text: "“Follow Me,”", jesus: true },
        { text: " He said, ", jesus: false },
        { text: "“and I will make you fishers of men.”", jesus: true },
      ],
    ]);
  });

  it("an empty line has no parts", () => {
    expect(lineParts([], JOHN_3_3_SPANS)).toEqual([]);
  });
});
