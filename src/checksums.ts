import { createHash } from "node:crypto";

/**
 * Checksum and format validators for the identifiers the corpus generates, so a generated
 * number is valid where a real one would be, and a look-alike fails the same way a typo would.
 * Pure functions, no dependencies.
 */
/*
 * Checksum validators for identifiers around the world. Each takes the raw matched
 * text and returns whether it is structurally valid. Validators strip their own
 * separators so detectors can match formatted values like "529.982.247-25".
 */

const onlyDigits = (s: string) => s.replace(/\D/g, "");
const onlyAlnum = (s: string) => s.replace(/[^0-9A-Za-z]/g, "").toUpperCase();
const digitsOf = (s: string) => [...s].map((c) => c.charCodeAt(0) - 48);

// ---------------------------------------------------------------- generic

/** Luhn (mod 10), used by payment cards and Canadian SINs. */
export function luhnValid(raw: string): boolean {
  const digits = onlyDigits(raw);
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return digits.length > 0 && sum % 10 === 0;
}

// Verhoeff tables (dihedral group D5).
const VD = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
  [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];
const VP = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
  [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
  [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];
const VINV = [0, 4, 3, 2, 1, 5, 6, 7, 8, 9];
const at = (t: number[][], r: number, c: number) => t[r]?.[c] ?? 0;

/** Verhoeff checksum; the last digit is the check digit. Used by Aadhaar. */
export function verhoeffValid(raw: string): boolean {
  const d = onlyDigits(raw);
  let c = 0;
  for (let i = 0; i < d.length; i++)
    c = at(VD, c, at(VP, i % 8, d.charCodeAt(d.length - 1 - i) - 48));
  return d.length > 0 && c === 0;
}

/** Computes a Verhoeff check digit (used to build test data). */
export function verhoeffCheckDigit(digits: string): number {
  let c = 0;
  for (let i = 0; i < digits.length; i++) {
    c = at(VD, c, at(VP, (i + 1) % 8, digits.charCodeAt(digits.length - 1 - i) - 48));
  }
  return VINV[c] ?? 0;
}

/** ISO 13616 mod 97 (IBAN). */
export function mod97Valid(raw: string): boolean {
  const s = onlyAlnum(raw);
  if (s.length < 15 || s.length > 34) return false;
  const rearranged = s.slice(4) + s.slice(0, 4);
  let rem = 0;
  for (const ch of rearranged) {
    const v = /\d/.test(ch) ? ch : String(ch.charCodeAt(0) - 55);
    for (const digit of v) rem = (rem * 10 + Number(digit)) % 97;
  }
  return rem === 1;
}

/** Weighted mod 11 where the weighted sum including the check digit must be 0 mod 11. */
function weightedMod11(digits: number[], weights: number[]): boolean {
  const sum = digits.reduce((a, d, i) => a + d * (weights[i] ?? 0), 0);
  return sum % 11 === 0;
}

/** ISO 7064 MOD 11-2 (Chinese resident ID); check char is 0-9 or X. */
export function iso7064Mod11_2Valid(raw: string): boolean {
  const s = onlyAlnum(raw);
  if (!/^\d+[\dX]$/.test(s)) return false;
  let sum = 0;
  for (const ch of s.slice(0, -1)) sum = ((sum + Number(ch)) * 2) % 11;
  const check = (12 - sum) % 11;
  return s.at(-1) === (check === 10 ? "X" : String(check));
}

/** ISO 7064 MOD 11,10 (German tax ID). */
export function iso7064Mod11_10Valid(raw: string): boolean {
  const d = digitsOf(onlyDigits(raw));
  if (d.length < 2) return false;
  let product = 10;
  for (const digit of d.slice(0, -1)) {
    let sum = (digit + product) % 10;
    if (sum === 0) sum = 10;
    product = (sum * 2) % 11;
  }
  return (11 - product) % 10 === d.at(-1);
}

/** Base58Check (Bitcoin legacy addresses): double SHA-256 checksum. */
export function base58CheckValid(raw: string): boolean {
  const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let n = 0n;
  for (const ch of raw) {
    const v = ALPHABET.indexOf(ch);
    if (v < 0) return false;
    n = n * 58n + BigInt(v);
  }
  const bytes: number[] = [];
  while (n > 0n) {
    bytes.unshift(Number(n % 256n));
    n /= 256n;
  }
  for (const ch of raw) {
    if (ch !== "1") break;
    bytes.unshift(0);
  }
  if (bytes.length < 5) return false;
  const payload = Buffer.from(bytes.slice(0, -4));
  const check = createHash("sha256").update(createHash("sha256").update(payload).digest()).digest();
  return bytes.slice(-4).every((b, i) => b === check[i]);
}

/** Named generic validators that custom entities can reference from a policy. */
export const GENERIC_VALIDATORS = {
  luhn: luhnValid,
  verhoeff: verhoeffValid,
  mod97: mod97Valid,
  iso7064_mod11_2: iso7064Mod11_2Valid,
  iso7064_mod11_10: iso7064Mod11_10Valid,
} as const;
export type GenericValidator = keyof typeof GENERIC_VALIDATORS;

// ---------------------------------------------------------------- India

/** Aadhaar: 12 digits, cannot start with 0 or 1, Verhoeff checksum. */
export function aadhaarValid(raw: string): boolean {
  const d = onlyDigits(raw);
  return /^[2-9]\d{11}$/.test(d) && verhoeffValid(d);
}

/** PAN: AAAAA9999A where the 4th character is the holder type. */
export function panValid(pan: string): boolean {
  return /^[A-Z]{3}[PCHABGJLFT][A-Z]\d{4}[A-Z]$/.test(pan);
}

/** GSTIN: 15 characters with a base-36 checksum. */
export function gstinValid(raw: string): boolean {
  const s = raw.toUpperCase();
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(s)) return false;
  const CH = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const product = CH.indexOf(s.charAt(i)) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return CH.charAt((36 - (sum % 36)) % 36) === s.charAt(14);
}

