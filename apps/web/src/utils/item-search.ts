/** Same conservative Unicode, punctuation and whitespace rules used by the API. */
export function normalizeItemSearch(value: string): string {
  return value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ');
}
