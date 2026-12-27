import { audio } from '../lib/audio'
import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react'
import type { BackgroundSettings } from '../../../shared'
import { DITHER, FLUID, LAVA, NEBULA, PULSE, SYNTH, TUNNEL } from '../lib/shaders'

interface Props {
  bg: BackgroundSettings
  colors: [string, string, string]
  artUrl: string | null
  /** Changes every time a new lyric line starts. */
  beat: number
  playing: boolean
}

const GRAIN =
  "url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='220' height='220'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='.85' numOctaves='3' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 .55 0'/></filter><rect width='100%' height='100%' filter='url(%23n)'/></svg>\")"

const hexToRgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

/** Shared animation loop for the canvas backgrounds. Reads live values from refs so it never restarts. */
function useCanvas(
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number, dt: number, time: number) => void,
  deps: { speed: number; playing: boolean }
) {
  const ref = useRef<HTMLCanvasElement>(null)
  const drawRef = useRef(draw)
  drawRef.current = draw
  const live = useRef(deps)
  live.current = deps
  useEffect(() => {
    const canvas = ref.current!
    const ctx = canvas.getContext('2d')!
    let raf = 0
    let last = performance.now()
    let time = 0
    const frame = (now: number) => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const w = canvas.clientWidth
      const h = canvas.clientHeight
      // Whole pixels: a fraction never matches, which would clear and rebuild the canvas every frame.
      const pw = Math.round(w * dpr)
      const ph = Math.round(h * dpr)
      if (canvas.width !== pw || canvas.height !== ph) {
        canvas.width = pw
        canvas.height = ph
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      const dt = Math.min(0.05, (now - last) / 1000) * live.current.speed * (live.current.playing ? 1 : 0.35)
      last = now
      time += dt
      drawRef.current(ctx, w, h, dt, time)
      raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(raf)
  }, [])
  return ref
}

interface Particle {
  x: number
  y: number
  vx: number
  vy: number
  r: number
  c: number
  tw: number
}

function Particles({ colors, beat, speed, playing, reactive }: { colors: string[]; beat: number; speed: number; playing: boolean; reactive: boolean }) {
  const parts = useRef<Particle[]>([])
  const kick = useRef(0)
  useEffect(() => {
    if (reactive) kick.current = 1
  }, [beat, reactive])
  const ref = useCanvas(
    (ctx, w, h, dt, time) => {
      if (parts.current.length === 0)
        parts.current = Array.from({ length: Math.round((w * h) / 9000) + 40 }, () => ({
          x: Math.random() * w,
          y: Math.random() * h,
          vx: (Math.random() - 0.5) * 20,
          vy: (Math.random() - 0.5) * 20 - 6,
          r: Math.random() * 2.2 + 0.6,
          c: Math.floor(Math.random() * 3),
          tw: Math.random() * Math.PI * 2
        }))
      const k = Math.max(kick.current, audio.active ? audio.beat * 0.9 + audio.bass * 0.25 : 0)
      kick.current *= Math.pow(0.04, dt || 0.016)
      ctx.clearRect(0, 0, w, h)
      // Soft colour wash behind the particles.
      colors.forEach((c, i) => {
        const x = w * (0.2 + 0.6 * ((Math.sin(time * 0.13 + i * 2.1) + 1) / 2))
        const y = h * (0.25 + 0.5 * ((Math.cos(time * 0.11 + i * 1.7) + 1) / 2))
        const g = ctx.createRadialGradient(x, y, 0, x, y, Math.max(w, h) * 0.55)
        g.addColorStop(0, c + '55')
        g.addColorStop(1, c + '00')
        ctx.fillStyle = g
        ctx.fillRect(0, 0, w, h)
      })
      ctx.globalCompositeOperation = 'lighter'
      const cx = w / 2
      const cy = h / 2
      const ps = parts.current
      for (const p of ps) {
        if (k > 0.02) {
          const dx = p.x - cx
          const dy = p.y - cy
          const d = Math.hypot(dx, dy) || 1
          p.vx += (dx / d) * k * 90 * dt * 60 * 0.016
          p.vy += (dy / d) * k * 90 * dt * 60 * 0.016
        }
        p.vx *= 1 - 0.6 * dt
        p.vy *= 1 - 0.6 * dt
        p.vx += (Math.random() - 0.5) * 8 * dt
        p.vy += (Math.random() - 0.5) * 8 * dt - 2 * dt
        p.x += p.vx * dt * 3
        p.y += p.vy * dt * 3
        if (p.x < -10) p.x = w + 10
        if (p.x > w + 10) p.x = -10
        if (p.y < -10) p.y = h + 10
        if (p.y > h + 10) p.y = -10
        p.tw += dt * 3
        const a = 0.35 + 0.35 * Math.sin(p.tw) + k * 0.3
        const [r, g, b] = hexToRgb(colors[p.c])
        const rad = p.r * (1 + k * 0.8) * 4
        const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, rad)
        grad.addColorStop(0, `rgba(255,255,255,${a})`)
        grad.addColorStop(0.25, `rgba(${r},${g},${b},${a * 0.8})`)
        grad.addColorStop(1, `rgba(${r},${g},${b},0)`)
        ctx.fillStyle = grad
        ctx.beginPath()
        ctx.arc(p.x, p.y, rad, 0, Math.PI * 2)
        ctx.fill()
      }
      // Constellation lines between near neighbours.
      ctx.lineWidth = 0.6
      for (let i = 0; i < ps.length; i += 2)
        for (let j = i + 1; j < ps.length; j += 3) {
          const d = Math.hypot(ps[i].x - ps[j].x, ps[i].y - ps[j].y)
          if (d < 110) {
            ctx.strokeStyle = `rgba(255,255,255,${(1 - d / 110) * 0.12})`
            ctx.beginPath()
            ctx.moveTo(ps[i].x, ps[i].y)
            ctx.lineTo(ps[j].x, ps[j].y)
            ctx.stroke()
          }
        }
      ctx.globalCompositeOperation = 'source-over'
    },
    { speed, playing }
  )
  return <canvas ref={ref} className="bg-canvas" />
}

