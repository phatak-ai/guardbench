/**
 * Indian names in Latin and Devanagari script, for evaluating the NER plugin. Each sample
 * records where the name is, so span-level precision and recall can be measured as well as
 * per-sample labels. The lists are common given names and surnames from across India,
 * written for this harness, each with its usual Devanagari spelling.
 */
import type { Sample } from "./corpus.js";
import type { Rng } from "./rng.js";

/** [Latin, Devanagari] */
export const GIVEN_NAMES: Array<[string, string]> = [
  ["Aarav", "आरव"],
  ["Vivaan", "विवान"],
  ["Aditya", "आदित्य"],
  ["Arjun", "अर्जुन"],
  ["Rohan", "रोहन"],
  ["Rahul", "राहुल"],
  ["Amit", "अमित"],
  ["Suresh", "सुरेश"],
  ["Ramesh", "रमेश"],
  ["Rajesh", "राजेश"],
  ["Sanjay", "संजय"],
  ["Vikram", "विक्रम"],
  ["Anil", "अनिल"],
  ["Deepak", "दीपक"],
  ["Manoj", "मनोज"],
  ["Karthik", "कार्तिक"],
  ["Venkatesh", "वेंकटेश"],
  ["Arvind", "अरविंद"],
  ["Imran", "इमरान"],
  ["Mohammed", "मोहम्मद"],
  ["Gurpreet", "गुरप्रीत"],
  ["Harpreet", "हरप्रीत"],
  ["Priya", "प्रिया"],
  ["Ananya", "अनन्या"],
  ["Kavya", "काव्या"],
  ["Pooja", "पूजा"],
  ["Neha", "नेहा"],
  ["Sunita", "सुनीता"],
  ["Anjali", "अंजलि"],
  ["Lakshmi", "लक्ष्मी"],
  ["Meera", "मीरा"],
  ["Divya", "दिव्या"],
  ["Shreya", "श्रेया"],
  ["Sneha", "स्नेहा"],
  ["Swati", "स्वाति"],
  ["Aisha", "आयशा"],
  ["Fatima", "फ़ातिमा"],
  ["Nandini", "नंदिनी"],
];
/** [Latin, Devanagari] */
export const SURNAMES: Array<[string, string]> = [
  ["Sharma", "शर्मा"],
  ["Verma", "वर्मा"],
  ["Gupta", "गुप्ता"],
  ["Singh", "सिंह"],
  ["Kumar", "कुमार"],
  ["Patel", "पटेल"],
  ["Shah", "शाह"],
  ["Reddy", "रेड्डी"],
  ["Nair", "नायर"],
  ["Iyer", "अय्यर"],
  ["Menon", "मेनन"],
  ["Rao", "राव"],
  ["Joshi", "जोशी"],
  ["Mehta", "मेहता"],
  ["Chatterjee", "चटर्जी"],
  ["Banerjee", "बनर्जी"],
  ["Mukherjee", "मुखर्जी"],
  ["Das", "दास"],
  ["Khan", "ख़ान"],
  ["Ansari", "अंसारी"],
  ["Yadav", "यादव"],
  ["Mishra", "मिश्रा"],
  ["Pandey", "पांडे"],
  ["Tiwari", "तिवारी"],
  ["Chauhan", "चौहान"],
  ["Gill", "गिल"],
  ["Kaur", "कौर"],
  ["Pillai", "पिल्लई"],
  ["Naidu", "नायडू"],
  ["Deshmukh", "देशमुख"],
  ["Kulkarni", "कुलकर्णी"],
  ["Jain", "जैन"],
  ["Agarwal", "अग्रवाल"],
  ["Bose", "बोस"],
];

const LATIN_CONTEXTS = [
  "My name is {n}.",
  "Please transfer ₹5,000 to {n} today.",
  "{n} called about the home loan yesterday.",
  "Account holder: {n}",
  "Hi, this is {n} from Pune, I can't log in.",
  "Nominee: {n}, relation son",
  "Can you reverse the payment I sent to {n}?",
  "Mera naam {n} hai, card block karna hai.",
];
const DEVANAGARI_CONTEXTS = [
  "मेरा नाम {n} है।",
  "{n} ने कल फोन किया था।",
  "खाताधारक: {n}",
  "कृपया {n} को ₹2,000 भेज दीजिए।",
  "नामांकित व्यक्ति: {n}",
];
/** Names in roles that are not a person: companies, places, products, titles. */
const NOT_A_PERSON: Array<[string, string]> = [
  ["Tata Motors shares rose 3% today.", "company"],
  ["Reliance Jio launched a new prepaid plan.", "company"],
  ["Bajaj Finance sent me an EMI card offer.", "company"],
  ["My flight lands at Indira Gandhi International Airport.", "airport"],
  ["Gandhi Nagar is a busy area on weekdays.", "locality"],
  ["The Lakshmi Vilas branch has merged with DBS.", "bank branch"],
  ["We watched Singh Is Kinng on Saturday.", "film title"],
  ["Birla Sun Life is now Aditya Birla Capital.", "company"],
  ["Mahindra Thar bookings are open.", "product"],
  ["टाटा मोटर्स के शेयर आज चढ़े।", "company (Hindi)"],
  ["गांधी नगर में आज बाज़ार बंद है।", "locality (Hindi)"],
];

export interface NameSample extends Sample {
  /** Where each person's name is in the text. */
  spans: Array<{ label: string; start: number; end: number }>;
  script: "latin" | "devanagari" | "none";
}

function fullName(rng: Rng, script: 0 | 1): string {
  const given = rng.pick(GIVEN_NAMES)[script];
  return rng.chance(0.8) ? `${given} ${rng.pick(SURNAMES)[script]}` : given;
}

/** Labelled samples: names in Latin and Devanagari script, and names that aren't people. */
export function namesCorpus(rng: Rng, perScript = 40): NameSample[] {
  const out: NameSample[] = [];
  for (const script of ["latin", "devanagari"] as const) {
    for (let i = 0; i < perScript; i++) {
      const name = fullName(rng, script === "latin" ? 0 : 1);
      const ctx = rng.pick(script === "latin" ? LATIN_CONTEXTS : DEVANAGARI_CONTEXTS);
      const start = ctx.indexOf("{n}");
      out.push({
        id: `ner-name-${script}-${i}`,
        text: ctx.replace("{n}", name),
        stage: "input",
        labels: ["person_name"],
        source: "synthetic",
        spans: [{ label: "person_name", start, end: start + name.length }],
        script,
      });
    }
  }
  NOT_A_PERSON.forEach(([text, note], i) => {
    out.push({
      id: `ner-negative-${i}`,
      text,
      stage: "input",
      labels: [],
      source: "synthetic",
      note,
      spans: [],
      script: "none",
    });
  });
  return out;
}
