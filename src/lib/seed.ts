/**
 * Seed the source personal-info CSV from the sample persona collection.
 *
 * The download endpoint hashes and streams on the fly from `personal.csv`,
 * so seeding only writes that one source file — no prebuilt archive.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { config } from "./config";
import { fileLabel, LIST_TYPES, ListType } from "./lists";
import {
  hashFor,
  type Persona,
  type PersonaCollection,
  readCsv,
  writeCsv,
} from "./persona";
import { uuidv7Seeded } from "./uuidv7";

function persona(
  first: string,
  last: string,
  dob: string,
  zip: string,
  email: string,
  phone: string,
  maid: string,
  vin: string,
  ctvid: string,
): Persona {
  return { first, last, dob, zip, email, phone, maid, vin, ctvid };
}

// Hand-crafted edge-case personas — kept verbatim for spec compliance tests.
const HAND_CRAFTED: Persona[] = [
  persona("Lily-Anne", "Nguyễn", "1988-04-12", "90210", "Lily.Anne@example.com",
    "+1 (415) 555-0182", "AB12CD34-EF56-7890", "1HGCM82633A004352", "ctv_aa-bb_1122"),
  persona("Marcus", "D'Amico", "1975-11-30", "10001", "marcus.damico@example.com",
    "212-555-0147", "ZZ99YY88-XX77-6655", "JH4KA8260MC000000", "CTV-9090-XYZ"),
  persona("Ella Jane", "Okafor", "1992-07-04", "60614", "ella.jane.okafor@example.com",
    "(773) 555 0199", "11aa22bb-33cc-44dd", "5YJSA1E26HF000337", "ext_skipme_0001"),
  persona("Михаил", "Petrov", "1969-01-23", "02134", "  mikhail.petrov@EXAMPLE.com ",
    "16175550123", "DEADBEEF-CAFE-BABE", "WBA3A5C50CF000000", "ctv:aa:bb:cc"),
  persona("Sofia", "Hernández", "2001-09-09", "33101", "sofia.hernandez@example.com",
    "305.555.0166", "00112233-4455-6677", "2C3CDXBG7DH000000", "ctv_777_abc"),
  persona("Wei", "Zhang", "1983-02-17", "94016", "wei.zhang@example.com",
    "+1 650-555-0110", "A1B2C3D4-E5F6-0011", "3FA6P0H73HR000000", "ctv_zh-201"),
  persona("Fatima", "Al-Sayed", "1996-12-05", "75201", "Fatima.AlSayed@example.com",
    "(214) 555-0173", "F00DCAFE-1234-5678", "1G1ZD5ST7JF000000", "CTV:fa:55:90"),
  persona("José", "Martínez", "1971-06-28", "07097", " jose.martinez@EXAMPLE.com ",
    "201-555-0188", "11112222-3333-4444", "5XYZU3LB6DG000000", "ctv_jose_42"),
  persona("Ananya", "Krishnan", "1990-03-14", "98052", "ananya.krishnan@example.com",
    "+1 (425) 555 0150", "ABCDEF01-2345-6789", "JTDKN3DU0E0000000", "ext_block_777"),
  persona("Łukasz", "Kowalski", "1985-08-21", "60601", "lukasz.kowalski@example.com",
    "312.555.0144", "DEAD0000-BEEF-1111", "WAUZZZ8K9CA000000", "ctv-pl-3344"),
  persona("Chloé", "Dubois", "1999-11-02", "02139", "chloe.dubois@example.com",
    "617-555-0121", "0a1b2c3d-4e5f-6789", "1N4AL3AP7JC000000", "ctv_fr_chloe"),
  persona("Mohammed", "Rahman", "1978-04-30", "11201", "mohammed.rahman@example.com",
    "+1 718 555 0137", "99887766-5544-3322", "KMHD84LF5JU000000", "ctv:md:rh:01"),
  persona("Grace", "O'Brien", "1993-07-19", "30301", "grace.obrien@example.com",
    "404.555.0199", "AAAA1111-BBBB-2222", "2T1BURHE8JC000000", "ctv_ga_grace9"),
  persona("Hiroshi", "Tanaka", "1965-10-11", "96813", "hiroshi.tanaka@example.com",
    "+1 (808) 555-0102", "12ab34cd-56ef-7890", "JN1BJ1CP7JW000000", "ctv_hi_tnk"),
  persona("Isabella", "Rossi", "2003-05-23", "89101", "isabella.rossi@example.com",
    "702-555-0164", "CAFE1234-5678-9ABC", "3VWDX7AJ5DM000000", "ctv_it_rossi3"),
];

// Spec 1.3.0 personas: identifiers whose hash changed between the 1.2 and
// 1.3 standardization rules (phone extension, ZIP+4 / leading zeros, the
// transliteration table, non-hex MAID characters). A client still hashing
// with 1.2 rules reports these as "Not found".
export const SPEC_13_PERSONAS: Persona[] = [
  persona("Фёдор", "Иванов", "1980-02-29", "00712345", "fyodor.ivanov@example.com",
    "+1(212)555-0186 ext. 123", "IDFA:a3f1c2d4-5678-90ab-cdef-1234567890ab",
    "1HGCM82633A004352", "SmartTV_9F8E7D6C"),
  persona("Σοφία", "Παπαδοπούλου", "1991-08-15", "00501+1234", "sofia.papadopoulou@example.com",
    "555-123-4567#12", "GAID:0f9e8d7c-6b5a-4321-0fed-cba987654321", "JH4KA8260MC000001", "ctv_gr_sofia"),
  persona("Љубица", "Đorđević", "1977-12-01", "00300-9999", "ljubica.djordjevic@example.com",
    "(310) 555-0123 x45", "a1b2c3d4-zz99-e5f6-0000-111122223333", "WBA3A5C50CF000001", "ctv:rs:lj:01"),
  persona("Aŋna", "Strauß", "1986-05-05", "00000", "anna.strauss@example.com",
    "+49 30 1234 5678 ext. 9", "deadbeef-cafe-babe-0000-123456789abc", "WAUZZZ8K9CA000001", "ctv-de-anna"),
  persona("Євген", "Œuvray", "1999-09-19", "02134-1234", "evgen.oeuvray@example.com",
    "212.555.0199 extension 7", "AB:CD:EF:12:34:56", "5YJSA1E26HF000338", "ctv_ua_evgen"),
  persona("Ætheling", "Þórsson", "2002-03-03", "M1B 1A1", "aetheling.thorsson@example.com",
    "+1 (604) 555-0177", "11aa22bb-33cc-44dd-55ee-66ff77gg88hh", "2C3CDXBG7DH000001", "ctv_is_thor"),
];

// Filler rows replaced by SPEC_13_PERSONAS (never a notebook row, i.e. never
// a multiple of MATCH_EVERY), so every seed of at least 7 rows carries them.
const SPEC_13_ROWS = [1, 2, 3, 4, 5, 6];

// ---------------------------------------------------------------------------
// Bulk generator — deterministic LCG so the CSV is reproducible.
// ---------------------------------------------------------------------------

// Generation style ported from drop_seed_warehouse.ipynb (IdentityGen): small
// name pools with Unicode/apostrophe/suffix variants, four messy DOB formats,
// an example-domain email pattern with a shared/junk pool, raw 10-digit phones,
// and lowercase-UUID MAIDs. The flat one-row-per-persona schema and VIN/NVIN are
// kept (no notebook equivalent), so the upload/download contract is unchanged.
const FIRST_NAMES = ["James", "Mary", "Anne Marie", "José", "Quang", "Sophia", "Liam", "Ava"];
const LAST_NAMES = ["Smith", "Garcia", "Trần", "Smith Jr", "Harris", "O'Brien", "Johnson", "Parker"];

// Shared-email pool (~0.5%) collides across personas to trip the household
// guard; junk pool (~0.2%) is the noise the pipeline must filter.
const SHARED_EMAILS = ["family@shared.com", "info@shared.com", "household@shared.com"];
const JUNK_EMAILS = ["test@test.com", "noreply@example.com"];

// Valid VIN chars — spec excludes I, O, Q.
const VIN_CHARS = "ABCDEFGHJKLMNPRSTUVWXYZ0123456789";

export function makeLcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function padHex(n: number, len: number): string {
  return n.toString(16).padStart(len, "0").toUpperCase();
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

// 32 lowercase hex digits formatted 8-4-4-4-12, mirroring the notebook's
// str(uuid.UUID(int=rng.getrandbits(128))).lower().
function uuidLike(rng: () => number): string {
  let hex = "";
  for (let j = 0; j < 32; j++) hex += Math.floor(rng() * 16).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function generatePersona(i: number, rng: () => number): Persona {
  const pick = <T>(arr: readonly T[]): T => arr[Math.floor(rng() * arr.length)];

  const first = pick(FIRST_NAMES);
  const last = pick(LAST_NAMES);

  // Notebook PII zip: zero-padded 5-digit numeric (1..99950).
  const zip = String(1 + Math.floor(rng() * 99950)).padStart(5, "0");

  // Notebook _dob: 1925..2010 in one of four formats so the digit order varies.
  const year = 1925 + Math.floor(rng() * 86);
  const month = 1 + Math.floor(rng() * 12);
  const day = 1 + Math.floor(rng() * 28);
  const dobFmt = 1 + Math.floor(rng() * 4);
  const dob =
    dobFmt === 1 ? `${year}${pad2(month)}${pad2(day)}`        // YYYYMMDD
    : dobFmt === 2 ? `${pad2(month)}/${pad2(day)}/${year}`     // MM/DD/YYYY
    : dobFmt === 3 ? `${pad2(day)}-${pad2(month)}-${year}`     // DD-MM-YYYY
    : `${year}-${pad2(month)}-${pad2(day)}`;                   // ISO

  // Notebook _email: ~0.5% shared, ~0.2% junk, else user<aa>_<n>@example<d>.com.
  const r = Math.floor(rng() * 1000);
  const email =
    r < 5 ? pick(SHARED_EMAILS)
    : r < 7 ? pick(JUNK_EMAILS)
    : `user${i}_0@example${1 + Math.floor(rng() * 9)}.com`;

  // Notebook PHONE: raw 10-digit string, no formatting.
  const phone = String(2000000000 + Math.floor(rng() * 8000000000));

  // Notebook MAID: lowercase UUID.
  const maid = uuidLike(rng);

  // VIN (no notebook source) — embed i for guaranteed uniqueness.
  let vinPrefix = "";
  for (let j = 0; j < 12; j++) {
    vinPrefix += VIN_CHARS[Math.floor(rng() * VIN_CHARS.length)];
  }
  const vin = vinPrefix + String(i).padStart(5, "0");

  // CTVID (no notebook per-person source) — cycle the messy formats, embed i.
  const ctvFormats = [
    `ctv_${padHex(i, 4).toLowerCase()}_${String(1000 + Math.floor(rng() * 9000))}`,
    `CTV-${String(i).padStart(6, "0")}-${String.fromCharCode(65 + Math.floor(rng() * 26))}${String.fromCharCode(65 + Math.floor(rng() * 26))}`,
    `ctv:${padHex(i, 2).toLowerCase()}:${padHex(Math.floor(rng() * 0x100), 2).toLowerCase()}:${padHex(Math.floor(rng() * 0x100), 2).toLowerCase()}`,
  ];
  const ctvid = ctvFormats[i % ctvFormats.length];

  return persona(first, last, dob, zip, email, phone, maid, vin, ctvid);
}

const TARGET_COUNT = 200;

// The first NOTEBOOK_COUNT personas of the seed stream are what the fidesplus
// demo notebook (fides_uploads/demo_drop/demo_drop_seed.ipynb) loads into the
// warehouse — copied from /preview when they were the whole dataset. Every
// MATCH_EVERY-th seeded row is the next of those, in order, so 10% of the
// download's EMAIL rows hit the warehouse index; every other row is a later
// stream persona whose email the notebook does not hold.
const NOTEBOOK_COUNT = 500;
const MATCH_EVERY = 10;

// Base timestamp for seeded UUIDs: 2025-01-01T00:00:00.000Z
const ID_BASE_MS = 1735689600000;
// Base timestamp for spec 1.3 persona UUIDs: 2026-11-19T00:00:00.000Z
const SPEC_13_ID_BASE_MS = 1795046400000;

interface SeededPersona {
  persona: Persona;
  id: string;
}

/**
 * Endless deterministic persona stream: the hand-crafted edge cases, then
 * generated personas. Each id is tied to its stream position, so a persona
 * keeps the same id wherever it lands in the seeded collection.
 */
