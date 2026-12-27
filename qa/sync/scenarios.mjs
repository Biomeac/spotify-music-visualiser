// Each scenario plays part of a real song and may do something to playback on the way.
// `steps` run at `at` seconds. "app" goes through the app's own controls, "spotify" acts on Spotify directly.
import { lineLrc, loadSongs, wordLrc } from './dataset.mjs'

const all = loadSongs()
const find = (part) => all.find((s) => s.id.includes(part)) ?? (() => { throw new Error(`No song ${part}`) })()
let n = 0
export function entry(song, { lyrics = 'words', durationMs = Math.round(song.end * 1000) } = {}) {
  n++
  const name = song.id.replaceAll('_', ' ')
  const text = { words: wordLrc, lines: lineLrc }[lyrics]
  return {
    uri: `spotify:track:qa${n}`, name, artist: 'QA', album: 'QA', durationMs, truth: song.lines,
    lyrics: text ? { syncedLyrics: text(song) } : lyrics === 'plain' ? { plainLyrics: song.lines.map((l) => l.text).join('\n') } : null
  }
}
const firstWord = (song, from = 0) => song.lines.find((l) => l.words[0].start >= from).words[0].start
/** The widest pause between two lines. */
const longestGap = (song) => song.lines.slice(1).reduce((best, l, i) => {
  const from = song.lines[i].words.at(-1).end
  return l.words[0].start - from > best.size ? { size: l.words[0].start - from, from, to: l.words[0].start } : best
}, { size: 0 })

const byPace = [...all].filter((s) => s.lines.length > 10).sort((a, b) => b.pace - a.pace)
const fast = byPace[0]
const slow = byPace.at(-1)
const usual = find('HILA_-_Give_Me')
const other = find('Quentin_Hannappe')
const gapSong = all.map((s) => ({ s, g: longestGap(s) })).filter(({ g }) => g.size > 12 && g.size < 40)[0]
/** One phrase sung over and over at an uneven pace, as in many choruses. */
const repeated = {
  id: 'Repeated_line', end: 60, lines: Array.from({ length: 20 }, (_, i) => {
    const t = 2 + i * 2.5
    return { text: 'never let you go', words: ['never', 'let', 'you', 'go'].map((text, k) => ({ text, start: t + [0, 0.5, 0.75, 1.4][k], end: t + [0.5, 0.75, 1.4, 2.2][k] })) }
  })
}

const steady = (name, song, extra = {}) => ({ name, queue: [entry(song, extra)], startAt: firstWord(song, extra.from ?? 0) - 1, seconds: 20, steps: [], ...extra.run })
const act = (name, steps, extra = {}) => ({ name, queue: [entry(usual), entry(other)], startAt: firstWord(usual) - 1, seconds: 20, steps, ...extra })

export const scenarios = [
  steady('Fast song', fast),
  steady('Slow song', slow),
  steady('French', find('Mes_Larmes')),
  steady('Repeated lines', repeated),
  { ...steady('Across a long gap', gapSong.s), startAt: gapSong.g.to - 14 },
  steady('Line times only (typical lyrics)', usual, { lyrics: 'lines' }),
  act('Seek forward in app', [{ at: 6, app: 'seek', by: 15 }]),
  act('Seek back in app', [{ at: 10, app: 'seek', by: -8 }]),
  act('Seek in Spotify', [{ at: 6, spotify: 'seek', by: 15 }]),
  act('Tiny seek in Spotify (0.2s)', [{ at: 6, spotify: 'seek', by: 0.2 }]),
  act('Pause and play in app', [{ at: 6, app: 'pause' }, { at: 9, app: 'play' }]),
  act('Pause and play in Spotify', [{ at: 6, spotify: 'pause' }, { at: 9, spotify: 'play' }]),
  act('Next song in Spotify', [{ at: 4, spotify: 'next' }, { at: 6, spotify: 'seek', to: firstWord(other) - 1 }]),
  { name: 'Song ends, next begins', queue: [{ ...entry(usual), durationMs: 30000 }, entry(repeated)], startAt: 22, seconds: 22, steps: [] },
  // Runs past 13s into the new song, when the app last corrects for this.
  { name: 'Autoplay with Spotify 1.5s ahead', queue: [{ ...entry(usual), durationMs: 30000 }, entry(repeated)], startAt: 24, seconds: 24, steps: [], autoplayAheadMs: 1500 },
  // The app may send "play" just after a song starts, which must never undo a pause.
  ...[0.65, 0.7, 0.75, 2].map((s) => ({ name: `Pause ${s}s into the next song`, queue: [{ ...entry(usual), durationMs: 30000 }, entry(repeated)], startAt: 24, seconds: 12, steps: [{ at: 6 + s, spotify: 'pause' }], staysPaused: true })),
  act('Playing on another device (Web API)', [], { web: true, seconds: 25 }),
  act('Seek on another device (Web API)', [{ at: 8, spotify: 'seek', by: 15 }], { web: true, seconds: 25 }),
  act('Spotify reports position in 1s steps', [], { positionStepMs: 1000 }),
  act('Slow Mac (60ms per Apple Event)', [], { eventMs: 60 }),
  { name: 'No synced lyrics', queue: [entry(usual, { lyrics: 'plain' })], startAt: 18, seconds: 6, steps: [], expectNoWords: true },
  { name: 'No lyrics at all', queue: [entry(usual, { lyrics: 'none' })], startAt: 18, seconds: 6, steps: [], expectNoWords: true }
]
