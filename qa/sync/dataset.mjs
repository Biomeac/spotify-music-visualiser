// Loads JamendoLyrics: 79 songs whose every word was timed by hand (English, German, French, Spanish).
// The songs have their own licences, so nothing from the dataset is committed here. Fetch it with:
//   GIT_LFS_SKIP_SMUDGE=1 git clone --depth 1 https://github.com/f90/jamendolyrics
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

export const DATA = process.env.JAMENDO_DIR ?? '/home/user/f90/jamendolyrics'

const csvRows = (file) => readFileSync(file, 'utf8').trim().split(/\r?\n/).slice(1)

export const lrcTime = (sec) => {
  const cs = Math.round(sec * 100)
  return `${String(Math.floor(cs / 6000)).padStart(2, '0')}:${String(Math.floor(cs / 100) % 60).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`
}

/** @returns {{id: string, language: string, genre: string, lines: {text: string, words: {text: string, start: number, end: number}[]}[], end: number, pace: number}[]} */
export function loadSongs() {
  if (!existsSync(join(DATA, 'JamendoLyrics.csv'))) throw new Error(`JamendoLyrics not found in ${DATA}. See qa/sync/README.md.`)
  const meta = new Map(csvRows(join(DATA, 'JamendoLyrics.csv')).map((r) => {
    const c = r.split(',')
    return [c[1].replace(/\.mp3$/, '').normalize('NFC'), { genre: c[4], language: c[6] }]
  }))
  return readdirSync(join(DATA, 'annotations/words')).filter((f) => f.endsWith('.csv')).sort().map((f) => {
    const id = f.slice(0, -4)
    const text = readFileSync(join(DATA, 'lyrics', `${id}.words.txt`), 'utf8').trim().split(/\r?\n/)
    const rows = csvRows(join(DATA, 'annotations/words', f)).map((r) => r.split(',').map(Number))
    if (text.length !== rows.length) throw new Error(`${id}: ${text.length} words but ${rows.length} timings`)
    const lines = []
    let words = []
    rows.forEach(([start, end, lineEnd], i) => {
      words.push({ text: text[i], start, end })
      if (!Number.isNaN(lineEnd) || i === rows.length - 1) {
        lines.push({ text: words.map((w) => w.text).join(' '), words })
        words = []
      }
    })
    const sung = lines.reduce((n, l) => n + l.words.at(-1).end - l.words[0].start, 0)
    const m = meta.get(id.normalize('NFC')) ?? { genre: '?', language: '?' }
    return { id, ...m, lines, end: rows.at(-1)[1] + 5, pace: rows.length / sung }
  })
}

/** Line-only LRC, which is what LRCLIB serves for nearly every song. */
export const lineLrc = (song) => song.lines.map((l) => `[${lrcTime(l.words[0].start)}]${l.text}`).join('\n')

/** Enhanced LRC carrying the true time of every word. */
export const wordLrc = (song) =>
  song.lines
    .map((l) => `[${lrcTime(l.words[0].start)}]${l.words.map((w) => `<${lrcTime(w.start)}>${w.text}`).join(' ')} <${lrcTime(l.words.at(-1).end)}>`)
    .join('\n')
