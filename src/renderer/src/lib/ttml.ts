// Reads word-timed lyrics (TTML, the format Apple Music uses) into timed lines. No DOM needed, so it also runs in the main process.
import type { TimedLine, TimedPart } from '../../../shared'

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const decode = (s: string) =>
  s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (all, e: string) => {
    if (e[0] !== '#') return ENTITIES[e] ?? all
    const code = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1))
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all
  })

/** "1:02:03.4", "02:03.456" or "3.4s" → seconds. */
function toSec(v: string | undefined): number | null {
  if (!v) return null
  const n = v.replace(/s$/, '').split(':').reduce((acc, p) => acc * 60 + Number(p), 0)
  return Number.isFinite(n) ? n : null
}

const attr = (attrs: string, name: string) => new RegExp(`(?:^|\\s)${name}\\s*=\\s*["']([^"']*)["']`).exec(attrs)?.[1]

/** Word-timed lines, or null when the file only has line timings. */
export function parseTtml(xml: string): TimedLine[] | null {
  const lines: TimedLine[] = []
  for (const p of xml.matchAll(/<p\b([^>]*)>([\s\S]*?)<\/p>/g)) {
    const main: TimedPart[] = []
    const backing: TimedPart[] = []
    // Open <span>s, innermost last. Translations and romanisations are skipped, backing vocals kept apart.
    const open: { role?: string; start: number | null; end: number | null }[] = []
    for (const [token, close, attrs] of p[2].matchAll(/<(\/?)[\w:]+([^>]*)>|[^<]+/g)) {
      if (token[0] === '<') {
        if (close) open.pop()
        else if (!token.endsWith('/>')) open.push({ role: attr(attrs, 'ttm:role'), start: toSec(attr(attrs, 'begin')), end: toSec(attr(attrs, 'end')) })
        continue
      }
      if (open.some((s) => s.role && s.role !== 'x-bg')) continue
      const out = open.some((s) => s.role === 'x-bg') ? backing : main
      const span = open[open.length - 1]
      const text = decode(token)
      if (span && !span.role && span.start !== null && span.end !== null && text.trim()) {
        // A few files have a stray 0 in the middle of a line: carry on from the previous word instead.
        const prev = out[out.length - 1]
        const start = prev && span.start < prev.start ? prev.end : span.start
        out.push({ text, start, end: Math.max(start, span.end) })
      }
      else if (out.length && /^\s+$/.test(text)) out[out.length - 1].text += ' '
    }
    // Backing vocals overlap the lead, so they only show when they are the whole line.
    const parts = main.length ? main : backing
    if (parts.length) lines.push({ start: parts[0].start, end: parts[parts.length - 1].end, parts })
  }
  const timed = lines.some((l) => l.parts.length > 1)
  return timed ? lines.sort((a, b) => a.start - b.start) : null
}
