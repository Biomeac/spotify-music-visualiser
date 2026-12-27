// How far from the real singing does the app place each word when all it has is line times?
//   node --experimental-strip-types qa/sync/words.mjs [--src <checkout>] [--json out.json]
import { writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { lineLrc, loadSongs, wordLrc } from './dataset.mjs'
import { summarise } from './stats.mjs'

const { values: opt } = parseArgs({ options: { src: { type: 'string', default: resolve(import.meta.dirname, '../..') }, json: { type: 'string' } } })
const { parseLrc } = await import(pathToFileURL(join(resolve(opt.src), 'src/renderer/src/lib/lrc.ts')).href)

function measure(songs, toLrc) {
  const out = []
  for (const song of songs) {
    const parsed = parseLrc(toLrc(song), song.end).filter((l) => l.text)
    // Two lines sharing a timestamp may be sorted either way, so match on start and text.
    song.lines.forEach((truth) => {
      const line = parsed.find((l) => Math.abs(l.start - truth.words[0].start) < 0.02 && l.text === truth.text)
      if (!line || line.words.length !== truth.words.length) return out.push({ song, missing: truth.words.length })
      const gap = truth.words.length / (truth.words.at(-1).end - truth.words[0].start)
      truth.words.forEach((w, i) => out.push({ song, i, pace: gap, err: (line.words[i].start - w.start) * 1000 }))
    })
  }
  return out
}

const songs = loadSongs()
const est = measure(songs, lineLrc)
const inner = est.filter((r) => r.i > 0) // a line's first word is given by the LRC, so it always looks perfect
const errs = (rows) => rows.map((r) => r.err)
const table = { 'All songs': summarise(errs(inner)) }
for (const l of ['English', 'German', 'French', 'Spanish']) table[l] = summarise(errs(inner.filter((r) => r.song.language === l)))
table['Fast lines (over 4 words/s)'] = summarise(errs(inner.filter((r) => r.pace > 4)))
table['Slow lines (under 1.5 words/s)'] = summarise(errs(inner.filter((r) => r.pace < 1.5)))
table['Hip-hop'] = summarise(errs(inner.filter((r) => /hip/i.test(r.song.genre))))
table['With real word tags'] = summarise(errs(measure(songs, wordLrc).filter((r) => r.i > 0)))
console.log(`${songs.length} songs. Word start, app minus real, in ms (minus = early). First words of lines excluded.`)
console.table(table)
const missing = est.reduce((n, r) => n + (r.missing ?? 0), 0)
if (missing) console.log(`${missing} words could not be matched to a parsed line`)

const perSong = songs
  .map((s) => ({ id: s.id, language: s.language, genre: s.genre, ...summarise(errs(inner.filter((r) => r.song === s))) }))
  .sort((a, b) => b.p90 - a.p90)
console.log('Ten worst songs by p90:')
console.table(perSong.slice(0, 10))
if (opt.json) writeFileSync(opt.json, JSON.stringify({ table, perSong }, null, 2))
