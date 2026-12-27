import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SongClock } from './songclock.ts'

const r = (positionMs: number, extra = {}) => ({ trackId: 'a', isPlaying: true, positionMs, durationMs: 200000, ...extra })

test('corrections settle within half a second and never run backwards', () => {
  for (const error of [-200, 200]) {
    const c = new SongClock()
    c.sync(r(10000 + error), 0)
    c.sync(r(10000), 0)
    let last = c.position(0)
    for (let t = 0; t <= 500; t += 16) {
      const p = c.position(t)
      assert.ok(p >= last)
      last = p
    }
    assert.ok(Math.abs(c.position(500) - 10500) < 2)
  }
})

test('seeking, pausing and changing song apply at once', () => {
  const c = new SongClock()
  c.sync(r(10000), 0)
  c.sync(r(4000), 100)
  assert.equal(c.position(100), 4000)
  c.sync(r(4050, { isPlaying: false }), 200)
  assert.equal(c.position(900), 4050)
  c.sync(r(0, { trackId: 'b' }), 1000)
  assert.equal(c.position(1100), 100)
})
