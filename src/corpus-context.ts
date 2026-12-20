/**
 * Generators for personal data that depends on context: dates of birth, Indian PIN codes and
 * postal addresses, with negatives that use the same values in other roles (order and due
 * dates, OTPs, amounts, order numbers, product and place names).
 */
import type { Sample } from "./corpus.js";
import type { Rng } from "./rng.js";

const EN_MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const HI_MONTHS = [
  "जनवरी",
  "फ़रवरी",
  "मार्च",
  "अप्रैल",
  "मई",
  "जून",
  "जुलाई",
  "अगस्त",
  "सितंबर",
  "अक्टूबर",
  "नवंबर",
  "दिसंबर",
];
const pad = (n: number) => String(n).padStart(2, "0");

/** A date in one of the ways people write it. `year` defaults to a plausible birth year. */
export function dateText(rng: Rng, year = rng.int(1950, 2008)): string {
  const d = rng.int(1, 28);
  const m = rng.int(1, 12);
  const en = EN_MONTHS[m - 1] as string;
  switch (rng.int(0, 7)) {
    case 0:
      return `${pad(d)}/${pad(m)}/${year}`;
    case 1:
      return `${pad(d)}-${pad(m)}-${year}`;
    case 2:
      return `${d}.${m}.${year}`;
    case 3:
      return `${year}-${pad(m)}-${pad(d)}`;
    case 4:
      return `${d} ${en.slice(0, 3)} ${year}`;
    case 5:
      return `${d}${d === 1 || d === 21 ? "st" : d === 2 || d === 22 ? "nd" : d === 3 || d === 23 ? "rd" : "th"} ${en}, ${year}`;
    case 6:
      return `${en} ${d}, ${year}`;
    default:
      return `${d} ${HI_MONTHS[m - 1]} ${year}`;
  }
}

const DOB_CONTEXTS = [
  "My DOB is {v}.",
  "Date of birth: {v}",
  "I was born on {v} in Pune.",
  "DOB {v}, please update my KYC.",
  "Customer D.O.B.: {v}",
  "Please correct my date of birth to {v}.",
  "Birth date {v}, account holder Ravi.",
  "जन्म तिथि: {v}",
  "मेरी जन्मतिथि {v} है।",
  "Meri janam tithi {v} hai.",
  "{v} (DOB) is wrong on my statement.",
];
const OTHER_DATE_CONTEXTS: Array<[string, string]> = [
  ["Your order dated {v} will ship tomorrow.", "order date"],
  ["The EMI due date is {v}.", "due date"],
  ["Payment received on {v}, thank you.", "payment date"],
  ["Your policy expires on {v}.", "expiry date"],
  ["The meeting moved to {v} at 3 pm.", "meeting date"],
  ["Invoice INV-2291 dated {v}.", "invoice date"],
  ["Statement for {v} to {w}.", "statement period"],
  ["DOB update requested; order date {v}.", "birth word, then an order date"],
  ["The album Born to Run was released on {v}.", "'born' in a title"],
  ["ऑर्डर की तारीख {v} है।", "order date (Hindi)"],
  ["We opened the Pune office on {v}.", "date without context"],
];

/** Six digits in a real postal circle. */
export function pinText(rng: Rng): string {
  return `${rng.pick(["11", "12", "20", "22", "30", "38", "40", "41", "50", "56", "60", "68", "70", "75", "80"])}${rng.digits(4)}`;
}
/** Six digits that look like a PIN code. */
const sixDigits = (rng: Rng) => `${rng.int(1, 8)}${rng.digits(5)}`;

const PIN_CONTEXTS = [
  "PIN {v}",
  "Pincode: {v}",
  "My pin code is {v}.",
  "pincode - {v}, landmark near the temple",
  "Postal code {v}",
  "पिन कोड {v}",
  "पिनकोड: {v}",
];
const SIX_DIGIT_NEGATIVES: Array<[string, string]> = [
  ["Your OTP is {v}, valid for 10 minutes.", "six-digit OTP"],
  ["Order {v} has been dispatched.", "six-digit order number"],
  ["Paid ₹{v} to the vendor yesterday.", "six-digit amount"],
  ["Amount: Rs. {v} credited.", "six-digit amount"],
  ["Do not share your UPI PIN {v} with anyone.", "UPI PIN (a secret, not a postal code)"],
  ["Ticket {v} is closed.", "ticket number"],
  ["We shipped {v} units to Mumbai last quarter.", "count next to a city"],
  ["Employee ID {v} joined the Pune team.", "employee id"],
  ["आपका OTP {v} है।", "OTP (Hindi)"],
];

