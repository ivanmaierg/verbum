import { describe, it, expect } from "bun:test";
import { GENRES, LATIN_BOOK_NAMES, genreOf, latinBookName, spacedCapitals, toRoman } from "@/tui/chrome/latin";
import { BOOK_CHAPTERS } from "@/domain/book-chapters";

describe("toRoman", () => {
  it("writes the chapter numbers verbum can show (1 to 150)", () => {
    expect(toRoman(1)).toBe("I");
    expect(toRoman(3)).toBe("III");
    expect(toRoman(4)).toBe("IV");
    expect(toRoman(9)).toBe("IX");
    expect(toRoman(14)).toBe("XIV");
    expect(toRoman(40)).toBe("XL");
    expect(toRoman(49)).toBe("XLIX");
    expect(toRoman(90)).toBe("XC");
    expect(toRoman(119)).toBe("CXIX");
    expect(toRoman(150)).toBe("CL");
  });

  it("every numeral from 1 to 150 is different and uses only I V X L C", () => {
    const all = Array.from({ length: 150 }, (_, i) => toRoman(i + 1));
    expect(new Set(all).size).toBe(150);
    expect(all.every((n) => /^[IVXLC]+$/.test(n))).toBe(true);
  });

  it("a number that is not a positive integer is written with Arabic digits", () => {
    expect(toRoman(0)).toBe("0");
    expect(toRoman(-3)).toBe("-3");
    expect(toRoman(2.5)).toBe("2.5");
  });
});

describe("Latin book names (Nova Vulgata titles, V for U in capitals)", () => {
  it("has a name for each of the 66 books verbum opens", () => {
    expect(Object.keys(LATIN_BOOK_NAMES).sort()).toEqual(Object.keys(BOOK_CHAPTERS).sort());
  });

  it("writes the names the design names", () => {
    expect(latinBookName("JHN", "John")).toBe("IOANNES");
    expect(latinBookName("GEN", "Genesis")).toBe("GENESIS");
    expect(latinBookName("PSA", "Psalms")).toBe("PSALMI");
    expect(latinBookName("ROM", "Romans")).toBe("AD ROMANOS");
    expect(latinBookName("REV", "Revelation")).toBe("APOCALYPSIS");
  });

  it("uses V for U and only capitals and spaces", () => {
    for (const name of Object.values(LATIN_BOOK_NAMES)) {
      expect(name).toMatch(/^[A-Z ]+$/);
      expect(name).not.toContain("U");
      expect(name).not.toContain("J");
    }
  });

  it("a book with no Latin name shows the name it is given", () => {
    expect(latinBookName("TOB", "Tobit")).toBe("Tobit");
  });
});

describe("genres", () => {
  it("every book has one of the seven genres", () => {
    for (const book of Object.keys(BOOK_CHAPTERS)) {
      expect(GENRES).toContain(genreOf(book)!);
    }
  });

  it("follows the order of the canon", () => {
    expect(genreOf("GEN")).toBe("LEX");
    expect(genreOf("DEU")).toBe("LEX");
    expect(genreOf("JOS")).toBe("HISTORIA");
    expect(genreOf("EST")).toBe("HISTORIA");
    expect(genreOf("JOB")).toBe("SAPIENTIA");
    expect(genreOf("PSA")).toBe("SAPIENTIA");
    expect(genreOf("SNG")).toBe("SAPIENTIA");
    expect(genreOf("ISA")).toBe("PROPHETAE");
    expect(genreOf("LAM")).toBe("PROPHETAE");
    expect(genreOf("MAL")).toBe("PROPHETAE");
    expect(genreOf("MAT")).toBe("EVANGELIVM");
    expect(genreOf("JHN")).toBe("EVANGELIVM");
    expect(genreOf("ACT")).toBe("ACTVS");
    expect(genreOf("ROM")).toBe("EPISTVLAE");
    expect(genreOf("JUD")).toBe("EPISTVLAE");
    expect(genreOf("REV")).toBe("PROPHETAE");
  });

  it("a book outside the table has no genre", () => {
    expect(genreOf("TOB")).toBeUndefined();
  });
});

describe("spacedCapitals", () => {
  it("puts one space between the letters", () => {
    expect(spacedCapitals("EVANGELIVM")).toBe("E V A N G E L I V M");
    expect(spacedCapitals("LEX")).toBe("L E X");
  });
});
