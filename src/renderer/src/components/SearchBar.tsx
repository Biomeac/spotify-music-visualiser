import { useEffect, useRef, useState } from 'react'
import type { Track } from '../../../shared'

// Re-typing a query (or backspacing) reuses earlier results instead of calling Spotify again.
const searchCache = new Map<string, Track[]>()

const fmt = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`

export default function SearchBar({
  onError,
  canSearch,
  onNeedLogin,
  onFocusChange
}: {
  onError: (msg: string) => void
  canSearch: boolean
  onNeedLogin: () => void
  /** Keeps the controls on screen while the search box is in use. */
  onFocusChange: (focused: boolean) => void
}) {
  const [q, setQ] = useState('')
  const [results, setResults] = useState<Track[]>([])
  const [empty, setEmpty] = useState(false)
  const [open, setOpen] = useState(false)
  const [sel, setSel] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey && e.key === 'k') || (e.key === '/' && document.activeElement?.tagName !== 'INPUT')) {
        e.preventDefault()
        inputRef.current?.focus()
        inputRef.current?.select()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    setEmpty(false)
    if (q.trim().length < 2) {
      setResults([])
      return
    }
    const cached = searchCache.get(q.trim().toLowerCase())
    if (cached) {
      setResults(cached)
      setEmpty(!cached.length)
      setSel(0)
      return
    }
    let stale = false // a newer query was typed before this one was answered
    const id = setTimeout(() => {
      window.api
        .search(q)
        .then((r) => {
          searchCache.set(q.trim().toLowerCase(), r)
          if (stale) return
          setResults(r)
          setEmpty(!r.length)
          setSel(0)
        })
        .catch((e) => !stale && onError(String(e.message)))
    }, 250)
    return () => {
      stale = true
      clearTimeout(id)
    }
  }, [q, onError])

  // Fetch lyrics for the highlighted result ahead of time so they're ready the moment you hit Enter.
  useEffect(() => {
    const t = results[sel]
    if (!open || !t) return
    const id = setTimeout(() => window.api.prefetchLyrics(t), 150)
    return () => clearTimeout(id)
  }, [results, sel, open])

  const play = (t: Track) => {
    setOpen(false)
    inputRef.current?.blur()
    window.api.play(t).catch((e) => onError(String(e.message)))
  }

  return (
    <div className="search">
      <input
        ref={inputRef}
        value={q}
        placeholder={canSearch ? "Search any song   ⌘K" : "Connect Spotify to search   ⌘K"}
        spellCheck={false}
        onChange={(e) => {
          setQ(e.target.value)
          setOpen(true)
        }}
        onFocus={() => {
          if (!canSearch) {
            inputRef.current?.blur()
            onNeedLogin()
            return
          }
          setOpen(true)
          onFocusChange(true)
        }}
        onBlur={() => {
          setTimeout(() => setOpen(false), 150)
          onFocusChange(false)
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') setSel((s) => Math.min(s + 1, results.length - 1))
          else if (e.key === 'ArrowUp') setSel((s) => Math.max(s - 1, 0))
          else if (e.key === 'Enter' && results[sel]) play(results[sel])
          else if (e.key === 'Escape') inputRef.current?.blur()
        }}
      />
      {open && empty && <div className="results none">No songs found for “{q.trim()}”.</div>}
      {open && results.length > 0 && (
        <ul className="results">
          {results.map((t, i) => (
            <li key={t.id} className={i === sel ? 'sel' : ''} onMouseEnter={() => setSel(i)} onMouseDown={() => play(t)}>
              {t.artUrl ? <img src={t.artUrl} alt="" /> : <div className="noart" />}
              <div className="meta">
                <div className="title">{t.name}</div>
                <div className="sub">
                  {t.artists} · {t.album}
                </div>
              </div>
              <span className="dur">{fmt(t.durationMs)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
