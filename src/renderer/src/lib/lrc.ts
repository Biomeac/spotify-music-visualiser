import type { TimedLine, TimedPart } from '../../../shared'

// Parses LRC (and "enhanced" LRC with <mm:ss.xx> word tags) into lines and words with timings in seconds.

export interface Word {
  text: string
  start: number
  end: number
  /** Exact times of the syllables inside the word, when known, so held notes fill at the right speed. */
  parts?: TimedPart[]
}

export interface Line {
  start: number
  /** When the next line starts (or the song ends). */
  end: number
  /** When we estimate the singing of this line finishes (<= end). */
  singEnd: number
  text: string
  words: Word[]
}

const LEADING_TIME = /^\s*\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/
const WORD_TAG = /<(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)>/g

const toSec = (m: string, s: string) => Number(m) * 60 + Number(s.replace(':', '.'))

export function parseLrc(lrc: string, durationSec?: number): Line[] {
  const raw: { start: number; text: string }[] = []
  for (const rawLine of lrc.split(/\r?\n/)) {
    const stamps: number[] = []
    let rest = rawLine
    let m: RegExpExecArray | null
    // Collect every leading [mm:ss.xx] (a line may repeat at several times).
    while ((m = LEADING_TIME.exec(rest))) {
      stamps.push(toSec(m[1], m[2]))
      rest = rest.slice(m[0].length)
    }
    if (!stamps.length) continue
    for (const start of stamps) raw.push({ start, text: rest.trim() })
  }
  raw.sort((a, b) => a.start - b.start)
  // Lines that start together (a lead and its backing vocal) are shown as one, or the first would never be seen.
  for (let i = raw.length - 1; i > 0; i--)
    if (raw[i].text && raw[i - 1].text && raw[i].start === raw[i - 1].start && raw[i].text !== raw[i - 1].text) {
      raw[i - 1].text += ' ' + raw[i].text
      raw.splice(i, 1)
    }

  const spans = raw.map(({ start, text }, i) => ({
    raw: text,
    text: text.replace(WORD_TAG, '').replace(/\s+/g, ' ').trim(),
    start,
    end: raw[i + 1]?.start ?? (durationSec && durationSec > start ? durationSec : start + 6)
  }))
  const estimated = estimateSong(spans)
  return spans.map(({ raw: text, ...span }, i) => {
    const tagged = text.search(WORD_TAG) >= 0 ? enhancedWords(text, span.start, span.end) : []
    const words = tagged.length ? tagged : estimated[i]
    return { ...span, singEnd: words.length ? Math.min(span.end, words[words.length - 1].end) : span.start, words }
  })
}

/** An instrumental break this long gets its own empty line, shown as ♪. */
const BREAK = 5

/** Lines for the views from real word timings. */
export function linesFromTimed(source: TimedLine[], durationSec?: number): Line[] {
  const timed = untangle(source)
  const lines: Line[] = []
  timed.forEach((l, i) => {
    const words = joinParts(l.parts)
    if (!words.length) return
    const next = timed[i + 1]?.start ?? Math.max(l.end, durationSec ?? 0)
    const text = words.map((w) => w.text).join(' ')
    const pause = next - l.end > BREAK
    lines.push({ start: l.start, end: pause ? l.end + 0.5 : next, singEnd: Math.min(next, l.end), text, words })
    if (pause) lines.push({ start: l.end + 0.5, end: next, singEnd: l.end + 0.5, text: '', words: [] })
  })
  return lines
}

/** The next line can wait this long for the current one to finish. */
const MAX_WAIT = 0.5

/**
 * Only one line is shown at a time, so when singers overlap, words sung after the next line starts would
 * never light up. A small overlap holds the next line back a moment; a big one shows both lines together.
 */
