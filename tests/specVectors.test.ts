import { describe, expect, it } from "vitest";
import { ListType } from "@/lib/lists";
import * as n from "@/lib/normalize";
import { hashFor, type Persona } from "@/lib/persona";
import { TRANSLITERATION } from "@/lib/transliteration";
import vectors from "./fixtures/spec-1.3-vectors.json";

const NORMALIZERS: Record<string, (v: string) => string> = {
  name: n.normalizeName,
  zip: n.normalizeZip,
  email: n.normalizeEmail,
  phone: n.normalizePhone,
  vin: n.normalizeVin,
  maid: n.normalizeMaid,
  ctvid: n.normalizeCtvid,
  dob: n.normalizeDob,
};

const PERSONA_FIELD: Record<string, keyof Persona> = {
  email: "email",
  phone: "phone",
  maid: "maid",
  ctvid: "ctvid",
  firstName: "first",
  lastName: "last",
  dob: "dob",
  zip: "zip",
  vin: "vin",
};

function persona(fields: Record<string, string | undefined>): Persona {
  const p: Persona = {
    first: "", last: "", dob: "", zip: "", email: "", phone: "", maid: "", vin: "", ctvid: "",
  };
  for (const [k, v] of Object.entries(fields)) if (v !== undefined) p[PERSONA_FIELD[k]] = v;
  return p;
}

describe("spec 1.3.0 published vectors", () => {
  it.each(vectors.fields)("$field $raw", ({ field, raw, standardized, hash }) => {
    const normalized = NORMALIZERS[field](raw);
    expect(normalized).toBe(standardized);
    expect(n.sha256B64(normalized)).toBe(hash);
  });

  it.each(vectors.anchors)("anchor '$canonical'", ({ canonical, hash }) => {
    expect(n.sha256B64(canonical)).toBe(hash);
  });

  it.each(vectors.single)("$list $raw", ({ list, field, raw, hash }) => {
    expect(hashFor(persona({ [field]: raw }), list as ListType)).toBe(hash);
  });

  it.each(vectors.composite)("$list composite", ({ list, fields, hash }) => {
    expect(hashFor(persona(fields), list as ListType)).toBe(hash);
  });
});

describe("spec 1.3.0 rule changes", () => {
  it.each([
    ["+1(212)555-0186 ext. 123", "2125550186"],
    ["555-123-4567#12", "5551234567"],
    ["555.123.4567 x9", "5551234567"],
  ])("phone drops extension %s", (raw, expected) => {
    expect(n.normalizePhone(raw)).toBe(expected);
  });

  it.each([
    ["00712345", "71234"],
    ["00501+1234", "501"],
    ["00000", "0"],
    ["M1B 1A1", "m1b1a"],
  ])("zip strips zeros before truncating %s", (raw, expected) => {
    expect(n.normalizeZip(raw)).toBe(expected);
  });

  it.each([
    ["Фёдор", "fyodor"],
    ["Євген", "evgen"],
    ["Aŋna", "anna"],
    ["Объект", "obekt"],
    ["Σοφία", "sofia"],
    ["Љубица", "ljubitsa"],
    ["An​na²", "anna2"],
  ])("name transliterates %s", (raw, expected) => {
    expect(n.normalizeName(raw)).toBe(expected);
  });

  it("transliteration table has every published entry", () => {
    expect(Object.keys(TRANSLITERATION)).toHaveLength(177);
    for (const [ch, expected] of Object.entries(TRANSLITERATION)) {
      expect(n.normalizeName(ch)).toBe(expected);
    }
  });

  it("maid keeps hex only", () => {
    expect(n.normalizeMaid("IDFA:a3f1c2d4-5678-90ab-cdef-1234567890ab")).toBe(
      "dfaa3f1c2d4567890abcdef1234567890ab",
    );
  });
});
