import { shell } from 'electron'
import { createServer, type Server } from 'node:http'
import { randomBytes, createHash } from 'node:crypto'
import { getSettings, loadTokens, saveTokens, type Tokens } from './store'
import { Playhead } from './playhead'
import { REDIRECT_PORT, REDIRECT_URI, type PlaybackState, type Track } from '../shared'

// Spotify Authorization Code flow with PKCE: no client secret is needed or shipped.
const SCOPES = ['user-read-playback-state', 'user-modify-playback-state', 'user-read-currently-playing']

let tokens: Tokens | null = loadTokens()
let pendingLogin: { server: Server; reject: (e: Error) => void } | null = null
let signedOut: () => void = () => {}

/** Called when Spotify ends the session (access removed or expired), not when the user signs out. */
export const onSignedOut = (cb: () => void) => (signedOut = cb)

const b64url = (buf: Buffer) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

export const isLoggedIn = () => !!tokens?.refreshToken

export function logout() {
  tokens = null
  saveTokens(null)
}

/** Gives up waiting for the browser, e.g. when the sign-in tab was closed. */
export function cancelLogin() {
  pendingLogin?.server.close()
  pendingLogin?.reject(new Error('Sign-in was cancelled.'))
  pendingLogin = null
}

/** fetch, with a readable message when there is no connection. */
async function request(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init)
  } catch {
    throw new Error("Can't reach Spotify. Check your internet connection.")
  }
}

export function login(): Promise<void> {
  const clientId = getSettings().clientId
  if (!clientId) return Promise.reject(new Error('Add your Spotify Client ID first.'))
  cancelLogin()

  const verifier = b64url(randomBytes(64))
  const challenge = b64url(createHash('sha256').update(verifier).digest())
  const state = b64url(randomBytes(16))

  return new Promise((resolve, reject) => {
    const server = createServer(async (req, res) => {
      // A browser that reuses this connection would send the next sign-in attempt to this finished one.
      res.setHeader('Connection', 'close')
      const url = new URL(req.url ?? '/', REDIRECT_URI)
      if (url.pathname !== '/callback') {
        res.writeHead(404).end()
        return
      }
      const page = (msg: string) =>
        `<html><body style="background:#000;color:#fff;font:600 20px -apple-system;display:grid;place-items:center;height:100vh;margin:0">${msg}</body></html>`
      const code = url.searchParams.get('code')
      if (url.searchParams.get('state') !== state || !code) {
        res.writeHead(400, { 'Content-Type': 'text/html' }).end(page('Spotify sign-in failed. You can close this tab.'))
        server.close()
        if (pendingLogin?.server === server) pendingLogin = null
        const error = url.searchParams.get('error')
        reject(new Error(!error || error === 'access_denied' ? 'Sign-in was cancelled.' : `Spotify: ${error}`))
        return
      }
      try {
        await exchange({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT_URI, code_verifier: verifier })
        res.writeHead(200, { 'Content-Type': 'text/html' }).end(page('Connected to Spotify. You can close this tab.'))
        resolve()
      } catch (e) {
        res.writeHead(500, { 'Content-Type': 'text/html' }).end(page('Could not finish sign-in.'))
        reject(e)
      } finally {
        server.close()
        if (pendingLogin?.server === server) pendingLogin = null
      }
    })
    server.on('error', (e: NodeJS.ErrnoException) => {
      if (pendingLogin?.server === server) pendingLogin = null
      reject(e.code === 'EADDRINUSE' ? new Error(`Another app is using port ${REDIRECT_PORT}. Close other copies of Lyrics Visualiser and try again.`) : e)
    })
    server.listen(REDIRECT_PORT, '127.0.0.1', () => {
      const auth = new URL('https://accounts.spotify.com/authorize')
      auth.search = new URLSearchParams({
        client_id: clientId,
        response_type: 'code',
        redirect_uri: REDIRECT_URI,
        code_challenge_method: 'S256',
        code_challenge: challenge,
        state,
        scope: SCOPES.join(' ')
      }).toString()
      shell.openExternal(auth.toString())
    })
    pendingLogin = { server, reject }
  })
}

class TokenError extends Error {
  constructor(public status: number, body: string) {
    super(`Spotify token error ${status}: ${body}`)
  }
}

async function exchange(params: Record<string, string>) {
  const res = await request('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: getSettings().clientId, ...params })
  })
  if (!res.ok) throw new TokenError(res.status, await res.text())
  const j = (await res.json()) as { access_token: string; refresh_token?: string; expires_in: number }
  tokens = {
    accessToken: j.access_token,
    refreshToken: j.refresh_token ?? tokens?.refreshToken ?? '',
    expiresAt: Date.now() + (j.expires_in - 60) * 1000
  }
  saveTokens(tokens)
}

let refreshing: Promise<void> | null = null
async function accessToken(): Promise<string> {
  if (!tokens) throw new Error('Not signed in to Spotify.')
  if (Date.now() >= tokens.expiresAt) {
    refreshing ??= exchange({ grant_type: 'refresh_token', refresh_token: tokens.refreshToken }).finally(() => {
      refreshing = null
    })
    try {
      await refreshing
    } catch (e) {
      // Only a refusal from Spotify ends the session. Being offline or a Spotify outage must not sign you out.
      if (!(e instanceof TokenError) || (e.status !== 400 && e.status !== 401)) throw e
      logout()
      signedOut()
      throw new Error('Your Spotify sign-in expired. Connect again to search.')
    }
  }
  return tokens!.accessToken
}

