// Plays songs through the whole app (real main process, real UI in Chromium, pretend Spotify) and
// watches which word is lit on screen compared with which word is being sung.
//   node qa/sync/playback.mjs [--src <checkout, already built>] [--only text] [--jobs 4] [--json out.json]
import { fork } from 'node:child_process'
import { createReadStream, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { delimiter, extname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { openPlayer, resolveAt } from './fake/player.mjs'
import { scenarios } from './scenarios.mjs'
import { quantile } from './stats.mjs'

const { values: opt } = parseArgs({ options: {
  src: { type: 'string', default: resolve(import.meta.dirname, '../..') }, only: { type: 'string', default: '' },
  jobs: { type: 'string', default: '4' }, json: { type: 'string' }
} })
const { chromium } = createRequire(import.meta.url)('playwright')
const out = join(resolve(opt.src), 'out')
if (!existsSync(join(out, 'main/index.js'))) throw new Error(`Build the app first: no ${out}/main/index.js`)
const here = import.meta.dirname
/** A word may be lit this far from its moment before the screen counts as wrong. */
const TOLERANCE = 150

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }
const server = createServer((req, res) => {
  const file = join(out, 'renderer', new URL(req.url, 'http://x').pathname)
  if (!file.startsWith(join(out, 'renderer')) || !existsSync(file)) return res.writeHead(404).end()
  res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' })
  createReadStream(file).pipe(res)
}).listen(0, '127.0.0.1')
await new Promise((r) => server.once('listening', r))
const url = `http://127.0.0.1:${server.address().port}/index.html`
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

/** Runs inside the page: gives the UI its window.api and records what is lit after every frame. */
function inPage() {
  const subs = {}
  window.__emit = (channel, payload) => (subs[channel] ?? []).forEach((cb) => cb(payload))
  const on = (channel) => (cb) => {
    ;(subs[channel] ??= []).push(cb)
    return () => (subs[channel] = subs[channel].filter((f) => f !== cb))
  }
  const call = (name) => (...args) => window.__invoke(name, args)
  window.api = {
    init: call('init'), setSettings: call('settings:set'), login: call('auth:login'), logout: call('auth:logout'), search: call('spotify:search'),
    play: call('spotify:play'), prefetchLyrics: call('lyrics:prefetch'), control: call('spotify:control'), openExternal: call('open-external'),
    onPlayback: on('playback'), onLyrics: on('lyrics'), onSettings: on('settings'), onAuth: on('auth'), onError: on('error')
  }
  window.__samples = []
  const sample = () => {
    const rows = [...document.querySelectorAll('.lw')]
    const at = rows.findIndex((r) => r.querySelector('.line.active'))
    const words = at < 0 ? [] : [...rows[at].querySelectorAll('.w')]
    window.__samples.push({ now: Date.now(), rows: rows.length, line: at, text: words.map((w) => w.textContent).join('').trim(), lit: words.filter((w) => /sung|singing/.test(w.className)).length })
    requestAnimationFrame(() => setTimeout(sample))
  }
  requestAnimationFrame(sample)
}

function analyse(sc, samples, log, begin, events) {
  const songAt = (now) => {
    let s = log[0]
    for (const l of log) if (l.since <= now) s = l
    let { index, pos } = s
    let p = s.playing ? pos + Math.max(0, now - s.at) : pos
    while (p >= sc.queue[index].durationMs && index < sc.queue.length - 1) p -= sc.queue[index++].durationMs
    return { index, pos: p, moving: s.playing && now > s.at }
  }
  const flat = sc.queue.map((q) => q.truth.flatMap((l, line) => l.words.map((w, k) => ({ ...w, line, k }))))
  const wordAt = (index, ms) => flat[index].findLastIndex((w) => w.start * 1000 <= ms)

  const frames = samples.map((s) => {
    const real = songAt(s.now)
    const truth = sc.queue[real.index].truth
    let shown = -1 // number of the lit word in the song; -1 is none, null is text from the wrong song
    if (s.text) {
      let line = truth[s.line]?.text === s.text ? s.line : -1
      if (line < 0) line = truth.reduce((b, l, i) => (l.text === s.text && (b < 0 || Math.abs(l.words[0].start * 1000 - real.pos) < Math.abs(truth[b].words[0].start * 1000 - real.pos)) ? i : b), -1)
      shown = line < 0 ? null : flat[real.index].findIndex((w) => w.line === line) + s.lit - 1
    }
    const lo = wordAt(real.index, real.pos - TOLERANCE)
    const hi = wordAt(real.index, real.pos + TOLERANCE)
    return { ...s, ...real, shown, ok: shown !== null && shown >= lo && shown <= hi && (s.rows > 0 || hi < 0) }
  })

  if (sc.expectNoWords) return { words: 0, wrong: frames.some((f) => f.rows > 0) ? 100 : 0 }
  /** Time from `t` until the screen is right and stays right for 1.5s. */
  const settle = (t) => {
    const after = frames.filter((f) => f.now >= t)
    let from = null
    for (const f of after) {
      if (!f.ok) from = null
      else if (from === null) from = f.now
      else if (f.now - from >= 1500) return Math.round(from - t)
    }
    return null
  }
  const breaks = events.map((e) => ({ what: e.what, ms: settle(e.now) }))
  const busy = (now) => events.some((e) => now >= e.now && now < e.now + 1500)

  const errs = []
  let back = 0
  for (let i = 1; i < frames.length; i++) {
    const [a, b] = [frames[i - 1], frames[i]]
    if (b.now < begin + 2500 || a.index !== b.index || a.shown === null || b.shown === null || busy(b.now)) continue
    if (b.shown === a.shown + 1 && b.moving) errs.push(b.pos - flat[b.index][b.shown].start * 1000)
    if (b.shown < a.shown && b.pos >= a.pos) back++
  }
  const calm = frames.filter((f) => f.now > begin + 2500 && !busy(f.now))
  const abs = errs.map(Math.abs)
  return {
    words: errs.length, bias: Math.round(quantile(errs, 0.5)), typical: Math.round(quantile(abs, 0.5)), p90: Math.round(quantile(abs, 0.9)), worst: Math.round(Math.max(...abs)),
    wrong: Math.round((1000 * calm.filter((f) => !f.ok).length) / calm.length) / 10, back,
    settle: breaks.map((b) => `${b.what} ${b.ms === null ? 'never' : b.ms}`).join(', '),
    start: settle(begin), fps: Math.round((1000 * frames.length) / (frames.at(-1).now - frames[0].now)), errs
  }
}

async function runOne(browser, sc) {
  const file = join(mkdtempSync(join(tmpdir(), 'qa-player-')), 'player.json')
  const player = openPlayer(file)
  const env = {
    ...process.env, QA_PLAYER: file, QA_NODE: process.execPath, QA_MAIN: join(out, 'main/index.js'), PATH: join(here, 'fake/bin') + delimiter + process.env.PATH,
    QA_SCENARIO: JSON.stringify({ web: sc.web, queue: sc.queue.map(({ truth, ...q }) => q), settings: { style: 'glow', background: { kind: 'solid', grain: false } } })
  }
  const context = await browser.newContext({ viewport: { width: 1000, height: 700 } })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const begin = Date.now()
  const base = { index: 0, playing: true, pos: sc.startAt * 1000, at: begin, queue: sc.queue, startDelayMs: 80, eventMs: sc.eventMs ?? 4, autoplayAheadMs: sc.autoplayAheadMs, positionStepMs: sc.positionStepMs ?? 1 }
  player.write(base)
  // On "another device" the Mac's own Spotify is closed, so the app has to ask the Web API.
  const main = fork(join(here, 'fake/electron.cjs'), { env: sc.web ? { ...env, QA_LOCAL_CLOSED: '1' } : env })
  try {
    const pending = new Map()
    let id = 0
    main.on('message', (m) => {
      if (m.channel) page.evaluate(([c, p]) => window.__emit?.(c, p), [m.channel, m.payload]).catch(() => {})
      else if (m.error) pending.get(m.id)?.reject(new Error(m.error))
      else pending.get(m.id)?.resolve(m.result)
    })
    await page.exposeFunction('__invoke', (name, args) => new Promise((res, reject) => {
      pending.set(++id, { resolve: res, reject })
      main.send({ id, name, args })
    }))
    await page.addInitScript(inPage)
    await page.goto(url)
    const events = []
    for (const st of sc.steps) {
      await wait(begin + st.at * 1000 - Date.now())
      const at = resolveAt(player.read()).pos
      const to = st.to !== undefined ? st.to * 1000 : at + (st.by ?? 0) * 1000
      const kind = st.app ?? st.spotify
      events.push({ now: Date.now(), what: kind })
      if (st.app) await page.evaluate(([a, p]) => window.api.control(a, p), [kind, to])
      else player.command(kind, to)
    }
    await wait(begin + sc.seconds * 1000 - Date.now())
    const samples = await page.evaluate(() => window.__samples)
    const log = readFileSync(`${file}.log`, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    if (sc.queue.length > 1 && sc.queue[0].durationMs < (sc.startAt + sc.seconds) * 1000) events.push({ now: begin + sc.queue[0].durationMs - sc.startAt * 1000, what: 'next song' })
    return { scenario: sc.name, ...analyse(sc, samples, log, begin, events), ...(sc.staysPaused && { unpaused: log.at(-1).playing }), errors }
  } finally {
    main.kill()
    await context.close()
  }
}

const browser = await chromium.launch()
const todo = scenarios.filter((s) => s.name.toLowerCase().includes(opt.only.toLowerCase()))
const results = []
await Promise.all(Array.from({ length: Number(opt.jobs) }, async () => {
  for (let sc; (sc = todo.shift()); ) {
    const r = await runOne(browser, sc).catch((e) => ({ scenario: sc.name, crashed: e.message.split('\n')[0].slice(0, 160) }))
    results[scenarios.indexOf(sc)] = r
    console.error(`done: ${sc.name}${r.crashed ? ` (crashed: ${r.crashed})` : ''}`)
  }
}))
await browser.close()
server.close()
const rows = results.filter(Boolean)
console.log('Word lit on screen minus word sung, in ms (minus = early). "wrong" = % of time the lit word is over 150 ms off,')
console.log('"back" = times the highlight jumped backwards, "settle" = ms until right again after each action, "start" = ms from launch.')
console.table(Object.fromEntries(rows.map(({ scenario, errs, errors, ...r }) => [scenario, r])))
for (const r of rows) if (r.errors?.length) console.log(`${r.scenario}: page errors: ${[...new Set(r.errors)].join('; ')}`)
if (opt.json) writeFileSync(opt.json, JSON.stringify(rows, null, 2))
