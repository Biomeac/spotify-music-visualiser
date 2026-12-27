// Looks up real songs through the app's own lyric code, live, and checks the timing it comes back with.
// Where the hand-timed AMLL database also has the song, it says how far the app's words are from it.
//   node --experimental-strip-types qa/sync/live.mjs [--src <checkout with timed lyrics>] [--json out.json]
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { createRequire } from 'node:module'
import { quantile } from './stats.mjs'

const { values: opt } = parseArgs({ options: { src: { type: 'string', default: resolve(import.meta.dirname, '../..') }, json: { type: 'string' } } })
const src = resolve(opt.src)
const { rolldown } = await import(pathToFileURL(createRequire(join(src, 'package.json')).resolve('rolldown')).href)
const dir = mkdtempSync(join(tmpdir(), 'qa-live-'))
const entry = join(dir, 'entry.ts')
writeFileSync(entry, `export { fetchLyrics } from '${src}/src/main/lyrics.ts'\nexport { amllByName } from '${src}/src/main/timed.ts'\nexport { linesFromTimed, parseLrc } from '${src}/src/renderer/src/lib/lrc.ts'\n`)
await (await rolldown({ input: entry, platform: 'node' })).write({ file: join(dir, 'app.mjs'), format: 'esm' })
const app = await import(pathToFileURL(join(dir, 'app.mjs')).href)

// kind | title | artist
const SONGS = `rap|Lose Yourself|Eminem
rap|Rap God|Eminem
rap|HUMBLE.|Kendrick Lamar
rap|SICKO MODE|Travis Scott
rap|God's Plan|Drake
rap|Juicy|The Notorious B.I.G.
ballad|Someone Like You|Adele
ballad|Hallelujah|Jeff Buckley
ballad|All of Me|John Legend
ballad|Fix You|Coldplay
ballad|when the party's over|Billie Eilish
gaps|Bohemian Rhapsody|Queen
gaps|Hotel California|Eagles
gaps|Stairway to Heaven|Led Zeppelin
gaps|November Rain|Guns N' Roses
gaps|Comfortably Numb|Pink Floyd
repeats|Around the World|Daft Punk
repeats|One More Time|Daft Punk
repeats|Hey Jude|The Beatles
repeats|Umbrella|Rihanna
repeats|Blinding Lights|The Weeknd
pop|Shape of You|Ed Sheeran
pop|Anti-Hero|Taylor Swift
pop|Cruel Summer|Taylor Swift
pop|Espresso|Sabrina Carpenter
pop|As It Was|Harry Styles
pop|Levitating|Dua Lipa
pop|BIRDS OF A FEATHER|Billie Eilish
pop|Billie Jean|Michael Jackson
pop|Smells Like Teen Spirit|Nirvana
pop|Mr. Brightside|The Killers
pop|Bad Guy|Billie Eilish
language|Despacito|Luis Fonsi
language|DÁKITI|Bad Bunny
language|La Vie en rose|Édith Piaf
language|Alors on danse|Stromae
language|99 Luftballons|Nena
language|Du hast|Rammstein
language|夜に駆ける|YOASOBI
language|Lemon|Kenshi Yonezu
language|Dynamite|BTS
language|Spring Day|BTS
language|晴天|周杰倫
language|Kesariya|Arijit Singh
none|Clair de Lune|Claude Debussy`.split('\n').map((l) => l.split('|'))

const norm = (s) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

/** Start-time difference, in ms, for each word of the lines both versions share. */
function wordGaps(ours, reference) {
  const gaps = []
  for (const r of reference.filter((l) => l.words.length > 1)) {
    const same = ours.filter((l) => norm(l.text) === norm(r.text) && l.words.length === r.words.length)
    const near = same.sort((a, b) => Math.abs(a.start - r.start) - Math.abs(b.start - r.start))[0]
    if (near && Math.abs(near.start - r.start) < 3) r.words.forEach((w, i) => gaps.push((near.words[i].start - w.start) * 1000))
  }
  return gaps
}

async function check([kind, title, artist]) {
  const found = await fetch('https://lrclib.net/api/search?' + new URLSearchParams({ track_name: title, artist_name: artist }), { headers: { 'User-Agent': 'LyricsVisualiser/0.1 (desktop app)' } }).then((r) => r.json())
  if (!found.length) return { kind, title, source: 'not on LRCLIB' }
  // The most common length among the uploads is almost always the release on Spotify.
  const lengths = found.map((r) => Math.round(r.duration))
  const duration = lengths.sort((a, b) => lengths.filter((x) => x === b).length - lengths.filter((x) => x === a).length)[0]
  const pick = found.find((r) => Math.round(r.duration) === duration)
  const track = { id: `qa-${norm(title)}`, uri: '', name: title, artists: artist, album: pick.albumName, artUrl: null, durationMs: duration * 1000 }
  const got = await app.fetchLyrics(track)
  const lines = got.timed?.length ? app.linesFromTimed(got.timed, duration) : got.synced ? app.parseLrc(got.synced, duration) : []
  const sung = lines.filter((l) => l.text)
  const hand = got.synced ? await app.amllByName(track, got.synced).catch(() => null) : null
  const row = { kind, title, status: got.status, source: got.timed ? got.source : got.synced ? 'line times' : '-', lines: sung.length }
  // Words that start after their line has already left the screen are never seen being sung.
  row.lostWords = sung.reduce((n, l) => n + l.words.filter((w) => w.start >= l.end).length, 0)
  row.backwards = sung.reduce((n, l) => n + l.words.filter((w, i) => i && w.start < l.words[i - 1].start).length, 0)
  if (hand && got.source !== 'AMLL TTML DB') {
    const ref = app.linesFromTimed(hand, duration)
    const score = (ls) => {
      const g = wordGaps(ls, ref)
      return g.length > 30 ? { n: g.length, bias: Math.round(quantile(g, 0.5)), typical: Math.round(quantile(g.map(Math.abs), 0.5)), p90: Math.round(quantile(g.map(Math.abs), 0.9)) } : null
    }
    row.vsHand = score(sung)
    row.estimateVsHand = got.synced ? score(app.parseLrc(got.synced, duration).filter((l) => l.text)) : null
  }
  return row
}

const rows = []
const queue = [...SONGS]
// Four at a time, to be gentle with a free service.
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let s; (s = queue.shift()); ) rows.push(await check(s).catch((e) => ({ kind: s[0], title: s[1], source: `failed: ${e.message}` })))
}))
rows.sort((a, b) => SONGS.findIndex((s) => s[1] === a.title) - SONGS.findIndex((s) => s[1] === b.title))
const text = (s) => (s ? `${s.typical} / ${s.p90} (bias ${s.bias}, ${s.n})` : '')
console.log('vsHand and estimateVsHand: typical / p90 error in ms against hand-timed lyrics (bias, words compared).')
console.table(rows.map((r) => ({ ...r, title: r.title.slice(0, 22), vsHand: text(r.vsHand), estimateVsHand: text(r.estimateVsHand) })))
if (opt.json) writeFileSync(opt.json, JSON.stringify(rows, null, 2))