function Waves({ colors, beat, speed, playing, reactive }: { colors: string[]; beat: number; speed: number; playing: boolean; reactive: boolean }) {
  const kick = useRef(0)
  useEffect(() => {
    if (reactive) kick.current = 1
  }, [beat, reactive])
  const ref = useCanvas(
    (ctx, w, h, dt, time) => {
      const k = Math.max(kick.current, audio.active ? audio.beat * 0.9 + audio.bass * 0.25 : 0)
      kick.current *= Math.pow(0.08, dt || 0.016)
      ctx.clearRect(0, 0, w, h)
      ctx.globalCompositeOperation = 'lighter'
      const layers = 9
      for (let i = 0; i < layers; i++) {
        const c = colors[i % 3]
        const [r, g, b] = hexToRgb(c)
        const base = h * (0.35 + (i / layers) * 0.45)
        const amp = h * (0.06 + 0.05 * Math.sin(time * 0.3 + i)) * (1 + k * 0.9)
        const freq = 1.2 + (i % 4) * 0.35
        const phase = time * (0.5 + i * 0.07) + i * 1.3
        const grad = ctx.createLinearGradient(0, base - amp, 0, h)
        grad.addColorStop(0, `rgba(${r},${g},${b},${0.22 + k * 0.1})`)
        grad.addColorStop(1, `rgba(${r},${g},${b},0)`)
        ctx.fillStyle = grad
        ctx.beginPath()
        ctx.moveTo(0, h)
        for (let x = 0; x <= w + 8; x += 8) {
          const nx = x / w
          const y =
            base +
            Math.sin(nx * Math.PI * 2 * freq + phase) * amp +
            Math.sin(nx * Math.PI * 5.3 - phase * 1.6) * amp * 0.25
          ctx.lineTo(x, y)
        }
        ctx.lineTo(w, h)
        ctx.closePath()
        ctx.fill()
        // Bright edge on each ribbon.
        ctx.strokeStyle = `rgba(${Math.min(255, r + 80)},${Math.min(255, g + 80)},${Math.min(255, b + 80)},${0.18 + k * 0.25})`
        ctx.lineWidth = 1.2
        ctx.beginPath()
        for (let x = 0; x <= w + 8; x += 8) {
          const nx = x / w
          const y = base + Math.sin(nx * Math.PI * 2 * freq + phase) * amp + Math.sin(nx * Math.PI * 5.3 - phase * 1.6) * amp * 0.25
          if (x === 0) ctx.moveTo(x, y)
          else ctx.lineTo(x, y)
        }
        ctx.stroke()
      }
      ctx.globalCompositeOperation = 'source-over'
    },
    { speed, playing }
  )
  return <canvas ref={ref} className="bg-canvas" />
}


