import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Playhead } from './playhead.ts'

const at = (askedAt: number, answeredAt: number, positionMs: number, extra = {}) => ({ trackId: 'a', isPlaying: true, askedAt, answeredAt, positionMs, ...extra })

test('a slow answer does not move a well-known position', () => {
  const p = new Playhead()
  p.update(at(1000, 1004, 1002)) // the song started at 0
  // Read at 2005 but answered at 2300: naive midpoint timing would be off by almost 150ms.
  assert.ok(Math.abs(p.update(at(2000, 2300, 2005)) - 2300) <= 2)
})

test('a quick answer pins down a vague first one', () => {
  const p = new Playhead()
  p.update(at(1000, 1300, 1010))
  assert.ok(Math.abs(p.update(at(1500, 1504, 1502)) - 1504) <= 4)
})

test('seeks, new songs and pauses apply at once', () => {
  const p = new Playhead()
  p.update(at(1000, 1004, 1002))
  assert.ok(Math.abs(p.update(at(1100, 1104, 60002)) - 60004) <= 2)
  assert.ok(Math.abs(p.update(at(1200, 1204, 12, { trackId: 'b' })) - 14) <= 2)
  assert.equal(p.update(at(1300, 1304, 110, { trackId: 'b', isPlaying: false })), 110)
  assert.ok(Math.abs(p.update(at(9300, 9304, 112, { trackId: 'b' })) - 114) <= 2)
})

test('positions reported in whole seconds still give a smooth clock', () => {
  const p = new Playhead()
  for (let t = 300; t < 20000; t += 104) {
    const shown = p.update(at(t, t + 4, Math.floor(t / 1000) * 1000))
    if (t > 5000) assert.ok(Math.abs(shown - (t + 4)) < 110, `${shown - t} at ${t}`)
  }
})
