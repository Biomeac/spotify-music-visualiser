// Splitting words into letters for styles that animate each letter on its own.

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const cache = new Map<string, string[]>()

/** The visible characters of a word, keeping emoji, accents and combining marks in one piece. */
export function graphemes(text: string): string[] {
  let g = cache.get(text)
  if (!g) {
    if (cache.size > 5000) cache.clear()
    g = Array.from(segmenter.segment(text), (s) => s.segment)
    cache.set(text, g)
  }
  return g
}

/** Scripts whose letters join up, so they can't be drawn one by one. */
const JOINED = /[\p{Script=Arabic}\p{Script=Syriac}\p{Script=Mongolian}\p{Script=Nko}]/u
export const isJoined = (text: string) => JOINED.test(text)

/** The pieces of a word that may be animated separately: letters, or the whole word in joined scripts. */
export const letters = (text: string): string[] => (isJoined(text) ? [text] : graphemes(text))

/** The part of a word that has been typed when it is `progress` (0..1) of the way through. */
export const typedPart = (text: string, progress: number): string => {
  const g = graphemes(text)
  return g.slice(0, Math.ceil(progress * g.length)).join('')
}
