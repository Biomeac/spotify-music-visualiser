import type { LyricsResult, TimedLine, Track } from '../shared'
import { amllById, amllByName, bestLyricsfile, lineDistance, warmIndex } from './timed'

// LRCLIB (https://lrclib.net): free, open, no API key, timestamped (LRC) lyrics.
const BASE = 'https://lrclib.net/api'
const HEADERS = { 'User-Agent': 'LyricsVisualiser/0.1 (desktop app)' }

interface LrclibRecord {
  trackName: string
  artistName: string
  duration: number
  instrumental: boolean
  plainLyrics: string | null
  syncedLyrics: string | null
  /** YAML that can hold word-by-word times. */
  lyricsfile?: string | null
}

const cache = new Map<string, LyricsResult>()

function toResult(trackId: string, r: LrclibRecord | null): LyricsResult {
  const base = { trackId, source: 'LRCLIB', synced: null, plain: null }
  if (!r) return { ...base, status: 'not-found' }
  if (r.instrumental) return { ...base, status: 'instrumental' }
  if (r.syncedLyrics) return { ...base, status: 'found', synced: r.syncedLyrics, plain: r.plainLyrics }
  if (r.plainLyrics) return { ...base, status: 'plain-only', plain: r.plainLyrics }
  return { ...base, status: 'not-found' }
}

// "Song - Remastered 2011" / "Song (feat. X)" → "Song"
const clean = (s: string) => s.replace(/\s+-\s+.*$/, '').replace(/\s*[([].*?(feat|with|remaster|version|edit|live|mono|stereo).*?[)\]]/gi, '').trim()

async function getJson<T>(url: string): Promise<T | null> {
  const load = () => fetch(url, { headers: HEADERS })
  // LRCLIB drops a request now and then, so try a second time before giving up on the song.
  let res = await load().catch(() => null)
  if (!res || res.status >= 500) {
    await new Promise((r) => setTimeout(r, 400))
    res = await load()
  }
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`LRCLIB ${res.status}`)
  return (await res.json()) as T
}

const inflight = new Map<string, Promise<LyricsResult>>()

/** Cached and de-duplicated, so a prefetch and a real load of the same song share one request. */
export function fetchLyrics(track: Track): Promise<LyricsResult> {
  const hit = cache.get(track.id)
  if (hit) return Promise.resolve(hit)
  let p = inflight.get(track.id)
  if (!p) {
    p = lookup(track).finally(() => inflight.delete(track.id))
    inflight.set(track.id, p)
  }
  return p
}

async function lookup(track: Track): Promise<LyricsResult> {
  // Word times come from a second service, so if it can't be reached the song still gets its line times,
  // and the next play tries again.
  let complete = true
  const optional = <T>(p: Promise<T>) =>
    p.catch(() => {
      complete = false
      return null
    })

  warmIndex()
  const [byId, lrclib] = await Promise.all([optional(amllById(track)), fromLrclib(track)])
  const { result, wordTimed } = lrclib

  // Hand-timed lyrics first, as LRCLIB's word times vary in quality. An exact Spotify id is trusted unless
  // the line times show it was timed to a different version.
  let timed: TimedLine[] | null = byId && (!result.synced || (lineDistance(byId, result.synced) ?? 0) < 1.5) ? byId : null
  if (!timed && result.synced) timed = await optional(amllByName(track, result.synced))
  const source = timed ? 'AMLL TTML DB' : 'LRCLIB'
  timed ??= wordTimed

  const final: LyricsResult = timed ? { ...result, status: 'found', source, timed } : result
  if (final.status !== 'error' && complete) cache.set(track.id, final)
  return final
}

async function fromLrclib(track: Track): Promise<{ result: LyricsResult; wordTimed: TimedLine[] | null }> {
  const firstArtist = track.artists.split(', ')[0]
  const duration = Math.round(track.durationMs / 1000)
  try {
    // Exact match and fuzzy search run in parallel; the exact match wins when it has synced lyrics.
    const [exact, list] = await Promise.all([
      getJson<LrclibRecord>(
        `${BASE}/get?` +
          new URLSearchParams({ track_name: track.name, artist_name: firstArtist, album_name: track.album, duration: String(duration) })
      ).catch(() => null),
      getJson<LrclibRecord[]>(`${BASE}/search?` + new URLSearchParams({ track_name: clean(track.name), artist_name: firstArtist }))
    ])
    let result = toResult(track.id, exact)
    // Closest duration wins; a different edit of a song has different timings, so stay within 3s.
    const near = (list ?? [])
      .filter((r) => Math.abs(r.duration - duration) <= 3)
      .sort((a, b) => Number(!!b.syncedLyrics) - Number(!!a.syncedLyrics) || Math.abs(a.duration - duration) - Math.abs(b.duration - duration))
    if (result.status !== 'found' && near[0]) {
      const alt = toResult(track.id, near[0])
      if (alt.status === 'found' || result.status === 'not-found') result = alt
    }
    // Any upload of this song with good word times beats one with only line times.
    const wordTimed = bestLyricsfile([exact, ...near].map((r) => r?.lyricsfile), result.synced)
    return { result, wordTimed }
  } catch (e) {
    return { result: { trackId: track.id, status: 'error', synced: null, plain: null, source: String((e as Error).message) }, wordTimed: null }
  }
}
