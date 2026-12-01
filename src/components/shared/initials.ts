function firstCharUpper(word: string): string {
  const first = Array.from(word)[0];
  return first ? first.toLocaleUpperCase("en-US") : "";
}

function splitWords(value?: string | null): string[] {
  if (!value) return [];
  return value.trim().split(/\s+/).filter(Boolean);
}

/**
 * Computes uppercase initials from first/last name (or a single full-name string):
 * - First letter of first word of `firstname` + first letter of last word of `lastname`.
 * - If only one string with multiple words is supplied, uses first and last word.
 * - If only one word exists, returns a single uppercase letter (supports Unicode like Ñ).
 * - Never derives initials from email or fallback placeholder text.
 */
export function getInitials(
  firstname?: string | null,
  lastname?: string | null,
  fullname?: string | null
): string {
  const firstWords = splitWords(firstname);
  const lastWords = splitWords(lastname);

  if (firstWords.length > 0 && lastWords.length > 0) {
    return `${firstCharUpper(firstWords[0])}${firstCharUpper(lastWords[lastWords.length - 1])}`;
  }

  const singleSource = firstWords.length > 0 ? firstWords : lastWords.length > 0 ? lastWords : splitWords(fullname);
  if (singleSource.length === 0) return "";
  if (singleSource.length === 1) return firstCharUpper(singleSource[0]);
  return `${firstCharUpper(singleSource[0])}${firstCharUpper(singleSource[singleSource.length - 1])}`;
}
