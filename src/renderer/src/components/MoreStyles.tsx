import { useLayoutEffect, useRef, type CSSProperties } from 'react'
import type { Track } from '../../../shared'
import { activeLineIndex, wordProgress, type Line } from '../lib/lrc'
import { hash } from '../lib/hash'
import { letters } from '../lib/text'
import { useFit } from '../lib/useFit'

interface Props {
  lines: Line[]
  t: number
  track?: Track | null
}

const nextText = (lines: Line[], from: number) => lines.slice(from + 1).find((l) => l.text)
const prevText = (lines: Line[], from: number) => lines.slice(0, Math.max(0, from)).reverse().find((l) => l.text)
const tc = (s: number) => {
  const m = Math.floor(s / 60)
  const sec = Math.floor(s % 60)
  const f = Math.floor((s % 1) * 24)
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}:${String(f).padStart(2, '0')}`
}

/* ---------------- Poster: Swiss editorial type, one stacked word per row ---------------- */
export function PosterLyrics({ lines, t, track }: Props) {
  const active = activeLineIndex(lines, t)
  const line = lines[active]
  const fitRef = useFit<HTMLDivElement>([active, lines], { width: true })
  const sungCount = lines.filter((l) => l.text).length
  const number = lines.slice(0, active + 1).filter((l) => l.text).length
  const words = line?.text ? line.words : []
  const longest = Math.max(4, ...words.map((w) => w.text.length))
  const rows = Math.max(1, words.length)
  const size = `min(${Math.min(22, 70 / rows)}vh, ${Math.min(16, 130 / longest)}vw)`
  return (
    <div className="lyrics style-poster">
      <div className="poster-meta top">
        <span>
          Nº {String(number).padStart(2, '0')} / {String(sungCount).padStart(2, '0')}
        </span>
        <span>{track?.artists}</span>
      </div>
      <div className="poster-words" ref={fitRef} key={active} style={{ fontSize: `calc(${size} * var(--scale) * var(--fit, 1))` }}>
        {words.length ? (
          words.map((w, i) => {
            const p = wordProgress(w, t)
            return (
              <div key={i} className={`pw ${p >= 1 ? 'sung' : p > 0 ? 'now' : ''} ${i % 3 === 1 ? 'serif' : ''}`} style={{ '--p': p, '--i': i } as CSSProperties}>
                <span className="outline">{w.text}</span>
                <span className="fill">{w.text}</span>
              </div>
            )
          })
        ) : (
          <div className="pw rest">—</div>
        )}
      </div>
      <div className="poster-meta bottom">
        <span>{track?.name}</span>
        <span className="mono">{tc(Math.max(0, t))}</span>
      </div>
    </div>
  )
}

/* ---------------- Vinyl: a spinning record with the line wrapped around it ---------------- */
function ArcText({ line, t, id, d, size, dim }: { line: Line; t: number; id: string; d: string; size: number; dim?: boolean }) {
  // Text longer than its path is silently cut at both ends, so shrink it until it fits.
  const textRef = useRef<SVGTextElement>(null)
  useLayoutEffect(() => {
    const el = textRef.current
    const path = el?.previousElementSibling as SVGPathElement | null
    if (!el || !path) return
    el.style.fontSize = `${size}px`
    const over = el.getComputedTextLength() / (path.getTotalLength() * 0.97)
    if (over > 1) el.style.fontSize = `${size / over}px`
  }, [line, size])
  return (
    <>
      <path id={id} d={d} fill="none" />
      <text ref={textRef} className={`arc-text ${dim ? 'dim' : ''}`}>
        <textPath href={`#${id}`} startOffset="50%" textAnchor="middle">
          {line.words.map((w, i) => {
            const p = dim ? 0 : wordProgress(w, t)
            return (
              <tspan key={i} className={p >= 1 ? 'sung' : p > 0 ? 'now' : ''}>
                {w.text + (i < line.words.length - 1 ? ' ' : '')}
              </tspan>
            )
          })}
        </textPath>
      </text>
    </>
  )
}