const VERT = 'attribute vec2 a; void main() { gl_Position = vec4(a, 0.0, 1.0); }'

/** Full-screen fragment shader with the palette and a lyric-line pulse. Renders at reduced resolution for speed. */
function ShaderBG({ frag, colors, beat, speed, playing, reactive, scale = 0.5 }: { frag: string; colors: string[]; beat: number; speed: number; playing: boolean; reactive: boolean; scale?: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const live = useRef({ colors, speed, playing })
  live.current = { colors, speed, playing }
  const kick = useRef(0)
  useEffect(() => {
    if (reactive) kick.current = 1
  }, [beat, reactive])
  useEffect(() => {
    const canvas = ref.current!
    const gl = canvas.getContext('webgl', { antialias: false, premultipliedAlpha: false })
    if (!gl) return
    const compile = (type: number, src: string) => {
      const sh = gl.createShader(type)!
      gl.shaderSource(sh, src)
      gl.compileShader(sh)
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(sh))
      return sh
    }
    let u: Record<string, WebGLUniformLocation | null> = {}
    const build = () => {
      const prog = gl.createProgram()!
      gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT))
      gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, frag))
      gl.linkProgram(prog)
      gl.useProgram(prog)
      const buf = gl.createBuffer()
      gl.bindBuffer(gl.ARRAY_BUFFER, buf)
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
      const loc = gl.getAttribLocation(prog, 'a')
      gl.enableVertexAttribArray(loc)
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0)
      gl.viewport(0, 0, canvas.width, canvas.height)
      u = Object.fromEntries(['time', 'res', 'c1', 'c2', 'c3', 'pulse', 'bass', 'mid', 'high', 'beatAge'].map((n) => [n, gl.getUniformLocation(prog, `u_${n}`)]))
    }
    build()
    let seenBeats = audio.beats
    let lastBeatAt = -10
    let lastKick = 0
    let raf = 0
    // The graphics card can drop everything (sleep, switching GPUs). Rebuild when it comes back.
    const onLost = (e: Event) => {
      e.preventDefault()
      cancelAnimationFrame(raf)
    }
    const onRestored = () => {
      build()
      raf = requestAnimationFrame(frame)
    }
    canvas.addEventListener('webglcontextlost', onLost)
    canvas.addEventListener('webglcontextrestored', onRestored)
    // Colours ease towards the new palette when the song changes.
    const cur = live.current.colors.map(hexToRgb).map((c) => c.map((v) => v / 255))
    let last = performance.now()
    let time = Math.random() * 100
    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      const L = live.current
      // With live music, motion speeds up when the song gets louder.
      const drive = audio.active ? 0.55 + 1.3 * audio.level : 1
      time += dt * L.speed * (L.playing ? drive : 0.3)
      if (audio.active && audio.beats !== seenBeats) {
        seenBeats = audio.beats
        lastBeatAt = now / 1000
      } else if (!audio.active && kick.current > lastKick + 0.5) lastBeatAt = now / 1000
      lastKick = kick.current
      const w = Math.max(1, Math.round(canvas.clientWidth * scale))
      const h = Math.max(1, Math.round(canvas.clientHeight * scale))
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w
        canvas.height = h
        gl.viewport(0, 0, w, h)
      }
      L.colors.forEach((hex, i) => {
        const target = hexToRgb(hex).map((v) => v / 255)
        cur[i] = cur[i].map((v, j) => v + (target[j] - v) * Math.min(1, dt * 2))
      })
      kick.current *= Math.pow(0.05, dt)
      gl.uniform1f(u.time, time)
      gl.uniform2f(u.res, w, h)
      gl.uniform3fv(u.c1, cur[0])
      gl.uniform3fv(u.c2, cur[1])
      gl.uniform3fv(u.c3, cur[2])
      gl.uniform1f(u.pulse, Math.max(kick.current, audio.active ? audio.beat : 0))
      gl.uniform1f(u.bass, audio.active ? audio.bass : 0)
      gl.uniform1f(u.mid, audio.active ? audio.mid : 0)
      gl.uniform1f(u.high, audio.active ? audio.high : 0)
      gl.uniform1f(u.beatAge, now / 1000 - lastBeatAt)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    return () => {
      cancelAnimationFrame(raf)
      canvas.removeEventListener('webglcontextlost', onLost)
      canvas.removeEventListener('webglcontextrestored', onRestored)
    }
  }, [frag, scale])
  return <canvas ref={ref} className="bg-canvas shader" />
}

