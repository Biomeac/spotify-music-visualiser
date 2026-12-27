// Stands in for macOS's osascript. JavaScript-for-Automation scripts are really executed, against a
// fake Spotify object, so changes to the app's own scripts are exercised rather than assumed.
import { readSync, writeSync } from 'node:fs'
import { openPlayer, resolveAt } from './player.mjs'

const { command, read } = openPlayer(process.env.QA_PLAYER)

const args = process.argv.slice(2)
const jxa = args.includes('JavaScript')
const at = args.indexOf('-e')
const script = args[at + 1]
const rest = args.slice(at + 2)

/** Set when the song is playing on some other device. */
const closed = !!process.env.QA_LOCAL_CLOSED

const sleep = (ms) => ms > 0 && Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
/** Every question to Spotify is an Apple Event with its own small, uneven delay. */
const hop = () => sleep(read().eventMs * (0.5 + Math.random()))

function position() {
  const s = read()
  hop()
  const p = resolveAt(s).reported
  hop()
  return Math.floor(p / s.positionStepMs) * s.positionStepMs / 1000
}
const now = () => (hop(), resolveAt(read()))

if (!jxa) {
  // AppleScript, one call per process. Starting osascript is slow on a real Mac too.
  sleep(120)
  const m = /tell application "Spotify" to (.+)$/.exec(script.trim())
  if (closed) process.stdout.write('not-running')
  else if (/player state as string/.test(script)) {
    const r = now()
    const s = r.song
    process.stdout.write([r.playing ? 'playing' : 'paused', position(), s.uri, s.name, s.artist, s.album, s.durationMs, ''].join('\x1e'))
  } else if (m) {
    const c = m[1]
    if (/^play track/.test(c)) command('track', /"(.+)"/.exec(c)[1])
    else if (/^set player position/.test(c)) command('seek', Number(c.split(' to ')[1]) * 1000)
    else command({ 'next track': 'next', 'previous track': 'previous' }[c] ?? c)
  } else throw new Error(`Unsupported AppleScript: ${script}`)
  process.exit(0)
}

const track = {
  name: () => now().song.name, artist: () => now().song.artist, album: () => now().song.album,
  duration: () => now().song.durationMs, artworkUrl: () => '', spotifyUrl: () => now().song.uri, id: () => now().song.uri
}
const spotify = {
  running: () => !closed,
  playerState: () => (now().playing ? 'playing' : 'paused'),
  play: () => (hop(), command('play')), pause: () => (hop(), command('pause')),
  nextTrack: () => (hop(), command('next')), previousTrack: () => (hop(), command('previous')),
  playTrack: (uri) => (hop(), command('track', uri))
}
Object.defineProperty(spotify, 'playerPosition', { get: () => position, set: (sec) => (hop(), command('seek', sec * 1000)) })
Object.defineProperty(spotify, 'currentTrack', { get: () => new Proxy(() => track, { get: (_t, k) => track[k] }) })

const data = (buf) => ({ buf, length: buf.length })
const $ = Object.assign((str) => ({ js: str, dataUsingEncoding: () => data(Buffer.from(str)) }), {
  NSUTF8StringEncoding: 4,
  NSFileHandle: {
    fileHandleWithStandardOutput: { writeData: (d) => writeSync(1, d.buf) },
    fileHandleWithStandardInput: {
      get availableData() {
        const b = Buffer.alloc(65536)
        for (;;) {
          try {
            return data(b.subarray(0, readSync(0, b)))
          } catch (e) {
            if (e.code === 'EOF') return data(Buffer.alloc(0))
            if (e.code !== 'EAGAIN') throw e
            sleep(5)
          }
        }
      }
    }
  },
  NSString: { alloc: { initWithDataEncoding: (d) => ({ js: d.buf.toString('utf8') }) } }
})
const Application = () => spotify
const run = new Function('ObjC', '$', 'Application', 'delay', `${script}\nreturn run`)({ import: () => {} }, $, Application, (s) => sleep(s * 1000))
run(rest)