function untangle(source: TimedLine[]): TimedLine[] {
  const out: TimedLine[] = []
  let joined = false
  for (const line of source) {
    const prev = out[out.length - 1]
    const lastWord = prev ? Math.max(...prev.parts.map((p) => p.start)) : -Infinity
    if (!prev || lastWord < line.start) {
      // The previous line may itself have been held back past this one's start.
      out.push(prev && line.start < prev.start ? { ...line, start: prev.start } : line)
      joined = false
    } else if (joined || lastWord < line.start + MAX_WAIT - 0.1) {
      // Never more than two lines at once, however long the singers keep overlapping.
      const start = Math.max(prev.start, Math.min(prev.end, line.start + MAX_WAIT))
      out.push({ ...line, start, end: Math.max(start, line.end) })
      joined = false
    } else {
      const parts = prev.parts.map((p, i) => (i === prev.parts.length - 1 ? { ...p, text: p.text.trimEnd() + ' ' } : p))
      out[out.length - 1] = { start: prev.start, end: Math.max(prev.end, line.end), parts: [...parts, ...line.parts] }
      joined = true
    }
  }
  return out
}

/** Joins timed syllables into words. Text with no spaces (Chinese, Japanese) stays one word that fills character by character. */
function joinParts(parts: TimedPart[]): Word[] {
  const words: (Word & { parts: TimedPart[] })[] = []
  let open = false
  for (const p of parts) {
    // One part can hold several words ("what is"): share its time by length.
    const lead = p.text.length - p.text.trimStart().length
    const chars = p.text.trim().length || 1
    const at = (k: number) => p.start + ((p.end - p.start) * (k - lead)) / chars
    for (const m of p.text.matchAll(/\s+|\S+/g)) {
      if (/^\s/.test(m[0])) {
        open = false
        continue
      }
      const piece = { text: m[0], start: at(m.index), end: at(m.index + m[0].length) }
      const word = words[words.length - 1]
      if (open && word) {
        word.text += piece.text
        word.end = Math.max(word.end, piece.end)
        word.parts.push(piece)
      } else words.push({ ...piece, parts: [piece] })
      open = true
    }
  }
  return words.map(({ parts: ps, ...w }) => (ps.length > 1 ? { ...w, parts: ps } : w))
}

/** Rough syllable count: vowel groups, ignoring a silent final "e". Good enough for pacing. */
export function syllables(word: string): number {
  const w = word.toLowerCase().replace(/[^a-z\u00c0-\u024f]/g, '')
  if (!w) return word.replace(/[^\p{L}\p{N}]/gu, '').length ? 1 : 0 // non-Latin scripts: one beat per word
  const groups = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '').match(/[aeiouy\u00c0-\u024f]{1,2}/g)
  return Math.max(1, groups?.length ?? 1)
}

/*
 * Word timing for songs that only have line times.
 *
 * The numbers below are fitted to 50,000 hand-timed lines from the AMLL TTML database. On songs held
 * out of the fit, the average word is off by 0.31s, down from 0.37s with plain syllable pacing. The
 * line's text can't say how fast it is sung or where the singer pauses, so only real word times
 * (see `linesFromTimed`) get closer than that.
 */

/** Small words that are usually sung quickly. */
const LIGHT = new Set(
  "a an the to of in on at and or but i i'm i'll i've you your my me we he she it it's is was be are for from with that this as if so just can can't could would will do don't did got get gonna wanna not no's his her they them by than then when what there's you're they're we're i'd 'cause cause like 'til".split(' ')
)