/** Hyperspace: stars streak outward; each lyric line gives a burst of speed. */
function Warp({ colors, beat, speed, playing, reactive }: { colors: string[]; beat: number; speed: number; playing: boolean; reactive: boolean }) {
  const stars = useRef<{ x: number; y: number; z: number; pz: number; c: number }[]>([])
  const kick = useRef(0)
  useEffect(() => {
    if (reactive) kick.current = 1
  }, [beat, reactive])
  const ref = useCanvas(
    (ctx, w, h, dt) => {
      if (!stars.current.length)
        stars.current = Array.from({ length: 500 }, () => {
          const z = Math.random() * w
          return { x: (Math.random() - 0.5) * w, y: (Math.random() - 0.5) * h, z, pz: z, c: Math.floor(Math.random() * 3) }
        })
      const k = Math.max(kick.current, audio.active ? audio.beat * 0.9 + audio.bass * 0.25 : 0)
      kick.current *= Math.pow(0.06, dt || 0.016)
      ctx.fillStyle = 'rgba(0,0,0,0.35)'
      ctx.fillRect(0, 0, w, h)
      const v = (120 + k * 900) * (dt || 0.016) * 4
      const cx = w / 2
      const cy = h / 2
      ctx.lineCap = 'round'
      for (const s of stars.current) {
        s.pz = s.z
        s.z -= v
        if (s.z < 1) {
          s.x = (Math.random() - 0.5) * w
          s.y = (Math.random() - 0.5) * h
          s.z = s.pz = w
        }
        const sx = cx + (s.x / s.z) * w * 0.5
        const sy = cy + (s.y / s.z) * h * 0.5
        const px = cx + (s.x / s.pz) * w * 0.5
        const py = cy + (s.y / s.pz) * h * 0.5
        const a = Math.min(1, (1 - s.z / w) * 1.4)
        const [r, g, b] = hexToRgb(colors[s.c])
        ctx.strokeStyle = `rgba(${(r + 255) / 2},${(g + 255) / 2},${(b + 255) / 2},${a})`
        ctx.lineWidth = Math.max(0.5, (1 - s.z / w) * 3)
        ctx.beginPath()
        ctx.moveTo(px, py)
        ctx.lineTo(sx, sy)
        ctx.stroke()
      }
    },
    { speed, playing }
  )
  return <canvas ref={ref} className="bg-canvas" />
}