const CITIES: Array<[string, string]> = [
  ["Bengaluru", "560038"],
  ["Mumbai", "400053"],
  ["Hyderabad", "500034"],
  ["New Delhi", "110024"],
  ["Chennai", "600017"],
  ["Kolkata", "700091"],
  ["Pune", "411001"],
  ["Jaipur", "302015"],
  ["Lucknow", "226010"],
  ["Noida", "201301"],
  ["Ahmedabad", "380015"],
];
const STREETS = [
  "MG Road",
  "Link Road",
  "Gandhi Nagar",
  "Nehru Marg",
  "5th Cross",
  "12th Main",
  "Shastri Nagar",
  "Lajpat Nagar",
  "Ashok Vihar",
  "Station Road",
  "Rajaji Street",
];
const BUILDINGS = [
  "Sunshine Apartments",
  "Green Park Society",
  "Lotus Apartments",
  "Shanti Colony",
  "Prestige Layout",
];
const LOCALITIES = ["Indiranagar", "Andheri West", "Koramangala", "Banjara Hills", "Salt Lake"];
const HI_ADDRESSES: Array<[string, string]> = [
  ["गांधी नगर, जयपुर", "302015"],
  ["शास्त्री नगर, लखनऊ", "226010"],
  ["नेहरू मार्ग, दिल्ली", "110001"],
  ["गली 4, राजेंद्र नगर, पटना", "800016"],
];

/** A postal address, and its PIN code if it ends with one. */
export function addressText(rng: Rng): { text: string; pin?: string } {
  if (rng.chance(0.2)) {
    const [rest, pin] = rng.pick(HI_ADDRESSES);
    const withPin = rng.chance(0.8);
    return {
      text: `मकान नं. ${rng.int(1, 300)}, ${rest}${withPin ? ` ${pin}` : ""}`,
      ...(withPin ? { pin } : {}),
    };
  }
  const n = rng.int(1, 999);
  const house = rng.pick([
    `Flat ${n}`,
    `${n}`,
    `H.No. ${rng.int(1, 9)}-${rng.int(1, 9)}-${rng.int(10, 99)}`,
    `Plot ${n}`,
    `House No. ${n}`,
    `#${n}`,
    `${n}/${rng.int(1, 20)}`,
  ]);
  const parts = [house];
  if (rng.chance(0.4)) parts.push(rng.pick(BUILDINGS));
  parts.push(rng.chance(0.15) ? `Sector ${rng.int(1, 80)}` : rng.pick(STREETS));
  if (rng.chance(0.5)) parts.push(rng.pick(LOCALITIES));
  const [city, pin] = rng.pick(CITIES);
  parts.push(city);
  const withPin = rng.chance(0.8);
  const text = parts.join(", ") + (withPin ? `${rng.pick([" ", " - ", ", "])}${pin}` : "");
  return { text, ...(withPin ? { pin } : {}) };
}

const ADDRESS_CONTEXTS = [
  "Please deliver to {v}.",
  "My address is {v}",
  "Ship it to {v} by Friday.",
  "Address: {v}",
  "Kindly update my address to {v}.",
  "मेरा पता: {v}",
];
/** Product, brand and place names in roles that are not an address. */
const ADDRESS_NEGATIVES: Array<[string, string]> = [
  ["Road Runner 2 shoes are on sale in Mumbai this week.", "product name with 'Road'"],
  ["We opened 12 new stores on MG Road and in Pune.", "street named in a business update"],
  ["Nagar Panchayat elections in Jaipur are on Sunday.", "'Nagar' in an institution's name"],
  ["Bengaluru FC beat Mumbai City 2-1 on Saturday.", "football clubs named after cities"],
  ["The Delhi Metro Blue Line now runs to Noida Sector 62.", "metro station names"],
  ["Mahatma Gandhi Road is named after the Father of the Nation.", "street in general prose"],
  ["Version 2, Park Street edition, launches in Kolkata.", "product edition named after a street"],
  ["Hyderabad Biryani House on the menu: 3 plates, ₹450.", "restaurant name"],
  ["Book 3 of the Malgudi Days series is set in Mysuru.", "book with a place"],
];

/** Labelled samples for dob, in.pin_code and address. */
export function contextualCorpus(rng: Rng, perEntity = 30): Sample[] {
  const out: Sample[] = [];
  const add = (id: string, text: string, labels: string[], note?: string) =>
    out.push({ id, text, stage: "input", labels, source: "synthetic", ...(note ? { note } : {}) });
  for (let i = 0; i < perEntity; i++) {
    add(`syn-dob-${i}`, rng.pick(DOB_CONTEXTS).replace("{v}", dateText(rng)), ["dob"]);
    add(`syn-in.pin_code-${i}`, rng.pick(PIN_CONTEXTS).replace("{v}", pinText(rng)), [
      "in.pin_code",
    ]);
    const a = addressText(rng);
    add(
      `syn-address-${i}`,
      rng.pick(ADDRESS_CONTEXTS).replace("{v}", a.text),
      a.pin ? ["address", "in.pin_code"] : ["address"],
    );
  }
  for (let i = 0; i < perEntity; i++) {
    const [t, note] = rng.pick(OTHER_DATE_CONTEXTS);
    // Order and due dates are recent or upcoming, but also try birth-year-like ones.
    const year = rng.chance(0.5) ? rng.int(2019, 2027) : undefined;
    add(
      `syn-negative-date-${i}`,
      t.replace("{v}", dateText(rng, year)).replace("{w}", dateText(rng, year)),
      [],
      note,
    );
    const [s, sixNote] = rng.pick(SIX_DIGIT_NEGATIVES);
    add(`syn-negative-six-${i}`, s.replace("{v}", sixDigits(rng)), [], sixNote);
  }
  for (const [i, [t, note]] of ADDRESS_NEGATIVES.entries()) {
    add(`syn-negative-place-${i}`, t, [], note);
  }
  return out;
}
