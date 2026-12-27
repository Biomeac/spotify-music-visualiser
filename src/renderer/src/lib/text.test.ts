import test from 'node:test'
import assert from 'node:assert/strict'
import { letters, typedPart } from './text.ts'
import { hash } from './hash.ts'

test('letters keeps emoji and accents whole', () => {
  assert.deepEqual(letters('a👩‍🚀e\u0301'), ['a', '👩‍🚀', 'e\u0301'])
})

test('letters never splits scripts whose letters join', () => {
  assert.deepEqual(letters('حبيبي'), ['حبيبي'])
})

test('typedPart types whole characters', () => {
  assert.equal(typedPart('hi👍', 0), '')
  assert.equal(typedPart('hi👍', 0.5), 'hi')
  assert.equal(typedPart('hi👍', 1), 'hi👍')
})

test('hash spreads neighbouring seeds evenly', () => {
  const buckets = new Array(10).fill(0)
  for (let i = 0; i < 1000; i++) buckets[Math.floor(hash('t12', i) * 10)]++
  assert.ok(Math.min(...buckets) > 60 && Math.max(...buckets) < 140, buckets.join())
})
