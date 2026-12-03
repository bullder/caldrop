/**
 * Canonicalization and hashing per the DROP Data Broker API spec 1.3.0
 * ("Hashing and standardization").
 *
 * All identifiers hash with SHA-256 (UTF-8 input) and Base64 output.
 * Concatenated list types (NDZ, NVIN) hash each normalized field
 * independently, concatenate the Base64 digests with no separator, then
 * hash that concatenated UTF-8 string again.
 */

import { createHash } from "node:crypto";
import { TRANSLITERATION } from "./transliteration";

/** Bumped whenever a normalizer changes what a value hashes to. */
export const RECIPE_VERSION = 2;

const WHITESPACE = /[ \t\n\r\f\v]+/g;
const NON_ALNUM = /[^A-Za-z0-9]/g;
const NON_DIGIT = /[^0-9]/g;
const NON_HEX = /[^0-9A-Fa-f]/g;
// A trailing extension ("ext. 123", "x12", "#4") after the last number digit.
const PHONE_EXTENSION = /([0-9])[ ,;]*(?:ext(?:ension)?|x|#)[ .:=]*[0-9]+[ \t\n\r\f\v]*$/i;
const ZIP_PLUS4 = /^[ \t\n\r\f\v]*([0-9]{5})[-+][0-9]{4}[ \t\n\r\f\v]*$/;
const LEADING_ZEROS = /^0+(?=.)/;
const COMBINING = /\p{M}/u;
const LETTER_OR_DIGIT = /[\p{L}\p{Nd}]/u;

export function sha256B64(canonical: string): string {
  return createHash("sha256").update(canonical, "utf8").digest("base64");
}

export function normalizeEmail(value?: string | null): string {
  return (value ?? "").replace(WHITESPACE, "").toLowerCase();
}

export function normalizeDob(value?: string | null): string {
  return (value ?? "").replace(NON_DIGIT, "");
}

/** Drop a trailing extension, keep digits only, retain the last 10. */
export function normalizePhone(value?: string | null): string {
  const withoutExtension = (value ?? "").replace(PHONE_EXTENSION, "$1");
  const digits = withoutExtension.replace(NON_DIGIT, "");
  return digits.length > 10 ? digits.slice(-10) : digits;
}

/** Drop a ZIP+4 suffix, keep alphanumerics, lowercase, strip leading zeros
 *  (all zeros becomes "0"), then take the first 5. */
export function normalizeZip(value?: string | null): string {
  let raw = value ?? "";
  const plus4 = ZIP_PLUS4.exec(raw);
  if (plus4) raw = plus4[1];
  const cleaned = raw.replace(NON_ALNUM, "").toLowerCase();
  return cleaned.replace(LEADING_ZEROS, "").slice(0, 5);
}

/** Replace accented Latin with its ASCII base; leave other scripts as-is. */
function deaccentLatin(value: string): string {
  let out = "";
  for (const ch of value) {
    const decomposed = ch.normalize("NFKD");
    const base = decomposed[0];
    if (/^[A-Za-z]$/.test(base)) {
      out += [...decomposed].filter((c) => !COMBINING.test(c)).join("");
    } else {
      out += ch;
    }
  }
  return out;
}

/** NFKC, lowercase, DROP transliteration table, de-accent Latin, keep only
 *  letters and decimal digits (CJK / Arabic / Hebrew stay unchanged). */
export function normalizeName(value?: string | null): string {
  const lowered = (value ?? "").normalize("NFKC").toLowerCase();
  let transliterated = "";
  for (const ch of lowered) transliterated += TRANSLITERATION[ch] ?? ch;
  return [...deaccentLatin(transliterated)].filter((c) => LETTER_OR_DIGIT.test(c)).join("");
}

/** Keep hexadecimal characters only, then lowercase. */
export function normalizeMaid(value?: string | null): string {
  return (value ?? "").replace(NON_HEX, "").toLowerCase();
}

export function normalizeVin(value?: string | null): string {
  return (value ?? "").replace(NON_ALNUM, "").toLowerCase();
}

export function normalizeCtvid(value?: string | null): string {
  return (value ?? "").replace(NON_ALNUM, "").toLowerCase();
}

/** Hash each field to Base64, concat digests, hash the result again. */
function concatHash(fields: string[]): string {
  const concatenated = fields.map(sha256B64).join("");
  return sha256B64(concatenated);
}

export function hashEmail(email: string): string {
  return sha256B64(normalizeEmail(email));
}

export function hashPhone(phone: string): string {
  return sha256B64(normalizePhone(phone));
}

export function hashMaid(maid: string): string {
  return sha256B64(normalizeMaid(maid));
}

export function hashCtvid(ctvid: string): string {
  return sha256B64(normalizeCtvid(ctvid));
}

export function hashNdz(first: string, last: string, dob: string, zipCode: string): string {
  return concatHash([
    normalizeName(first),
    normalizeName(last),
    normalizeDob(dob),
    normalizeZip(zipCode),
  ]);
}

export function hashNvin(first: string, last: string, vin: string): string {
  return concatHash([normalizeName(first), normalizeName(last), normalizeVin(vin)]);
}
