// Why: the Shell of the identity writes its titles in Latin (ADR 0012): the
// frieze shows the book's Latin name, the chapter as a Roman numeral, and the
// genre in spaced capitals. Latin is only for titles; everything a person
// scans or types stays in English with Arabic numerals.
//
// Source of the names: the Nova Vulgata, editio typica altera, as published
// by the Holy See (the titles of its index):
//   https://www.vatican.va/archive/bible/nova_vulgata/documents/nova-vulgata_vetus-testamentum_lt.html
//   https://www.vatican.va/archive/bible/nova_vulgata/documents/nova-vulgata_novum-testamentum_lt.html
// The frieze uses the short form of each title: without "Liber", "Prophetia",
// "Evangelium secundum" and "Epistula". The rules for the short form:
//   - a person's name is in the nominative (Ioannes, Isaias, Esdras);
//   - a numbered book keeps its genitive, because the numeral stands for the
//     book or the letter (I Samuelis, I Regum, I Paralipomenon, I Petri);
//   - the catholic epistles keep the genitive, which tells them from the
//     Gospels (Iacobi, I Ioannis, Iudae);
//   - Iudicum keeps the genitive it is always cited with; Psalmi and
//     Proverbia are the usual nominative titles of those books;
//   - a letter of Paul is named by its addressee (Ad Romanos).
// Capitals are written as in an inscription: V for U.

export const LATIN_BOOK_NAMES: Record<string, string> = {
  // Vetus Testamentum
  GEN: "GENESIS", // Liber Genesis
  EXO: "EXODVS", // Liber Exodus
  LEV: "LEVITICVS", // Liber Leviticus
  NUM: "NVMERI", // Liber Numeri
  DEU: "DEVTERONOMIVM", // Liber Deuteronomii
  JOS: "IOSVE", // Liber Iosue
  JDG: "IVDICVM", // Liber Iudicum
  RUT: "RVTH", // Liber Ruth
  "1SA": "I SAMVELIS", // Liber I Samuelis
  "2SA": "II SAMVELIS", // Liber II Samuelis
  "1KI": "I REGVM", // Liber I Regum
  "2KI": "II REGVM", // Liber II Regum
  "1CH": "I PARALIPOMENON", // Liber I Paralipomenon
  "2CH": "II PARALIPOMENON", // Liber II Paralipomenon
  EZR: "ESDRAS", // Liber Esdrae
  NEH: "NEHEMIAS", // Liber Nehemiae
  EST: "ESTHER", // Liber Esther
  JOB: "IOB", // Liber Iob
  PSA: "PSALMI", // Liber Psalmorum
  PRO: "PROVERBIA", // Liber Proverbiorum
  ECC: "ECCLESIASTES", // Liber Ecclesiastes
  SNG: "CANTICVM CANTICORVM", // Canticum Canticorum
  ISA: "ISAIAS", // Liber Isaiae
  JER: "IEREMIAS", // Liber Ieremiae
  LAM: "LAMENTATIONES", // Lamentationes
  EZK: "EZECHIEL", // Prophetia Ezechielis
  DAN: "DANIEL", // Prophetia Danielis
  HOS: "OSEE", // Prophetia Osee
  JOL: "IOEL", // Prophetia Ioel
  AMO: "AMOS", // Prophetia Amos
  OBA: "ABDIAS", // Prophetia Abdiae
  JON: "IONAS", // Prophetia Ionae
  MIC: "MICHAEAS", // Prophetia Michaeae
  NAM: "NAHVM", // Prophetia Nahum
  HAB: "HABACVC", // Prophetia Habacuc
  ZEP: "SOPHONIAS", // Prophetia Sophoniae
  HAG: "AGGAEVS", // Prophetia Aggaei
  ZEC: "ZACHARIAS", // Prophetia Zachariae
  MAL: "MALACHIAS", // Prophetia Malachiae
  // Novum Testamentum
  MAT: "MATTHAEVS", // Evangelium secundum Matthaeum
  MRK: "MARCVS", // Evangelium secundum Marcum
  LUK: "LVCAS", // Evangelium secundum Lucam
  JHN: "IOANNES", // Evangelium secundum Ioannem
  ACT: "ACTVS APOSTOLORVM", // Actus Apostolorum
  ROM: "AD ROMANOS", // Epistula ad Romanos
  "1CO": "I AD CORINTHIOS", // Epistula I ad Corinthios
  "2CO": "II AD CORINTHIOS", // Epistula II ad Corinthios
  GAL: "AD GALATAS", // Epistula ad Galatas
  EPH: "AD EPHESIOS", // Epistula ad Ephesios
  PHP: "AD PHILIPPENSES", // Epistula ad Philippenses
  COL: "AD COLOSSENSES", // Epistula ad Colossenses
  "1TH": "I AD THESSALONICENSES", // Epistula I ad Thessalonicenses
  "2TH": "II AD THESSALONICENSES", // Epistula II ad Thessalonicenses
  "1TI": "I AD TIMOTHEVM", // Epistula I ad Timotheum
  "2TI": "II AD TIMOTHEVM", // Epistula II ad Timotheum
  TIT: "AD TITVM", // Epistula ad Titum
  PHM: "AD PHILEMONEM", // Epistula ad Philemonem
  HEB: "AD HEBRAEOS", // Epistula ad Hebraeos
  JAS: "IACOBI", // Epistula Iacobi
  "1PE": "I PETRI", // Epistula I Petri
  "2PE": "II PETRI", // Epistula II Petri
  "1JN": "I IOANNIS", // Epistula I Ioannis
  "2JN": "II IOANNIS", // Epistula II Ioannis
  "3JN": "III IOANNIS", // Epistula III Ioannis
  JUD: "IVDAE", // Epistula Iudae
  REV: "APOCALYPSIS", // Apocalypsis Ioannis
};