// ---------------------------------------------------------------- United States

/** SSN structure: area not 000/666/900-999, group not 00, serial not 0000. */
export function ssnValid(raw: string): boolean {
  const d = onlyDigits(raw);
  if (d.length !== 9) return false;
  const area = Number(d.slice(0, 3));
  return (
    area !== 0 && area !== 666 && area < 900 && d.slice(3, 5) !== "00" && d.slice(5) !== "0000"
  );
}

/** ITIN: 9XX-[50-65|70-88|90-92|94-99]-XXXX. */
export function itinValid(raw: string): boolean {
  const d = onlyDigits(raw);
  if (!/^9\d{8}$/.test(d)) return false;
  const g = Number(d.slice(3, 5));
  return (
    (g >= 50 && g <= 65) || (g >= 70 && g <= 88) || (g >= 90 && g <= 92) || (g >= 94 && g <= 99)
  );
}

/** ABA routing number: 3-7-1 weighted checksum. */
export function abaValid(raw: string): boolean {
  const d = digitsOf(onlyDigits(raw));
  if (d.length !== 9) return false;
  const w = [3, 7, 1, 3, 7, 1, 3, 7, 1];
  return d.reduce((a, x, i) => a + x * (w[i] ?? 0), 0) % 10 === 0;
}

// ---------------------------------------------------------------- UK and EU

/** UK National Insurance number. */
export function ninoValid(raw: string): boolean {
  const s = onlyAlnum(raw);
  if (!/^[A-CEGHJ-PR-TW-Z][A-CEGHJ-NPR-TW-Z]\d{6}[A-D]$/.test(s)) return false;
  return !["BG", "GB", "NK", "KN", "TN", "NT", "ZZ"].includes(s.slice(0, 2));
}

/** UK NHS number: 10 digits, mod 11 with weights 10..2. */
export function nhsValid(raw: string): boolean {
  const d = digitsOf(onlyDigits(raw));
  if (d.length !== 10) return false;
  const sum = d.slice(0, 9).reduce((a, x, i) => a + x * (10 - i), 0);
  const check = 11 - (sum % 11);
  if (check === 10) return false;
  return (check === 11 ? 0 : check) === d[9];
}

const DNI_LETTERS = "TRWAGMYFPDXBNJZSQVHLCKE";

/** Spanish DNI (8 digits + letter) and NIE (X/Y/Z + 7 digits + letter). */
export function dniNieValid(raw: string): boolean {
  const s = onlyAlnum(raw);
  const m = /^([XYZ]?)(\d{7,8})([A-Z])$/.exec(s);
  if (!m) return false;
  const [, prefix = "", num = "", letter] = m;
  if (prefix ? num.length !== 7 : num.length !== 8) return false;
  const n = Number(`${prefix ? "XYZ".indexOf(prefix) : ""}${num}`);
  return DNI_LETTERS.charAt(n % 23) === letter;
}

/** Italian codice fiscale: odd/even position tables, mod 26 check letter. */
export function codiceFiscaleValid(raw: string): boolean {
  const s = raw.toUpperCase();
  if (
    !/^[A-Z]{6}[0-9LMNPQRSTUV]{2}[ABCDEHLMPRST][0-9LMNPQRSTUV]{2}[A-Z][0-9LMNPQRSTUV]{3}[A-Z]$/.test(
      s,
    )
  ) {
    return false;
  }
  const ODD = [
    1, 0, 5, 7, 9, 13, 15, 17, 19, 21, 2, 4, 18, 20, 11, 3, 6, 8, 12, 14, 16, 10, 22, 25, 24, 23,
  ];
  let sum = 0;
  for (let i = 0; i < 15; i++) {
    const ch = s.charAt(i);
    const idx = /\d/.test(ch) ? Number(ch) : ch.charCodeAt(0) - 65;
    sum += i % 2 === 0 ? (ODD[idx] ?? 0) : idx;
  }
  return String.fromCharCode(65 + (sum % 26)) === s.charAt(15);
}

