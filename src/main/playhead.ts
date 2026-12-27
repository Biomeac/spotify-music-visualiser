/*
 * Works out exactly where the song is from Spotify's readings.
 *
 * Every reading is "the position was P at some moment between ASKED and ANSWERED". That is a hard bound:
 * if Spotify takes 5ms to answer we know the position to 5ms, if it takes 300ms we only know it to 300ms.
 * So the estimate only moves when a reading proves it wrong, and only as far as that reading requires.
 * Slow answers (a busy Mac, a slow network) can't push the lyrics around, and one quick answer is enough
 * to pin the position down.
 */

export interface Reading {
  trackId: string | null
  isPlaying: boolean
  /** Position Spotify reported, in ms. */
  positionMs: number
  /** Date.now() just before asking and just after the answer. */
  askedAt: number
  answeredAt: number
}

/** Contradicting the estimate by more than this means a real jump (seek, stall), not reading noise. */
const JUMP_MS = 80

export class Playhead {
  private trackId: string | null = null
  private isPlaying = false
  /** Date.now() at which the song would have been at 0:00. Constant while it plays normally. */
  private origin: number | null = null

  /** If the player only updates its position in steps (say once a second), how big they are. */
  private step = 0
  private stepsSeen = 0
  private repeats = 0
  private lastPosition = -1

  /** Forget the past, e.g. after sending Spotify a command. */
  reset() {
    this.origin = null
  }

  /** Takes a reading and returns the best estimate of the position at `answeredAt`. */
  update(r: Reading): number {
    const continues = this.origin !== null && r.isPlaying && this.isPlaying && r.trackId === this.trackId
    this.trackId = r.trackId
    this.isPlaying = r.isPlaying
    if (!r.isPlaying) {
      this.origin = null
      return r.positionMs
    }
    this.watchSteps(r.positionMs)
    const stepped = this.stepsSeen >= 3
    // With steps, the song may be up to one step further than reported.
    const earliest = r.askedAt - r.positionMs - (stepped ? this.step : 0)
    const latest = r.answeredAt - r.positionMs
    const off = continues ? Math.max(earliest - this.origin!, this.origin! - latest, 0) : Infinity
    this.origin = off > (stepped ? this.step / 2 : JUMP_MS) ? (earliest + latest) / 2 : Math.min(latest, Math.max(earliest, this.origin!))
    return Math.max(0, r.answeredAt - this.origin)
  }

  /** The same position several times, then a jump, again and again: the player reports in steps. */
  private watchSteps(positionMs: number) {
    if (positionMs === this.lastPosition) {
      this.repeats++
      return
    }
    const moved = positionMs - this.lastPosition
    if (this.lastPosition >= 0 && this.repeats && moved > 0 && moved < 2000) {
      this.step = this.stepsSeen ? Math.min(this.step, moved) : moved
      this.stepsSeen++
    } else this.stepsSeen = 0
    this.repeats = 0
    this.lastPosition = positionMs
  }
}
