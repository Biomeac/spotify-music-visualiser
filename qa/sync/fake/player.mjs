// The pretend Spotify app. Its state is a small JSON file, so the harness, the fake osascript and the
// fake Web API all agree on exactly where the song is at any instant.
import { appendFileSync, readFileSync, renameSync, writeFileSync } from 'node:fs'

/** Position in ms at wall-clock time `now`. Moves on to the next song in the queue at the end. */
export function resolveAt(s, now = Date.now()) {
  let { index, playing, pos, at } = s
  let p = playing ? pos + Math.max(0, now - at) : pos
  while (p >= s.queue[index].durationMs && index < s.queue.length - 1) {
    p -= s.queue[index].durationMs
    index++
  }
  pos = Math.min(p, s.queue[index].durationMs)
  // The Mac app is reported to run ahead after a song starts by itself, until it is told to play again.
  const reported = pos + (index !== s.index ? (s.autoplayAheadMs ?? 0) : 0)
  return { index, song: s.queue[index], playing, pos, reported }
}

/** The player whose state lives in `file`. */
export function openPlayer(file) {
  const read = () => JSON.parse(readFileSync(file, 'utf8'))

  function write(s) {
    const tmp = `${file}.${process.pid}`
    writeFileSync(tmp, JSON.stringify(s))
    renameSync(tmp, file)
    // The history lets the harness look up the true position at any moment afterwards.
    appendFileSync(`${file}.log`, JSON.stringify({ since: Date.now(), index: s.index, playing: s.playing, pos: s.pos, at: s.at }) + '\n')
  }

  /** Applies a command, the way a person (or the app) pressing a button in Spotify would. */
  function command(a, arg, now = Date.now()) {
    const s = read()
    const r = resolveAt(s, now)
    const next = { ...s, index: r.index, playing: r.playing, pos: r.pos, at: now }
    if (a === 'play') next.playing = true
    else if (a === 'pause') next.playing = false
    else if (a === 'seek') next.pos = Math.max(0, arg)
    else if (a === 'next') Object.assign(next, { index: Math.min(s.queue.length - 1, r.index + 1), pos: 0 })
    else if (a === 'previous') Object.assign(next, { index: Math.max(0, r.index - 1), pos: 0 })
    else if (a === 'track') Object.assign(next, { index: s.queue.findIndex((q) => q.uri === arg), pos: 0, playing: true })
    else throw new Error(`Unknown command ${a}`)
    // Starting, seeking and changing song take Spotify a moment (it buffers), during which the song stands still.
    // Telling it to play while it already plays changes nothing you can hear.
    if (a !== 'pause' && next.playing && !(a === 'play' && r.playing)) next.at = now + s.startDelayMs
    write(next)
  }

  return { read, write, command }
}
