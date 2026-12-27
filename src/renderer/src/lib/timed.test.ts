import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseTtml } from './ttml.ts'
import { bestLyricsfile, lineDistance, parseLyricsfile } from '../../../main/timed.ts'

test('TTML: word times, spaces, backing vocals and translations', () => {
  const lines = parseTtml(
    '<tt><body><div><p begin="00:01.000" end="00:03.000"><span begin="00:01.000" end="00:01.500">Rock</span> ' +
      '<span begin="1.5s" end="2s">&amp;</span> <span begin="00:02.000" end="00:03.000">roll</span>' +
      '<span ttm:role="x-bg" begin="2" end="3"><span begin="2" end="3">(ooh)</span></span><span ttm:role="x-translation">摇滚</span></p></div></body></tt>'
  )
  assert.deepEqual(lines, [
    { start: 1, end: 3, parts: [{ text: 'Rock ', start: 1, end: 1.5 }, { text: '& ', start: 1.5, end: 2 }, { text: 'roll', start: 2, end: 3 }] }
  ])
  assert.equal(parseTtml('<tt><body><p begin="1" end="2">Only line times</p></body></tt>'), null)
})

test('Lyricsfile: word times, and null without them', () => {
  const file = (words: string) => `version: '1.0'\nlines:\n  - text: 'The club'\n    start_ms: 1000\n    end_ms: 3000\n${words}`
  assert.deepEqual(parseLyricsfile(file("    words:\n      - text: 'The '\n        start_ms: 1000\n      - text: 'club'\n        start_ms: 1500\n")), [
    { start: 1, end: 3, parts: [{ text: 'The ', start: 1, end: 1.5 }, { text: 'club', start: 1.5, end: 3 }] }
  ])
  assert.equal(parseLyricsfile(file('')), null)
  assert.equal(parseLyricsfile('words: ['), null)
})

test('line distance tells versions of a song apart', () => {
  const timed = [1, 5, 9, 13, 17].map((start, i) => ({ start, end: start + 2, parts: [{ text: `Line ${i}`, start, end: start + 2 }] }))
  const lrc = (shift: number) => timed.map((l, i) => `[00:${String(l.start + shift).padStart(2, '0')}.00]line ${i}!`).join('\n')
  assert.equal(lineDistance(timed, lrc(0)), 0)
  assert.equal(lineDistance(timed, lrc(3)), 3)
  assert.equal(lineDistance(timed, '[00:01.00]something else'), null)
})

test('picks the believable upload and refuses broken word times', () => {
  // Five lines of four words; `at` places each word within its 2-second line.
  const file = (at: number[]) =>
    'lines:\n' +
    [0, 1, 2, 3, 4]
      .map((n) => `  - text: line number is ${n}\n    start_ms: ${n * 4000}\n    end_ms: ${n * 4000 + 2000}\n    words:\n` + ['line ', 'number ', 'is ', String(n)].map((w, i) => `      - text: '${w}'\n        start_ms: ${n * 4000 + at[i]}\n`).join(''))
      .join('')
  const good = file([0, 400, 1100, 1400])
  const crammed = file([0, 20, 40, 60])
  const lrc = [0, 4, 8, 12, 16].map((t, n) => `[00:${String(t).padStart(2, '0')}.00]Line number is ${n}`).join('\n')
  assert.equal(bestLyricsfile([crammed, null, good], lrc)?.[0].parts[1].start, 0.4)
  assert.equal(bestLyricsfile([crammed], lrc), null)
  assert.equal(bestLyricsfile([good], lrc.replace(/00:/g, '01:')), null)
})
