import { useEffect, useRef, useState } from 'react'
import type { PlaybackState } from '../../../shared'
import { activeLineIndex, type Line } from './lrc'
import { SongClock } from './songclock'

/*
 * The song clock every lyric style reads from. The main process works out where Spotify is (see
 * main/playhead.ts); this keeps time between its updates.
 */
const clock = new SongClock()
let offsetMs = 0

export function syncClock(p: PlaybackState) {
  clock.sync(
    {
      trackId: p.track?.id ?? null,
      isPlaying: p.isPlaying,
      // Its reading plus the time since it was taken.
      positionMs: p.progressMs + (p.isPlaying ? Date.now() - p.sampledAt : 0),
      durationMs: p.track?.durationMs ?? Infinity
    },
    performance.now()
  )
}

export function setClockOffset(ms: number) {
  offsetMs = ms
}

// Highlights land a touch early to cover screen refresh and the first frames of each transition.
const VISUAL_LEAD_MS = 60

/** What is being heard right now, in seconds, including the user's timing offset. */
export function heardTime(): number {
  return (songPositionMs() + offsetMs) / 1000
}

/** The time to draw lyrics for: what is being heard, plus the small visual lead. */
export function songTime(): number {
  return heardTime() + VISUAL_LEAD_MS / 1000
}

/** Raw position in ms (no offsets), for the progress bar and seeking. */
export function songPositionMs(): number {
  return clock.position(performance.now())
}

/** Re-renders every animation frame with the current song time. Use only in components that animate. */
export function useSongTime(): number {
  const [t, setT] = useState(songTime)
  useEffect(() => {
    let raf = 0
    const tick = () => {
      setT(songTime())
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [])
  return t
}

/** The active lyric line, re-rendering only when it changes. */
export function useActiveLine(lines: Line[]): number {
  const [idx, setIdx] = useState(-1)
  const linesRef = useRef(lines)
  linesRef.current = lines
  useEffect(() => {
    let raf = 0
    const tick = () => {
      const i = activeLineIndex(linesRef.current, songTime())
      setIdx((prev) => (prev === i ? prev : i))
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [])
  return idx
}