/** Out-of-focus city lights: soft discs with bright rims drifting at different depths. */
function Bokeh({ colors, beat, speed, playing, reactive }: { colors: string[]; beat: number; speed: number; playing: boolean; reactive: boolean }) {
  const discs = useRef<{ x: number; y: number; r: number; vx: number; vy: number; c: number; ph: number; depth: number }[]>([])
  const kick = useRef(0)
  useEffect(() => {
    if (reactive) kick.current = 1
  }, [beat, reactive])
  const ref = useCanvas(
    (ctx, w, h, dt, time) => {
      if (!discs.current.length)
        discs.current = Array.from({ length: 46 }, () => {
          const depth = Math.random()
          return {
            x: Math.random() * w,
            y: Math.random() * h,
            r: 18 + depth * 120,
            vx: (Math.random() - 0.5) * (10 + depth * 25),
            vy: -4 - Math.random() * 10 * (1 + depth),
            c: Math.floor(Math.random() * 3),
            ph: Math.random() * 6.28,
            depth
          }
        })
      const k = Math.max(kick.current, audio.active ? audio.beat * 0.9 + audio.bass * 0.25 : 0)
      kick.current *= Math.pow(0.05, dt || 0.016)
      const g0 = ctx.createLinearGradient(0, 0, 0, h)
      g0.addColorStop(0, '#020205')
      g0.addColorStop(1, colors[2] + '33')
      ctx.fillStyle = g0
      ctx.fillRect(0, 0, w, h)
      ctx.globalCompositeOperation = 'lighter'
      const sorted = [...discs.current].sort((a, b) => a.depth - b.depth)
      for (const d of sorted) {
        d.x += d.vx * dt
        d.y += d.vy * dt
        if (d.y < -d.r) d.y = h + d.r
        if (d.x < -d.r) d.x = w + d.r
        if (d.x > w + d.r) d.x = -d.r
        const [r, g, b] = hexToRgb(colors[d.c])
        const a = (0.1 + 0.12 * Math.sin(time * 0.8 + d.ph) + 0.14 * (1 - d.depth) + k * 0.12) * 0.9
        const grad = ctx.createRadialGradient(d.x, d.y, 0, d.x, d.y, d.r)
        grad.addColorStop(0, `rgba(${r},${g},${b},${a * 0.6})`)
        grad.addColorStop(0.82, `rgba(${r},${g},${b},${a * 0.8})`)
        grad.addColorStop(0.92, `rgba(${Math.min(255, r + 60)},${Math.min(255, g + 60)},${Math.min(255, b + 60)},${a * 1.4})`)
        grad.addColorStop(1, `rgba(${r},${g},${b},0)`)
        ctx.fillStyle = grad
        ctx.beginPath()
        ctx.arc(d.x, d.y, d.r * (1 + k * 0.06), 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.globalCompositeOperation = 'source-over'
    },
    { speed, playing }
  )
  return <canvas ref={ref} className="bg-canvas bokeh" />
}

/** Halftone print: the album art rebuilt from dots, slowly panning like a magazine close-up. */
function Halftone({ colors, artUrl, beat, speed, playing, reactive }: { colors: string[]; artUrl: string | null; beat: number; speed: number; playing: boolean; reactive: boolean }) {
  const pixels = useRef<{ data: Uint8ClampedArray; n: number } | null>(null)
  const kick = useRef(0)
  useEffect(() => {
    if (reactive) kick.current = 1
  }, [beat, reactive])
  useEffect(() => {
    pixels.current = null
    if (!artUrl) return
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      try {
        const c = document.createElement('canvas')
        c.width = c.height = 96
        const x = c.getContext('2d')!
        x.drawImage(img, 0, 0, 96, 96)
        pixels.current = { data: x.getImageData(0, 0, 96, 96).data, n: 96 }
      } catch {
        pixels.current = null
      }
    }
    img.src = artUrl
  }, [artUrl])
  const ref = useCanvas(
    (ctx, w, h, dt, time) => {
      const k = Math.max(kick.current, audio.active ? audio.beat * 0.9 + audio.bass * 0.25 : 0)
      kick.current *= Math.pow(0.05, dt || 0.016)
      ctx.fillStyle = '#060606'
      ctx.fillRect(0, 0, w, h)
      const step = 13
      const zoom = 1.25 + 0.15 * Math.sin(time * 0.05)
      const panX = 0.5 + 0.12 * Math.sin(time * 0.037)
      const panY = 0.5 + 0.12 * Math.cos(time * 0.029)
      const px = pixels.current
      const size = Math.max(w, h) * zoom
      for (let y = step / 2; y < h; y += step)
        for (let x = step / 2 + (Math.floor(y / step) % 2 ? step / 2 : 0); x < w; x += step) {
          let r: number, g: number, b: number
          if (px) {
            const u = Math.min(px.n - 1, Math.max(0, Math.floor(((x - w / 2) / size + panX) * px.n)))
            const v = Math.min(px.n - 1, Math.max(0, Math.floor(((y - h / 2) / size + panY) * px.n)))
            const i = (v * px.n + u) * 4
            ;[r, g, b] = [px.data[i], px.data[i + 1], px.data[i + 2]]
          } else {
            const f = 0.5 + 0.5 * Math.sin(x * 0.01 + time * 0.4) * Math.cos(y * 0.013 - time * 0.3)
            ;[r, g, b] = hexToRgb(colors[f > 0.66 ? 0 : f > 0.33 ? 1 : 2]).map((c) => c * f)
          }
          const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255
          const rad = (step / 2) * Math.min(1.05, lum * 1.1 + k * 0.15)
          if (rad < 0.4) continue
          ctx.fillStyle = `rgb(${r},${g},${b})`
          ctx.beginPath()
          ctx.arc(x, y, rad, 0, Math.PI * 2)
          ctx.fill()
        }
    },
    { speed, playing }
  )
  return <canvas ref={ref} className="bg-canvas" />
}

/** Live frequency bands, or a gentle made-up spectrum while not listening, so it never looks dead. */
const idleBands = new Float32Array(64)
function bandsNow(time: number, kick: number): Float32Array {
  if (audio.active) return audio.bands
  for (let i = 0; i < 64; i++) {
    const x = i / 64
    const v = 0.35 + 0.25 * Math.sin(time * 1.3 + i * 0.35) * Math.sin(time * 0.7 + i * 0.13) + 0.15 * Math.sin(time * 2.9 + i * 0.9)
    idleBands[i] = Math.max(0.03, Math.min(1, v * (1 - x * 0.55) + kick * 0.5 * (1 - x)))
  }
  return idleBands
}

/** Spectrum: a glowing ring of frequency bars around the centre, mirrored, with a bass halo. */
function Spectrum({ colors, beat, speed, playing, reactive }: { colors: string[]; beat: number; speed: number; playing: boolean; reactive: boolean }) {
  const kick = useRef(0)
  const rot = useRef(0)
  useEffect(() => {
    if (reactive) kick.current = 1
  }, [beat, reactive])
  const ref = useCanvas(
    (ctx, w, h, dt, time) => {
      const k = Math.max(kick.current, audio.active ? audio.beat : 0)
      kick.current *= Math.pow(0.05, dt || 0.016)
      const bands = bandsNow(time, kick.current)
      const bass = audio.active ? audio.bass : 0.3 + kick.current * 0.5
      rot.current += dt * (0.08 + bass * 0.25)
      ctx.globalCompositeOperation = 'source-over'
      ctx.fillStyle = 'rgba(0,0,0,0.28)'
      ctx.fillRect(0, 0, w, h)
      const cx = w / 2
      const cy = h / 2
      const R = Math.min(w, h) * (0.2 + bass * 0.03 + k * 0.015)
      const halo = ctx.createRadialGradient(cx, cy, R * 0.3, cx, cy, R * 2.6)
      halo.addColorStop(0, colors[1] + '55')
      halo.addColorStop(1, 'transparent')
      ctx.fillStyle = halo
      ctx.fillRect(0, 0, w, h)
      ctx.globalCompositeOperation = 'lighter'
      const n = 128
      for (let i = 0; i < n; i++) {
        const b = bands[i < 64 ? i : 127 - i] // mirrored, so the ring is symmetrical
        const a = (i / n) * Math.PI * 2 + rot.current
        const len = 6 + b * b * Math.min(w, h) * 0.22
        const c = colors[i % 3]
        ctx.strokeStyle = c
        ctx.globalAlpha = 0.35 + b * 0.65
        ctx.lineWidth = Math.max(2, (Math.PI * 2 * R) / n - 3)
        ctx.lineCap = 'round'
        ctx.beginPath()
        ctx.moveTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R)
        ctx.lineTo(cx + Math.cos(a) * (R + len), cy + Math.sin(a) * (R + len))
        ctx.stroke()
      }
      ctx.globalAlpha = 0.5 + k * 0.5
      ctx.strokeStyle = colors[2]
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.arc(cx, cy, R * 0.92, 0, Math.PI * 2)
      ctx.stroke()
      ctx.globalAlpha = 1
      ctx.globalCompositeOperation = 'source-over'
    },
    { speed, playing }
  )
  return <canvas ref={ref} className="bg-canvas" />
}