function* personaStream(): Generator<SeededPersona, never> {
  const personaRng = makeLcg(42);
  const uuidRng = makeLcg(1337);
  for (let i = 0; ; i++) {
    const persona =
      i < HAND_CRAFTED.length
        ? HAND_CRAFTED[i]
        : generatePersona(i - HAND_CRAFTED.length, personaRng);
    const id = uuidv7Seeded(
      ID_BASE_MS + i,
      Math.floor(uuidRng() * 0x1000),
      Math.floor(uuidRng() * 0x40000000),
      (uuidRng() * 0x100000000) >>> 0,
    );
    yield { persona, id };
  }
}

function buildCollection(count: number = TARGET_COUNT): PersonaCollection {
  const stream = personaStream();
  const notebook = Array.from({ length: NOTEBOOK_COUNT }, () => stream.next().value);
  const notebookEmails = new Set(notebook.map((s) => hashFor(s.persona, ListType.EMAIL)));

  const seeded: SeededPersona[] = [];
  let matched = 0;
  const specUuid = makeLcg(2026_11_19);
  for (let row = 0; row < count; row++) {
    if (row % MATCH_EVERY === 0 && matched < notebook.length) {
      seeded.push(notebook[matched++]);
      continue;
    }
    const specIndex = SPEC_13_ROWS.indexOf(row);
    if (specIndex >= 0) {
      const id = uuidv7Seeded(
        SPEC_13_ID_BASE_MS + specIndex,
        Math.floor(specUuid() * 0x1000),
        Math.floor(specUuid() * 0x40000000),
        (specUuid() * 0x100000000) >>> 0,
      );
      seeded.push({ persona: SPEC_13_PERSONAS[specIndex], id });
      continue;
    }
    // Skip shared/junk-pool emails that also appear in the notebook's rows.
    let next = stream.next().value;
    while (notebookEmails.has(hashFor(next.persona, ListType.EMAIL))) {
      next = stream.next().value;
    }
    seeded.push(next);
  }

  return { personas: seeded.map((s) => s.persona), ids: seeded.map((s) => s.id) };
}

