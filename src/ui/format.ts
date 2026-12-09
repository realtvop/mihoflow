const UNITS = ["B", "K", "M", "G", "T", "P"]

/** 1536 → "1.5K", 0 → "0B". */
export function fmtBytes(n: number): string {
  if (!Number.isFinite(n) || n < 0) n = 0
  let i = 0
  while (n >= 1024 && i < UNITS.length - 1) {
    n /= 1024
    i++
  }
  const s = i === 0 ? String(Math.round(n)) : n >= 100 ? n.toFixed(0) : n >= 10 ? n.toFixed(1) : n.toFixed(2)
  return s + UNITS[i]
}

export const fmtRate = (n: number) => `${fmtBytes(n)}/s`

export function fmtDelay(d: number | null | undefined): string {
  if (d === undefined) return "--"
  if (d === null) return "超时"
  return `${d}ms`
}

export function fmtDuration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m${String(s % 60).padStart(2, "0")}s`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h${String(m % 60).padStart(2, "0")}m`
  return `${Math.floor(h / 24)}d${h % 24}h`
}

const seg = new Intl.Segmenter(undefined, { granularity: "grapheme" })

export const width = (s: string) => Bun.stringWidth(s)

/** Truncate to at most `max` terminal cells, appending "…" when cut. */
export function truncate(s: string, max: number): string {
  if (max <= 0) return ""
  if (width(s) <= max) return s
  let out = ""
  let w = 0
  for (const { segment } of seg.segment(s)) {
    const cw = width(segment)
    if (w + cw > max - 1) break
    out += segment
    w += cw
  }
  return out + "…"
}

export function padEnd(s: string, w: number): string {
  return s + " ".repeat(Math.max(0, w - width(s)))
}

export function padStart(s: string, w: number): string {
  return " ".repeat(Math.max(0, w - width(s))) + s
}