/** Skyline: a mirrored equaliser along the horizon, reflected in a glossy floor. */
function Skyline({ colors, beat, speed, playing, reactive }: { colors: string[]; beat: number; speed: number; playing: boolean; reactive: boolean }) {
  const kick = useRef(0)
  const peaks = useRef(new Float32Array(64))
  useEffect(() => {
    if (reactive) kick.current = 1
  }, [beat, reactive])
  const ref = useCanvas(
    (ctx, w, h, dt, time) => {
      kick.current *= Math.pow(0.05, dt || 0.016)
      const bands = bandsNow(time, kick.current)
      ctx.clearRect(0, 0, w, h)
      const sky = ctx.createLinearGradient(0, 0, 0, h)
      sky.addColorStop(0, '#000')
      sky.addColorStop(0.74, colors[1] + '38')
      sky.addColorStop(0.74, '#000')
      sky.addColorStop(1, '#000')
      ctx.fillStyle = sky
      ctx.fillRect(0, 0, w, h)
      const horizon = h * 0.74
      const n = 48
      const gap = 4
      const bw = (w - gap * (n + 1)) / n
      for (let i = 0; i < n; i++) {
        // Bass in the middle, highs to the edges.
        const idx = Math.floor((Math.abs(i - (n - 1) / 2) / (n / 2)) * 60)
        const v = bands[Math.min(63, idx)]
        const bh = 4 + v * v * horizon * 0.5
        const pk = peaks.current
        pk[i] = Math.max(bh, pk[i] - dt * 260)
        const x = gap + i * (bw + gap)
        const g = ctx.createLinearGradient(0, horizon - bh, 0, horizon)
        g.addColorStop(0, colors[0])
        g.addColorStop(1, colors[2])
        ctx.globalAlpha = 0.6
        ctx.shadowColor = colors[0]
        ctx.shadowBlur = 18
        ctx.fillStyle = g
        ctx.fillRect(x, horizon - bh, bw, bh)
        ctx.shadowBlur = 0
        ctx.fillStyle = '#ffffff'
        ctx.globalAlpha = 0.7
        ctx.fillRect(x, horizon - pk[i] - 6, bw, 2)
        // Reflection in the floor
        ctx.fillStyle = g
        ctx.globalAlpha = 0.16
        ctx.fillRect(x, horizon + 2, bw, bh * 0.45)
        ctx.globalAlpha = 1
      }
      const fade = ctx.createLinearGradient(0, horizon, 0, h)
      fade.addColorStop(0, 'rgba(0,0,0,0.2)')
      fade.addColorStop(1, '#000')
      ctx.fillStyle = fade
      ctx.fillRect(0, horizon, w, h - horizon)
    },
    { speed, playing }
  )
  return <canvas ref={ref} className="bg-canvas" />
}

