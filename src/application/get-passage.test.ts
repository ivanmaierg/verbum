import { describe, it, expect } from "bun:test";
import { Effect } from "effect";
import { getPassage } from "@/application/get-passage";
import type { Reference } from "@/domain/reference";
import type { Chapter } from "@/domain/passage";
import { makeBookId } from "@/domain/book-id";
import { DEFAULT_TRANSLATION_ID } from "@/domain/translations";
import { NetworkError } from "@/domain/errors";
import { failingRepositoryLayer, succeedingRepositoryLayer } from "@/testing/stub-layers";

// Helpers to build typed test values without bypassing the factory — R6.
function johnRef(verse: number): Reference {
  const book = makeBookId("JHN");
  if (!book.ok) throw new Error("test setup: JHN must be valid");
  return {
    book: book.value,
    chapter: 3,
    verses: { start: verse, end: verse },
  };
}

function makeChapter(verses: Array<{ number: number; text: string }>): Chapter {
  const book = makeBookId("JHN");
  if (!book.ok) throw new Error("test setup");
  return { translationId: DEFAULT_TRANSLATION_ID, book: book.value, chapter: 3, verses };
}

describe("getPassage", () => {
  it("happy path: returns the matching verse when the stub has it", async () => {
    const chapter = makeChapter([
      { number: 15, text: "Previous verse" },
      { number: 16, text: "For God so loved the world" },
      { number: 17, text: "Next verse" },
    ]);

    const passage = await Effect.runPromise(
      getPassage(johnRef(16)).pipe(Effect.provide(succeedingRepositoryLayer(chapter))),
    );
    expect(passage.verses).toHaveLength(1);
    expect(passage.verses[0]!.number).toBe(16);
    expect(passage.verses[0]!.text).toContain("loved");
  });

  it("empty-slice: fails with VerseNotFound when chapter lacks the requested verse", async () => {
    const chapter = makeChapter([
      { number: 1, text: "Verse one" },
      { number: 2, text: "Verse two" },
    ]);

    const error = await Effect.runPromise(
      getPassage(johnRef(99)).pipe(Effect.provide(succeedingRepositoryLayer(chapter)), Effect.flip),
    );
    expect(error._tag).toBe("VerseNotFound");
  });

  it("propagates RepoError when the repository fails", async () => {
    const error = await Effect.runPromise(
      getPassage(johnRef(16)).pipe(
        Effect.provide(failingRepositoryLayer(NetworkError.make({ message: "timeout" }))),
        Effect.flip,
      ),
    );
    expect(error).toEqual(NetworkError.make({ message: "timeout" }));
  });
});
