import crypto from "node:crypto";

export interface CaptchaQuestion {
  id: string;
  question: string;
  options: readonly [string, string, string, string];
  answer: string;
}

/**
 * Verbatim Iloilo cultural & heritage trivia questions restored from
 * `legacy-flask/authentication/authentication.py` (`generate_captcha()`).
 */
export const ILOILO_CAPTCHA_QUESTIONS: readonly CaptchaQuestion[] = [
  {
    id: "iloilo-festival",
    question: "What is the most famous festival of Iloilo City celebrated every January?",
    options: ["Dinagyang Festival", "Ati-Atihan Festival", "MassKara Festival", "Sinulog Festival"],
    answer: "Dinagyang Festival",
  },
  {
    id: "dinagyang-honor",
    question: "The Dinagyang Festival is held in honor of which image of the Child Jesus?",
    options: ["Santo Niño", "Black Nazarene", "Our Lady of Fatima", "Our Lady of Peñafrancia"],
    answer: "Santo Niño",
  },
  {
    id: "famous-noodle-soup",
    question: "What is the most famous noodle soup dish from Iloilo?",
    options: ["La Paz Batchoy", "Bulalo", "Sinigang", "Mami"],
    answer: "La Paz Batchoy",
  },
  {
    id: "batchoy-origin",
    question: "Which district in Iloilo is the origin of Batchoy?",
    options: ["La Paz", "Jaro", "Molo", "Mandurriao"],
    answer: "La Paz",
  },
  {
    id: "famous-pancit",
    question: "What famous pancit dish from Iloilo is known for its rich broth and toppings?",
    options: ["Pancit Molo", "Pancit Canton", "Pancit Habhab", "Pancit Malabon"],
    answer: "Pancit Molo",
  },
  {
    id: "heritage-restaurant",
    question: "What Iloilo restaurant is well-known for traditional Filipino dishes and heritage vibes?",
    options: [
      "Breakthrough Restaurant",
      "Roberto's",
      "Netong's Original La Paz Batchoy",
      "Deco's La Paz Batchoy",
    ],
    answer: "Breakthrough Restaurant",
  },
  {
    id: "coastal-seafood",
    question: "Which restaurant is famous for its seafood and is located near the coastal area of Iloilo?",
    options: [
      "Tatoy's Manokan and Seafood",
      "JD Bakery Café",
      "Spring Palace",
      "Monkey Grounds Coffee",
    ],
    answer: "Tatoy's Manokan and Seafood",
  },
  {
    id: "chicken-inasal-chain",
    question: "What popular fast-food chain known for chicken inasal started in Iloilo City?",
    options: ["Mang Inasal", "Jollibee", "Chowking", "Greenwich"],
    answer: "Mang Inasal",
  },
  {
    id: "toasted-bread-delicacy",
    question: "What famous toasted bread delicacy from Iloilo is a popular pasalubong?",
    options: ["Biscocho", "Ensaymada", "Pianono", "Hopia"],
    answer: "Biscocho",
  },
  {
    id: "heritage-street",
    question:
      "What is the name of the heritage street in Iloilo known for old ancestral houses and historic buildings?",
    options: ["Calle Real", "Escolta Street", "Session Road", "Rizal Street"],
    answer: "Calle Real",
  },
  {
    id: "mansions-churches-district",
    question: "Which district in Iloilo is famous for its heritage mansions and old churches?",
    options: ["Jaro", "Molo", "Arevalo", "Lapuz"],
    answer: "Jaro",
  },
  {
    id: "our-lady-candles-cathedral",
    question:
      "What famous cathedral in Iloilo is also known as the National Shrine of Our Lady of the Candles?",
    options: ["Jaro Cathedral", "Molo Church", "Miagao Church", "St. Anne Parish"],
    answer: "Jaro Cathedral",
  },
  {
    id: "bell-tower-landmark",
    question:
      "What bell tower located across Jaro Cathedral is one of Iloilo's iconic heritage landmarks?",
    options: ["Jaro Belfry", "Molo Belfry", "Miagao Belfry", "Santa Barbara Belfry"],
    answer: "Jaro Belfry",
  },
  {
    id: "spanish-era-mansion",
    question: "What old mansion in Iloilo is known for its preserved Spanish-era architecture?",
    options: ["Nelly Garden Mansion", "Molo Mansion", "Balay na Bato", "Casa Mariquit"],
    answer: "Nelly Garden Mansion",
  },
  {
    id: "iloilo-demonym",
    question: "What do you call someone from Iloilo?",
    options: ["Ilonggo", "Bisaya", "Waray", "Kapampangan"],
    answer: "Ilonggo",
  },
  {
    id: "iloilo-language",
    question: "What language is widely spoken in Iloilo?",
    options: ["Hiligaynon (Ilonggo)", "Cebuano", "Waray", "Kapampangan"],
    answer: "Hiligaynon (Ilonggo)",
  },
  {
    id: "heart-of-region",
    question: 'Iloilo is often called the "Heart of" what region?',
    options: ["Western Visayas", "Luzon", "Southern Mindanao", "Northern Visayas"],
    answer: "Western Visayas",
  },
];

function shuffleOptions(options: readonly string[]): string[] {
  const copy = [...options];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

export function pickRandomCaptchaQuestion(excludeQuestionId?: string): {
  id: string;
  question: string;
  options: string[];
  answer: string;
} {
  const pool =
    excludeQuestionId && ILOILO_CAPTCHA_QUESTIONS.length > 1
      ? ILOILO_CAPTCHA_QUESTIONS.filter((item) => item.id !== excludeQuestionId)
      : ILOILO_CAPTCHA_QUESTIONS;
  const candidates = pool.length > 0 ? pool : ILOILO_CAPTCHA_QUESTIONS;
  const chosen = candidates[crypto.randomInt(0, candidates.length)];
  return {
    id: chosen.id,
    question: chosen.question,
    options: shuffleOptions(chosen.options),
    answer: chosen.answer,
  };
}