// ---- Rate limiting ----
// Spotify answers 429 with a Retry-After header when an app calls too often. While that window lasts we
// send nothing at all (more calls only extend the block) and tell the user when we'll resume.
let blockedUntil = 0

export class RateLimitError extends Error {
  constructor(public retryAt: number) {
    super(`Spotify asked us to slow down. Resuming in ${Math.max(1, Math.ceil((retryAt - Date.now()) / 1000))}s.`)
  }
}

/** When a request really went out and came back, for working out the playback position. */
interface Timing {
  askedAt: number
  answeredAt: number
}

const playhead = new Playhead()

export const rateLimitedUntil = () => blockedUntil

async function api<T = unknown>(path: string, init: RequestInit = {}, retried = false, timing?: Timing): Promise<T | null> {
  if (Date.now() < blockedUntil) throw new RateLimitError(blockedUntil)
  const token = await accessToken() // may refresh first, which must not count as part of the request
  if (timing) timing.askedAt = Date.now()
  const res = await request(`https://api.spotify.com/v1${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...init.headers }
  })
  if (timing) timing.answeredAt = Date.now()
  if (res.status === 401 && !retried && tokens) {
    tokens.expiresAt = 0
    return api(path, init, true, timing)
  }
  if (res.status === 429) {
    const retryAfter = Number(res.headers.get('Retry-After'))
    blockedUntil = Date.now() + (Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 30_000) + 500
    throw new RateLimitError(blockedUntil)
  }
  if (res.status === 204 || res.status === 202) return null
  if (!res.ok) {
    let msg = `${res.status}`
    try {
      msg = ((await res.json()) as { error?: { message?: string } }).error?.message ?? msg
    } catch {}
    throw new Error(`Spotify: ${msg}`)
  }
  const text = await res.text()
  return text ? (JSON.parse(text) as T) : null
}

interface SpotifyTrack {
  id: string
  uri: string
  name: string
  duration_ms: number
  artists: { name: string }[]
  album: { name: string; images: { url: string; width: number }[] }
}

const toTrack = (t: SpotifyTrack): Track => ({
  id: t.id,
  uri: t.uri,
  name: t.name,
  artists: t.artists.map((a) => a.name).join(', '),
  album: t.album.name,
  artUrl: t.album.images[0]?.url ?? null,
  durationMs: t.duration_ms
})

export async function me(): Promise<string | null> {
  const u = await api<{ display_name: string | null; id: string }>('/me')
  return u?.display_name ?? u?.id ?? null
}

export async function search(q: string): Promise<Track[]> {
  if (!q.trim()) return []
  const r = await api<{ tracks: { items: SpotifyTrack[] } }>(`/search?type=track&limit=10&q=${encodeURIComponent(q)}`)
  return r?.tracks.items.filter(Boolean).map(toTrack) ?? []
}

export async function nowPlaying(): Promise<PlaybackState> {
  const timing: Timing = { askedAt: Date.now(), answeredAt: Date.now() }
  const r = await api<{
    is_playing: boolean
    progress_ms: number | null
    item: (SpotifyTrack & { type: string }) | null
    device?: { name: string }
  }>('/me/player?additional_types=track', {}, false, timing)
  const sampledAt = timing.answeredAt
  if (!r || !r.item || r.item.type !== 'track')
    return { track: null, isPlaying: false, progressMs: 0, sampledAt, device: r?.device?.name ?? null }
  return {
    track: toTrack(r.item),
    isPlaying: r.is_playing,
    progressMs: playhead.update({ trackId: r.item.id, isPlaying: r.is_playing, positionMs: r.progress_ms ?? 0, ...timing }),
    sampledAt,
    device: r.device?.name ?? null
  }
}

interface Device {
  id: string
  is_active: boolean
  type: string
  name: string
}

async function pickDevice(): Promise<Device | null> {
  const r = await api<{ devices: Device[] }>('/me/player/devices')
  const list = r?.devices ?? []
  return list.find((d) => d.is_active) ?? list.find((d) => d.type === 'Computer') ?? list[0] ?? null
}

/** Plays a track on the active Spotify device, opening the Spotify Mac app if nothing is running. */
export async function play(uri: string): Promise<void> {
  let device = await pickDevice()
  if (!device) {
    await shell.openExternal(uri) // spotify:track:… opens the Spotify desktop app
    for (let i = 0; i < 20 && !device; i++) {
      await new Promise((r) => setTimeout(r, 500))
      device = await pickDevice()
    }
    if (!device) throw new Error('Open Spotify on this Mac (or any device) and try again.')
  }
  await api(`/me/player/play?device_id=${device.id}`, { method: 'PUT', body: JSON.stringify({ uris: [uri] }) })
}

/** Tracks queued after the current one, used to prefetch their lyrics. */
export async function upNext(limit = 2): Promise<Track[]> {
  const r = await api<{ queue: (SpotifyTrack & { type: string })[] }>('/me/player/queue')
  return (r?.queue ?? []).filter((t) => t?.type === 'track').slice(0, limit).map(toTrack)
}

export async function control(action: 'play' | 'pause' | 'next' | 'previous' | 'seek', positionMs?: number) {
  if (action === 'play') await api('/me/player/play', { method: 'PUT' })
  else if (action === 'pause') await api('/me/player/pause', { method: 'PUT' })
  else if (action === 'next') await api('/me/player/next', { method: 'POST' })
  else if (action === 'previous') await api('/me/player/previous', { method: 'POST' })
  else await api(`/me/player/seek?position_ms=${Math.max(0, Math.round(positionMs ?? 0))}`, { method: 'PUT' })
}