// latinBookName — the frieze title of a book. A book with no Latin name in
// the table keeps the name it is given (the translation's or the English one).
export function latinBookName(book: string, fallback: string): string {
  return LATIN_BOOK_NAMES[book.toUpperCase()] ?? fallback;
}

export const GENRES = ["LEX", "HISTORIA", "SAPIENTIA", "PROPHETAE", "EVANGELIVM", "ACTVS", "EPISTVLAE"] as const;
export type Genre = (typeof GENRES)[number];

// The books of each genre, in the order of the canon. The Apocalypse is the
// prophetic book of the New Testament, so it is with the prophets.
const GENRE_BOOKS: Record<Genre, readonly string[]> = {
  LEX: ["GEN", "EXO", "LEV", "NUM", "DEU"],
  HISTORIA: ["JOS", "JDG", "RUT", "1SA", "2SA", "1KI", "2KI", "1CH", "2CH", "EZR", "NEH", "EST"],
  SAPIENTIA: ["JOB", "PSA", "PRO", "ECC", "SNG"],
  PROPHETAE: [
    "ISA", "JER", "LAM", "EZK", "DAN", "HOS", "JOL", "AMO", "OBA", "JON", "MIC", "NAM", "HAB", "ZEP", "HAG", "ZEC", "MAL",
    "REV",
  ],
  EVANGELIVM: ["MAT", "MRK", "LUK", "JHN"],
  ACTVS: ["ACT"],
  EPISTVLAE: [
    "ROM", "1CO", "2CO", "GAL", "EPH", "PHP", "COL", "1TH", "2TH", "1TI", "2TI", "TIT", "PHM", "HEB",
    "JAS", "1PE", "2PE", "1JN", "2JN", "3JN", "JUD",
  ],
};

const GENRE_OF = new Map<string, Genre>(
  GENRES.flatMap((genre) => GENRE_BOOKS[genre].map((book) => [book, genre] as const)),
);

// genreOf — the genre of a book, or undefined for a book outside the table.
export function genreOf(book: string): Genre | undefined {
  return GENRE_OF.get(book.toUpperCase());
}

const ROMAN: ReadonlyArray<readonly [number, string]> = [
  [1000, "M"], [900, "CM"], [500, "D"], [400, "CD"],
  [100, "C"], [90, "XC"], [50, "L"], [40, "XL"],
  [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"],
];

// toRoman — a chapter number as a Roman numeral. A number that has none
// (zero, negative, a fraction) is written with Arabic digits.
export function toRoman(n: number): string {
  if (!Number.isInteger(n) || n < 1 || n > 3999) return String(n);
  let rest = n;
  let out = "";
  for (const [value, glyph] of ROMAN) {
    while (rest >= value) {
      out += glyph;
      rest -= value;
    }
  }
  return out;
}

// spacedCapitals — a title as an inscription: one space between the letters.
export function spacedCapitals(title: string): string {
  return [...title].join(" ");
}
