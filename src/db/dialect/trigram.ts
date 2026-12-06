// Trigram similarity in JavaScript, after PostgreSQL's pg_trgm: for databases without it (MariaDB),
// where the fuzzy part of the search scores a set of candidates here instead of in SQL.
//
// As in pg_trgm, a string is split into words of letters and digits, lower-cased, and each word is
// padded with two spaces in front and one behind before taking every run of three characters.

const WORD = /[\p{L}\p{N}]+/gu

function wordTrigrams(word: string, into: Set<string>) {
  const w = `  ${word} `
  for (let i = 0; i + 3 <= w.length; i++) into.add(w.slice(i, i + 3))
}

export function trigrams(s: string): Set<string> {
  const out = new Set<string>()
  for (const m of s.toLowerCase().matchAll(WORD)) wordTrigrams(m[0], out)
  return out
}

function shared(a: Set<string>, b: Set<string>): number {
  let n = 0
  for (const x of a) if (b.has(x)) n++
  return n
}

/** pg_trgm's similarity(): shared trigrams over all trigrams of both. */
export function similarity(a: string, b: string): number {
  const ta = trigrams(a)
  const tb = trigrams(b)
  if (!ta.size || !tb.size) return 0
  const n = shared(ta, tb)
  return n / (ta.size + tb.size - n)
}

/**
 * pg_trgm's word_similarity(a, b): how well a matches the best stretch of whole words in b.
 * Close to pg_trgm, not identical: the stretches tried are runs of b's words.
 */
export function wordSimilarity(a: string, b: string): number {
  const ta = trigrams(a)
  if (!ta.size) return 0
  const words = [...b.toLowerCase().matchAll(WORD)].map((m) => m[0])
  const span = Math.max(1, [...a.matchAll(WORD)].length) + 1
  let best = 0
  for (let i = 0; i < words.length; i++) {
    const run = new Set<string>()
    for (let j = i; j < Math.min(words.length, i + span); j++) {
      wordTrigrams(words[j], run)
      // the share of a's trigrams this stretch has: a typo costs a few, extra words in b cost nothing
      const score = shared(ta, run) / ta.size
      if (score > best) best = score
      if (best === 1) return 1
    }
  }
  return best
}