/** French NIR (social security number): 13 digits + 2-digit key = 97 - (n mod 97). */
export function nirValid(raw: string): boolean {
  const s = onlyAlnum(raw);
  if (!/^[12]\d{4}(?:\d{2}|2A|2B)\d{6}\d{2}$/.test(s)) return false;
  const body = s.slice(0, 13).replace("2A", "19").replace("2B", "18");
  const key = Number(s.slice(13));
  return 97 - Number(BigInt(body) % 97n) === key;
}

/** German tax ID (Steuer-IdNr): 11 digits, no leading zero, ISO 7064 MOD 11,10. */
export function deTaxIdValid(raw: string): boolean {
  const d = onlyDigits(raw);
  return /^[1-9]\d{10}$/.test(d) && iso7064Mod11_10Valid(d);
}

/** Dutch BSN: 9 digits, "11-proof" with weights 9..2 and -1. */
export function bsnValid(raw: string): boolean {
  const d = digitsOf(onlyDigits(raw));
  return d.length === 9 && weightedMod11(d, [9, 8, 7, 6, 5, 4, 3, 2, -1]) && d.some((x) => x !== 0);
}

// ---------------------------------------------------------------- Asia-Pacific

/** Singapore NRIC / FIN (S, T, F and G series). */
export function nricValid(raw: string): boolean {
  const s = raw.toUpperCase();
  const m = /^([STFG])(\d{7})([A-Z])$/.exec(s);
  if (!m) return false;
  const [, prefix = "S", digits = "", check] = m;
  const w = [2, 7, 6, 5, 4, 3, 2];
  let sum = digitsOf(digits).reduce((a, x, i) => a + x * (w[i] ?? 0), 0);
  if (prefix === "T" || prefix === "G") sum += 4;
  const table = prefix === "S" || prefix === "T" ? "JZIHGFEDCBA" : "XWUTRQPNMLK";
  return table.charAt(sum % 11) === check;
}

/** Australian Tax File Number: 9 digits, weighted mod 11. */
export function tfnValid(raw: string): boolean {
  const d = digitsOf(onlyDigits(raw));
  return d.length === 9 && weightedMod11(d, [1, 4, 3, 7, 5, 8, 6, 9, 10]);
}

/** Japanese My Number (individual number): 12 digits with a mod 11 check digit. */
export function myNumberValid(raw: string): boolean {
  const d = digitsOf(onlyDigits(raw));
  if (d.length !== 12) return false;
  let sum = 0;
  for (let n = 1; n <= 11; n++) {
    const p = d[11 - n] ?? 0;
    const q = n <= 6 ? n + 1 : n - 5;
    sum += p * q;
  }
  const r = sum % 11;
  return (r <= 1 ? 0 : 11 - r) === d[11];
}

/** Chinese resident identity card: 18 chars, valid birth date, ISO 7064 MOD 11-2. */
export function cnResidentIdValid(raw: string): boolean {
  const s = raw.toUpperCase();
  if (!/^\d{17}[\dX]$/.test(s)) return false;
  const y = Number(s.slice(6, 10));
  const mo = Number(s.slice(10, 12));
  const da = Number(s.slice(12, 14));
  if (y < 1900 || mo < 1 || mo > 12 || da < 1 || da > 31) return false;
  return iso7064Mod11_2Valid(s);
}

// ---------------------------------------------------------------- Americas

/** Brazilian CPF: 11 digits, two mod 11 check digits, not all identical. */
export function cpfValid(raw: string): boolean {
  const d = digitsOf(onlyDigits(raw));
  if (d.length !== 11 || d.every((x) => x === d[0])) return false;
  const calc = (len: number) => {
    const sum = d.slice(0, len).reduce((a, x, i) => a + x * (len + 1 - i), 0);
    const r = (sum * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return calc(9) === d[9] && calc(10) === d[10];
}

/** Brazilian CNPJ: 14 digits, two weighted check digits. */
export function cnpjValid(raw: string): boolean {
  const d = digitsOf(onlyDigits(raw));
  if (d.length !== 14 || d.every((x) => x === d[0])) return false;
  const calc = (len: number) => {
    const w =
      len === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const r = d.slice(0, len).reduce((a, x, i) => a + x * (w[i] ?? 0), 0) % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return calc(12) === d[12] && calc(13) === d[13];
}

/** Mexican CURP: 18 chars with a weighted check digit. */
export function curpValid(raw: string): boolean {
  const s = raw.toUpperCase();
  if (!/^[A-Z]{4}\d{6}[HMX][A-Z]{5}[0-9A-Z]\d$/.test(s)) return false;
  const CH = "0123456789ABCDEFGHIJKLMNÑOPQRSTUVWXYZ";
  let sum = 0;
  for (let i = 0; i < 17; i++) sum += CH.indexOf(s.charAt(i)) * (18 - i);
  return (10 - (sum % 10)) % 10 === Number(s.charAt(17));
}

/** Canadian SIN: 9 digits, Luhn, first digit not 0 or 8. */
export function sinValid(raw: string): boolean {
  const d = onlyDigits(raw);
  return /^[1-79]\d{8}$/.test(d) && luhnValid(d);
}