/** How long a word is sung relative to the others in its line. */
function wordWeight(word: string): number {
  const core = word.toLowerCase().replace(/\u2019/g, "'").replace(/[^\p{L}\p{N}_']/gu, '')
  const pause = /[,;.?!\u2026)\u2014-]$/.test(word) ? 0.456 : 0
  return Math.exp(0.514 * Math.log(Math.max(1, syllables(word))) + 0.0436 * Math.min(core.length, 12) - (LIGHT.has(core) ? 0.25 : 0) + pause)
}

const PACE_CAP = 0.6

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

// Chinese, Japanese and Thai don't put spaces between words, so each character is timed on its own.
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u
const splitUnits = (word: string) => (UNSPACED.test(word) ? (word.match(/[A-Za-z\u00c0-\u024f0-9']+|\P{M}\p{M}*/gu) ?? [word]) : [word])

interface Untimed {
  text: string
  start: number
  end: number
}

/** Estimates word times for every line, using the pace of the whole song. */
export function estimateSong(lines: Untimed[]): Word[][] {
  const info = lines.map((l) => {
    // A trailing space marks the end of a word, as in timed lyrics.
    const units = l.text ? l.text.split(' ').flatMap((w) => splitUnits(w).map((u, i, all) => (i === all.length - 1 ? u + ' ' : u))) : []
    const weights = units.map((u) => wordWeight(u.trim()))
    return { units, weights, total: weights.reduce((a, b) => a + b, 0), gap: l.end - l.start, key: l.text.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '') }
  })
  // The song's pace, in seconds per unit of weight. A line's gap includes any pause after it, so the
  // tighter lines show the real pace better than the average.
  const rates = info.filter((x) => x.total && x.gap > 0.1).map((x) => x.gap / x.total).sort((a, b) => a - b)
  // The cap is the slowest pace in the fitted songs, for files with only a few lines.
  const pace = Math.min(PACE_CAP, rates.length ? rates[Math.floor((rates.length - 1) / 4)] : 0.3)
  // When a line repeats, its shortest gap is the best limit on how long it takes to sing.
  const tightest = new Map<string, number>()
  for (const x of info) if (x.gap > 0.1) tightest.set(x.key, Math.min(tightest.get(x.key) ?? Infinity, x.gap))

  return info.map(({ units, weights, total, gap, key }, i) => {
    if (!units.length) return []
    const start = lines[i].start
    const room = Math.max(0, gap)
    const last = weights[weights.length - 1]
    const slack = Math.log(Math.max(0.1, tightest.get(key) ?? room) / total / pace)
    const stretch = Math.exp(
      -0.53 + 0.799 * clamp(slack, -1, 0) + 0.653 * clamp(slack, 0, 0.4) + 0.463 * clamp(slack - 0.4, 0, 0.6) - 0.061 * clamp(slack - 1, 0, 3) + 0.059 * Math.log(total) - 0.185 * Math.log(pace)
    )
    // Seconds from the start of the line to the start of its last word.
    const lead = Math.min(pace * stretch * (total - last), room * 0.97)
    const unit = total > last ? lead / (total - last) : pace
    let t = start
    return joinParts(
      units.map((text, j) => {
        // Singers hold the last word of a line.
        const end = j === units.length - 1 ? Math.min(start + room, t + unit * last * 1.6) : t + unit * weights[j]
        const part = { text, start: t, end }
        t = end
        return part
      })
    )
  })
}

/** Words of an enhanced LRC line. A tag starts the text after it and ends the text before it. */
function enhancedWords(text: string, lineStart: number, lineEnd: number): Word[] {
  const pieces = text.split(WORD_TAG) // [before, m, s, piece, m, s, piece, ...]
  const parts: TimedPart[] = pieces[0].trim() ? [{ text: pieces[0], start: lineStart, end: lineStart }] : []
  let open = parts.length > 0
  for (let i = 1; i < pieces.length; i += 3) {
    const at = toSec(pieces[i], pieces[i + 1])
    const chunk = pieces[i + 2] ?? ''
    const prev = parts[parts.length - 1]
    if (prev && open) prev.end = Math.max(prev.start, at)
    open = !!chunk.trim()
    if (open) parts.push({ text: chunk, start: at, end: at })
    else if (prev) prev.text += chunk
  }
  const last = parts[parts.length - 1]
  if (last && open) last.end = Math.max(last.start, Math.min(lineEnd, last.start + 1))
  return joinParts(parts)
}

/** Index of the line being sung at time t, or -1 before the first line. */
export function activeLineIndex(lines: Line[], t: number): number {
  let lo = 0
  let hi = lines.length - 1
  let ans = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (lines[mid].start <= t) {
      ans = mid
      lo = mid + 1
    } else hi = mid - 1
  }
  return ans
}

/** How much of the word has been sung at time t, 0 to 1. */
export function wordProgress(w: Word, t: number): number {
  if (t <= w.start) return 0
  if (t >= w.end) return 1
  if (!w.parts) return (t - w.start) / (w.end - w.start)
  let sung = 0
  for (const p of w.parts) {
    if (t >= p.end) sung += p.text.length
    else if (t > p.start) sung += (p.text.length * (t - p.start)) / (p.end - p.start)
  }
  return Math.min(1, sung / w.text.length)
}

export function plainToLines(plain: string): string[] {
  return plain.split(/\r?\n/).map((l) => l.trim())
}
