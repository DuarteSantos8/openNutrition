import { scriptRegExp } from './scripts'

// Han is active; kana and Hangul are declared in scripts.ts for the Japanese and Korean packs, but
// keeping them before those packs exist would make keys that no locale can search.
const DROP = scriptRegExp(['han'], 'gu')

/** Lowercase, strip accents and punctuation, collapse whitespace, keep Han: the form stored in search_text. */
export function searchKey(...parts: (string | null | undefined)[]): string {
  return parts
    .filter(Boolean)
    .join(' ')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/ß/g, 'ss')
    // ligatures have no accent to strip either: "œuf" must be "oeuf", not " uf"
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    // đ has no accent to strip under NFD, so it would be dropped as punctuation ("đậu" -> " au")
    .replace(/đ/g, 'd')
    // CJK names carry no separators, so dropping Han left the key empty and gave every Chinese name
    // the same (useless) key. Keep all of Han, including the astral extensions, not only the BMP.
    .replace(DROP, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Letters the search key cannot keep (Cyrillic, Greek, Arabic, kana, Hangul ...). A query with any of
 * them has an empty or meaningless key, which used to list arbitrary foods (#161), so it is looked up
 * in the names as they are written.
 */
export function outsideSearchKey(q: string): boolean {
  return (q.normalize('NFC').match(/\p{L}/gu) ?? []).some((c) => !searchKey(c))
}

/** Name + brand key for duplicate detection: punctuation-free, word-sorted. */
export function dedupeKey(name: string, brand: string | null | undefined): string {
  return searchKey(brand, name).split(' ').filter(Boolean).sort().join(' ')
}