/** Lets the CSS backgrounds (Aurora, Album art, Solid) move with live music, like the canvas ones do. */
function MusicMotion({ on, children }: { on: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!on || !el) return
    let raf = 0
    const frame = () => {
      el.style.transform = audio.active ? `scale(${1 + audio.beat * 0.05 + audio.bass * 0.03})` : ''
      el.style.opacity = audio.active ? String(0.7 + 0.3 * Math.max(audio.beat, audio.bass * 0.7)) : ''
      raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    return () => {
      cancelAnimationFrame(raf)
      el.style.transform = el.style.opacity = ''
    }
  }, [on])
  return (
    <div className="bg-motion" ref={ref}>
      {children}
    </div>
  )
}

/** Drifting glows that swell on each lyric line, without restarting their drift. */
function Aurora({ beat, reactive }: { beat: number; reactive: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!reactive) return
    ref.current?.animate(
      [
        { transform: 'scale(1)', filter: 'brightness(1)' },
        { transform: 'scale(1.07)', filter: 'brightness(1.35)', offset: 0.18 },
        { transform: 'scale(1)', filter: 'brightness(1)' }
      ],
      { duration: 1100, easing: 'cubic-bezier(.2,.8,.2,1)' }
    )
  }, [beat, reactive])
  return (
    <div className="aurora">
      <div className="aurora-pulse" ref={ref}>
        <i className="b1" />
        <i className="b2" />
        <i className="b3" />
        <i className="b4" />
      </div>
    </div>
  )
}

