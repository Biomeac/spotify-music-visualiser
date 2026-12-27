export const quantile = (xs, q) => {
  if (!xs.length) return NaN
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.floor(q * s.length))]
}

/** Errors in ms: positive means the app highlighted the word late, negative means early. */
export function summarise(errs) {
  const abs = errs.map(Math.abs)
  const share = (f) => Math.round((100 * errs.filter(f).length) / errs.length)
  return {
    n: errs.length,
    bias: Math.round(quantile(errs, 0.5)),
    typical: Math.round(quantile(abs, 0.5)),
    p90: Math.round(quantile(abs, 0.9)),
    'within100%': share((e) => Math.abs(e) <= 100),
    'early>200%': share((e) => e < -200),
    'late>200%': share((e) => e > 200)
  }
}