// Build the sample-consumer collection on demand. Deliberately NOT a
// module-level constant: at 300k personas that would run buildCollection()
// (and hold ~150MB) on every serverless cold start of any route that imports
// this file, even though the runtime download/preview paths read from disk.
export function buildPeople(count: number = TARGET_COUNT): PersonaCollection {
  return buildCollection(count);
}

// Status codes the upload endpoints accept (spec StatusCode enum).
export const VALID_STATUS = new Set([2, 3, 4, 5]);

export function fileName(listType: ListType, fileDate: string = config.fileDate): string {
  return `${fileDate}_${config.dataBrokerId}_${fileLabel(listType)}.csv`;
}

export function removedFileName(fileDate: string = config.fileDate): string {
  return `${fileDate}_${config.dataBrokerId}_RemovedIdentifiers.csv`;
}

/** Directory holding the prerendered per-list hashed CSVs. */
export function listsDir(): string {
  return path.join(config.dataDir, "lists");
}

/** Prerendered hashed-CSV path for a list, keyed by stable label (date-free). */
export function listFilePath(listType: ListType): string {
  return path.join(listsDir(), `${fileLabel(listType)}.csv`);
}

function listManifestPath(): string {
  return path.join(listsDir(), "manifest.json");
}

/** Number of seeded personas, read from the prerender manifest (0 if absent). */
export function seededCount(): number {
  try {
    const n = JSON.parse(readFileSync(listManifestPath(), "utf8")).count;
    return typeof n === "number" ? n : 0;
  } catch {
    return 0;
  }
}

/** Read the seeded personal records back into a collection. */
export function loadPersonas(): PersonaCollection {
  return readCsv(config.personalCsv);
}

/**
 * Prerender one hashed CSV per list type to disk so the download route can
 * stream bytes straight from the filesystem — no per-request persona parsing
 * or hashing. Each file is `Id,Hash` with one row per persona (Id = 1-based
 * position). A manifest records the total count for synthetic "missing" rows.
 */
function writeLists(people: PersonaCollection): void {
  mkdirSync(listsDir(), { recursive: true });
  for (const listType of LIST_TYPES) {
    let body = "Id,Hash\n";
    for (let i = 0; i < people.personas.length; i++) {
      body += `${i + 1},${hashFor(people.personas[i], listType)}\n`;
    }
    writeFileSync(listFilePath(listType), body, "utf8");
  }
  writeFileSync(
    listManifestPath(),
    JSON.stringify({ count: people.personas.length }),
    "utf8",
  );
}

/** Write personal.csv and the prerendered hashed lists. Returns the count. */
export function seed(count: number = TARGET_COUNT): number {
  const people = buildCollection(count);
  writeCsv(people, config.personalCsv);
  writeLists(people);
  return people.personas.length;
}
