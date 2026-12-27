/*
 * A clock that runs at real time between Spotify's readings. Small corrections are blended in over a
 * fraction of a second and never run the song backwards; big ones (seek, new song, pause) apply at once.
 */

const SNAP_MS = 300
const BLEND_MS = 80

export interface ClockReading {
  trackId: string | null
  isPlaying: boolean
  /** Position right now, in ms. */
  positionMs: number
  durationMs: number
}

export class SongClock {
  private base = 0
  private at = 0
  /** How far the shown position was from the true one at `at`; fades to zero. */
  private error = 0
  private floor = 0
  private playing = false
  private duration = Infinity
  private trackId: string | null = null

  sync(r: ClockReading, now: number) {
    const error = this.position(now) - r.positionMs
    const snap = r.trackId !== this.trackId || r.isPlaying !== this.playing || !r.isPlaying || Math.abs(error) > SNAP_MS
    this.error = snap ? 0 : error
    this.floor = snap ? 0 : this.floor
    this.base = r.positionMs
    this.at = now
    this.playing = r.isPlaying
    this.duration = r.durationMs
    this.trackId = r.trackId
  }

  /** Song position in ms at `now` (performance.now()). */
  position(now: number): number {
    const elapsed = Math.max(0, now - this.at)
    const p = this.playing ? this.base + elapsed + this.error * Math.exp(-elapsed / BLEND_MS) : this.base
    this.floor = Math.max(this.floor, Math.min(Math.max(0, p), this.duration))
    return this.floor
  }
}