export function VinylLyrics({ lines, t, track }: Props) {
  const active = activeLineIndex(lines, t)
  const line = lines[active]
  const next = nextText(lines, active)
  const arc = Math.PI * 395
  const fit = (l: Line, max: number) => Math.max(26, Math.min(max, arc / (l.text.length * 0.56)))
  return (
    <div className="lyrics style-vinyl">
      <svg viewBox="0 0 1000 1000" className="vinyl-svg">
        <defs>
          <clipPath id="label">
            <circle cx="500" cy="500" r="118" />
          </clipPath>
          <radialGradient id="grooves" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#111" />
            <stop offset="100%" stopColor="#050505" />
          </radialGradient>
          <radialGradient id="disc-shadow" cx="50%" cy="50%" r="50%">
            <stop offset="72%" stopColor="#000" stopOpacity=".6" />
            <stop offset="100%" stopColor="#000" stopOpacity="0" />
          </radialGradient>
        </defs>
        {/* Drawn once under the record: a filter on the spinning part is redrawn every frame and turns with it. */}
        <circle cx="500" cy="530" r="380" fill="url(#disc-shadow)" />
        <g className="disc">
          <circle cx="500" cy="500" r="300" fill="url(#grooves)" />
          {Array.from({ length: 26 }, (_, i) => (
            <circle key={i} cx="500" cy="500" r={130 + i * 6.4} fill="none" stroke="rgba(255,255,255,.045)" strokeWidth="1" />
          ))}
          <path d="M 500 200 A 300 300 0 0 1 760 350" stroke="rgba(255,255,255,.14)" strokeWidth="30" fill="none" className="sheen" />
          {track?.artUrl ? (
            <image href={track.artUrl} x="382" y="382" width="236" height="236" clipPath="url(#label)" preserveAspectRatio="xMidYMid slice" />
          ) : (
            <circle cx="500" cy="500" r="118" fill="var(--accent)" />
          )}
          <circle cx="500" cy="500" r="9" fill="#000" />
        </g>
        <g className="tonearm">
          <circle cx="840" cy="170" r="26" fill="#2a2a2e" stroke="#555" />
          <path d="M 840 170 L 800 520 L 720 600" stroke="#b9b9be" strokeWidth="9" strokeLinecap="round" fill="none" />
          <rect x="690" y="585" width="50" height="26" rx="5" fill="#d8d8dc" transform="rotate(-40 715 598)" />
        </g>
        {line?.text && <ArcText key={active} line={line} t={t} id="arcTop" d="M 105 500 A 395 395 0 0 1 895 500" size={fit(line, 74)} />}
        {next && <ArcText key={`n${active}`} line={next} t={t} id="arcBottom" d="M 85 500 A 415 415 0 0 0 915 500" size={fit(next, 40) * 0.8} dim />}
      </svg>
    </div>
  )
}

/* ---------------- Glitch: RGB-split, sliced type that corrupts as each word hits ---------------- */
export function GlitchLyrics({ lines, t }: Props) {
  const active = activeLineIndex(lines, t)
  const line = lines[active]
  const next = nextText(lines, active)
  const fitRef = useFit<HTMLDivElement>([active, lines])
  return (
    <div className="lyrics style-glitch" ref={fitRef}>
      <div className="scanlines" />
      <div className="glitch-line" dir="auto" key={active}>
        {line?.text
          ? line.words.map((w, i) => {
              const p = wordProgress(w, t)
              return (
                <span key={i} className={`gw ${p >= 1 ? 'sung' : p > 0 ? 'now' : ''}`} data-text={w.text} style={{ '--g': hash(w.text, i) } as CSSProperties}>
                  {w.text}
                </span>
              )
            })
          : <span className="gw sung blink">▮</span>}
      </div>
      {next && <div className="glitch-next">&gt; <bdi>{next.text}</bdi></div>}
    </div>
  )
}

/* ---------------- Cinema: letterboxed film with subtitles ---------------- */
export function CinemaLyrics({ lines, t, track }: Props) {
  const active = activeLineIndex(lines, t)
  const line = lines[active]
  const prev = prevText(lines, active)
  return (
    <div className="lyrics style-cinema">
      <div className="bar top">
        <span>{track?.artists?.toUpperCase()}</span>
        <span>“{track?.name}”</span>
      </div>
      <div className="frame">
        <div className="subs">
          {prev && t - (line?.start ?? 0) < 0.5 && <div className="sub-line prev" dir="auto">{prev.text}</div>}
          {line?.text && (
            <div className="sub-line" dir="auto" key={active}>
              {line.words.map((w, i) => {
                const p = wordProgress(w, t)
                return (
                  <span key={i} className={p > 0 ? 'on' : ''}>
                    {w.text}
                    {i < line.words.length - 1 ? ' ' : ''}
                  </span>
                )
              })}
            </div>
          )}
        </div>
      </div>
      <div className="bar bottom">
        <span className="mono">{tc(Math.max(0, t))}</span>
        <span>SUBTITLES · EN</span>
      </div>
    </div>
  )
}

/* ---------------- Wave: letters ride a travelling wave that swells around the sung word ---------------- */
export function WaveLyrics({ lines, t }: Props) {
  const active = activeLineIndex(lines, t)
  const line = lines[active]
  const next = nextText(lines, active)
  const fitRef = useFit<HTMLDivElement>([active, lines])
  let k = 0
  return (
    <div className="lyrics style-wave" ref={fitRef}>
      <div className="wave-line" dir="auto" key={active}>
        {line?.text
          ? line.words.map((w, i) => {
              const p = wordProgress(w, t)
              const near = p > 0 && p < 1 ? 1 : p >= 1 ? 0.35 : 0.2
              return (
                <span key={i} className={`ww ${p >= 1 ? 'sung' : p > 0 ? 'now' : ''}`}>
                  {letters(w.text).map((ch, j, all) => {
                    const idx = k++
                    const lit = p * all.length > j
                    const y = Math.sin(t * 4.2 - idx * 0.42) * 0.16 * near
                    return (
                      <span key={j} className={`wl ${lit ? 'lit' : ''}`} style={{ transform: `translateY(${y}em) rotate(${y * 30}deg)` }}>
                        {ch}
                      </span>
                    )
                  })}
                </span>
              )
            })
          : '♪'}
      </div>
      {next && <div className="wave-next" dir="auto">{next.text}</div>}
    </div>
  )
}
