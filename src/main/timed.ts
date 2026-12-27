import { parse } from 'yaml'
import type { TimedLine, TimedPart, Track } from '../shared'
import { parseTtml } from '../renderer/src/lib/ttml.ts'

/*
 * Real word-by-word timings, from two open sources:
 * - LRCLIB's "Lyricsfile" (YAML), which can carry word times next to the usual LRC.
 * - The AMLL TTML database (https://github.com/amll-dev/amll-ttml-db, CC0): hand-timed songs, many listed by Spotify track id.
 */

const AMLL = 'https://raw.githubusercontent.com/amll-dev/amll-ttml-db/main'
const TIMEOUT_MS = 5000

interface Lyricsfile {
  lines?: { start_ms?: number; end_ms?: number; words?: { text?: string; start_ms?: number; end_ms?: number }[] | null }[] | null
}

/** Word timings from a Lyricsfile, or null when it only has line times. */
export function parseLyricsfile(yaml: string | null | undefined): TimedLine[] | null {
  if (!yaml?.includes('words:')) return null
  let doc: Lyricsfile | null
  try {
    doc = parse(yaml) as Lyricsfile | null
  } catch {
    return null
  }
  const source = Array.isArray(doc?.lines) ? doc.lines : []
  const lines: TimedLine[] = []
  let untimed = 0
  for (const l of source) {
    const words = (l.words ?? []).filter((w) => w.text?.trim() && Number.isFinite(w.start_ms))
    if (!words.length) {
      if ((l as { text?: string }).text?.trim()) untimed++
      continue
    }
    const parts: TimedPart[] = words.map((w, i) => {
      const start = w.start_ms! / 1000
      const end = (w.end_ms ?? words[i + 1]?.start_ms ?? l.end_ms ?? w.start_ms! + 400) / 1000
      return { text: w.text!, start, end: Math.max(start, end) }
    })
    lines.push({ start: parts[0].start, end: parts[parts.length - 1].end, parts })
  }
  // A half-finished file would drop lyrics, so it has to cover nearly every line.
  if (!lines.length || untimed > source.length * 0.05) return null
  return lines.sort((a, b) => a.start - b.start)
}

async function getText(path: string): Promise<string | null> {
  const res = await fetch(`${AMLL}/${path}`, { signal: AbortSignal.timeout(TIMEOUT_MS) })
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`AMLL ${res.status}`)
  return res.text()
}

const norm = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

/**
 * How far apart two versions of the same lyrics are: the median difference between the start times of
 * lines with the same text, in seconds. Null when too few lines match to tell.
 */
export function lineDistance(timed: TimedLine[], lrc: string): number | null {
  const starts = new Map<string, number[]>()
  for (const m of lrc.matchAll(/^\s*\[(\d+):(\d+(?:[.:]\d+)?)\](.*)$/gm)) {
    const key = norm(m[3])
    if (key) starts.set(key, [...(starts.get(key) ?? []), Number(m[1]) * 60 + Number(m[2].replace(':', '.'))])
  }
  const gaps: number[] = []
  for (const l of timed) {
    const at = starts.get(norm(l.parts.map((p) => p.text).join('')))
    if (at) gaps.push(Math.min(...at.map((t) => Math.abs(t - l.start))))
  }
  if (gaps.length < 5) return null
  return gaps.sort((a, b) => a - b)[gaps.length >> 1]
}

/**
 * How unevenly time is shared between the words of a line (0 = perfectly even). Uploads whose word times
 * went wrong cram some words together and stretch others, so they score high.
 */
export function unevenness(timed: TimedLine[]): number {
  const spread = (a: number[]) => {
    const mean = a.reduce((x, y) => x + y, 0) / a.length
    return mean ? Math.sqrt(a.reduce((x, y) => x + (y - mean) ** 2, 0) / a.length) / mean : 0
  }
  const scores = timed
    .filter((l) => l.parts.length > 3)
    .map(({ parts }) => {
      const durations = parts.map((p) => p.end - p.start)
      return Math.min(spread(durations), spread(durations.map((d, i) => d / (parts[i].text.trim().length || 1))))
    })
    .sort((a, b) => a - b)
  return scores.length ? scores[scores.length >> 1] : 0
}

/** Above this, word times were worse than an estimate in every song checked against hand-timed lyrics. */
const BROKEN = 0.85

/** The most believable word-timed upload that agrees with the line times in use. */
export function bestLyricsfile(files: (string | null | undefined)[], lrc: string | null): TimedLine[] | null {
  let best: TimedLine[] | null = null
  let bestScore = BROKEN
  for (const yaml of new Set(files)) {
    const timed = parseLyricsfile(yaml)
    if (!timed || (lrc && (lineDistance(timed, lrc) ?? Infinity) >= 0.6)) continue
    const score = unevenness(timed)
    if (score < bestScore) [best, bestScore] = [timed, score]
  }
  return best
}

/** Hand-timed lyrics listed under this exact Spotify track. */
export async function amllById(track: Track): Promise<TimedLine[] | null> {
  if (!/^[A-Za-z0-9]{22}$/.test(track.id)) return null
  const xml = await getText(`spotify-lyrics/${track.id}.ttml`)
  return xml ? fits(parseTtml(xml), track) : null
}

// Lyrics that run past the end of the song belong to a different version of it.
const fits = (timed: TimedLine[] | null, track: Track) => (timed && timed[timed.length - 1].start * 1000 < track.durationMs + 1000 ? timed : null)

/** Normalised title → songs with that title. */
type Index = Map<string, { artists: Set<string>; file: string }[]>
let index: Promise<Index> | null = null

function loadIndex(): Promise<Index> {
  index ??= getText('metadata/raw-lyrics-index.jsonl').then((text) => {
    const map: Index = new Map()
    for (const row of (text ?? '').split('\n')) {
      if (!row) continue
      const { metadata, rawLyricFile } = JSON.parse(row) as { metadata: [string, string[]][]; rawLyricFile: string }
      const all = (key: string) => metadata.filter(([k]) => k === key).flatMap(([, v]) => v)
      const entry = { artists: new Set(all('artists').map(norm)), file: rawLyricFile }
      for (const title of new Set(all('musicName').map(norm))) map.set(title, [...(map.get(title) ?? []), entry])
    }
    return map
  })
  index.catch(() => (index = null)) // try again on the next song
  return index
}

/** Starts loading the title index early, so the first song doesn't wait for it. */
export const warmIndex = () => void loadIndex().catch(() => {})

/**
 * The same song under another Spotify id (single, album and deluxe releases each have their own).
 * Only used when its line times agree with the lyrics already found for the track that is playing.
 */
export async function amllByName(track: Track, lrc: string): Promise<TimedLine[] | null> {
  const artists = track.artists.split(', ').map(norm)
  const hits = ((await loadIndex()).get(norm(track.name)) ?? []).filter((e) => artists.some((a) => e.artists.has(a)))
  // The newest file is last, and is usually a correction of the earlier ones.
  for (const { file } of hits.slice(-3).reverse()) {
    if (!/^[\w.-]+\.ttml$/.test(file)) continue
    const xml = await getText(`raw-lyrics/${file}`)
    const timed = xml ? fits(parseTtml(xml), track) : null
    const distance = timed && lineDistance(timed, lrc)
    if (typeof distance === 'number' && distance < 0.6) return timed
  }
  return null
}