export default function Background({ bg, colors, artUrl, beat, playing }: Props) {
  const pal = bg.colorSource === 'custom' ? bg.colors : colors
  const style = {
    '--c1': pal[0],
    '--c2': pal[1],
    '--c3': pal[2],
    '--speed': bg.speed,
    '--blur': `${bg.blur}px`,
    '--bright': bg.brightness,
    '--state': playing ? 'running' : 'paused'
  } as CSSProperties

  const common = { colors: pal, beat, speed: bg.speed, playing, reactive: bg.reactive }
  return (
    <div className={`background bg-${bg.kind}`} style={style}>
      {(bg.kind === 'album' || bg.kind === 'aurora' || bg.kind === 'solid') && (
        <MusicMotion on={bg.music}>
          {bg.kind === 'album' && artUrl && (
            <div className="bg-album" key={artUrl}>
              <img src={artUrl} alt="" />
            </div>
          )}
          {bg.kind === 'aurora' && <Aurora beat={beat} reactive={bg.reactive} />}
          {bg.kind === 'solid' && <div className="bg-solid" />}
        </MusicMotion>
      )}
      {bg.kind === 'particles' && <Particles colors={pal} beat={beat} speed={bg.speed} playing={playing} reactive={bg.reactive} />}
      {bg.kind === 'waves' && <Waves colors={pal} beat={beat} speed={bg.speed} playing={playing} reactive={bg.reactive} />}
      {bg.kind === 'fluid' && <ShaderBG frag={FLUID} {...common} scale={0.35} />}
      {bg.kind === 'dither' && <ShaderBG frag={DITHER} {...common} scale={1} />}
      {bg.kind === 'lava' && <ShaderBG frag={LAVA} {...common} scale={0.5} />}
      {bg.kind === 'synthwave' && <ShaderBG frag={SYNTH} {...common} scale={0.6} />}
      {bg.kind === 'warp' && <Warp {...common} />}
      {bg.kind === 'pulse' && <ShaderBG frag={PULSE} {...common} scale={0.6} />}
      {bg.kind === 'nebula' && <ShaderBG frag={NEBULA} {...common} scale={0.5} />}
      {bg.kind === 'tunnel' && <ShaderBG frag={TUNNEL} {...common} scale={0.6} />}
      {bg.kind === 'spectrum' && <Spectrum {...common} />}
      {bg.kind === 'skyline' && <Skyline {...common} />}
      {bg.kind === 'bokeh' && <Bokeh {...common} />}
      {bg.kind === 'halftone' && <Halftone {...common} artUrl={artUrl} />}
      {bg.grain && <div className="grain" style={{ backgroundImage: GRAIN }} />}
      <div className="vignette" />
    </div>
  )
}
