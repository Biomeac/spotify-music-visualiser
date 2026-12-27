// Runs the app's real main process in plain Node: a stand-in "electron" module that talks to the
// harness over IPC, a Mac platform flag, and a fake network (LRCLIB and Spotify's Web API only).
const Module = require('node:module')
const { mkdtempSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { pathToFileURL } = require('node:url')

Object.defineProperty(process, 'platform', { value: 'darwin' })
const scenario = JSON.parse(process.env.QA_SCENARIO)
const userData = mkdtempSync(join(tmpdir(), 'lyrics-qa-'))
writeFileSync(join(userData, 'settings.json'), JSON.stringify(scenario.settings))
if (scenario.web) writeFileSync(join(userData, 'tokens.bin'), JSON.stringify({ accessToken: 'x', refreshToken: 'x', expiresAt: Date.now() + 1e9 }))

const handlers = new Map()
/** Accepts any call or property, for the menus, tray and screens this test doesn't care about. */
const anything = () => new Proxy(function () {}, { get: (_t, k) => (k === Symbol.toPrimitive ? () => 0 : k === 'then' ? undefined : anything()), apply: () => anything(), construct: () => anything() })
const windows = []
class BrowserWindow {
  static getAllWindows() { return windows }
  constructor() {
    windows.push(this)
    this.webContents = { send: (channel, payload) => process.send({ channel, payload }), setWindowOpenHandler() {}, on() {} }
  }
  isDestroyed() { return false }
  isVisible() { return true }
  isMinimized() { return false }
}
for (const m of ['once', 'on', 'loadFile', 'loadURL', 'show', 'focus']) BrowserWindow.prototype[m] = () => {}
const electron = {
  app: { getPath: () => userData, whenReady: () => Promise.resolve(), on() {}, quit() {} },
  BrowserWindow,
  ipcMain: { handle: (name, fn) => handlers.set(name, fn), on() {} },
  safeStorage: { isEncryptionAvailable: () => false },
  Menu: anything(), Tray: anything(), nativeImage: anything(), screen: anything(), session: anything(), shell: anything(), desktopCapturer: anything(), powerMonitor: anything()
}
const load = Module._load
Module._load = function (id, ...rest) { return id === 'electron' ? electron : load.call(this, id, ...rest) }

process.on('message', async ({ id, name, args }) => {
  try {
    process.send({ id, result: await handlers.get(name)({}, ...args) })
  } catch (e) {
    process.send({ id, error: e.message })
  }
})

const player = import(pathToFileURL(join(__dirname, 'player.mjs')).href)
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const json = (body, status = 200) => new Response(body === undefined ? null : JSON.stringify(body), { status })
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(String(input))
  const { openPlayer, resolveAt } = await player
  const { read, command } = openPlayer(process.env.QA_PLAYER)
  if (url.hostname === 'lrclib.net') {
    await wait(scenario.lyricsDelayMs ?? 150)
    const name = url.searchParams.get('track_name') ?? url.searchParams.get('q')
    const song = scenario.queue.find((s) => s.name === name)
    if (!song?.lyrics) return url.pathname.includes('search') ? json([]) : json({ code: 404 }, 404)
    const rec = { id: 1, trackName: song.name, artistName: song.artist, albumName: song.album, duration: song.durationMs / 1000, instrumental: false, plainLyrics: 'x', syncedLyrics: null, ...song.lyrics }
    return json(url.pathname.includes('search') ? [rec] : rec)
  }
  if (url.hostname === 'api.spotify.com') {
    const up = 30 + Math.random() * 120
    const down = 30 + Math.random() * 120
    await wait(up)
    const s = read()
    const r = resolveAt(s)
    const item = (q) => ({ id: q.uri.split(':')[2], uri: q.uri, type: 'track', name: q.name, duration_ms: q.durationMs, artists: [{ name: q.artist }], album: { name: q.album, images: [] } })
    let body
    const path = url.pathname.replace('/v1', '')
    if (path === '/me') body = { id: 'qa', display_name: 'QA' }
    else if (path === '/me/player/queue') body = { queue: s.queue.slice(r.index + 1).map(item) }
    else if (path === '/me/player' && (init.method ?? 'GET') === 'GET') body = { is_playing: r.playing, progress_ms: Math.floor(r.pos), timestamp: Date.now(), item: item(r.song), device: { name: 'Phone' } }
    else if (path.startsWith('/me/player/')) {
      const a = path.split('/').pop()
      command(a, a === 'seek' ? Number(url.searchParams.get('position_ms')) : undefined)
      await wait(down)
      return new Response(null, { status: 204 })
    }
    await wait(down)
    return json(body)
  }
  throw new Error(`Blocked in QA: ${url.hostname}`)
}

require(process.env.QA_MAIN)
