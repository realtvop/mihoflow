export const theme = {
  bg: "#0f1117",
  panel: "#151821",
  border: "#2a2f3d",
  text: "#d7dae0",
  dim: "#6b7280",
  faint: "#3a3f4b",
  accent: "#7aa2f7",
  client: "#bb9af7",
  rule: "#e0af68",
  group: "#7dcfff",
  proxy: "#9ece6a",
  chain: "#e0af68",
  flowProxy: "#41a6b5",
  direct: "#a9b1d6",
  up: "#f7768e",
  down: "#73daca",
  good: "#9ece6a",
  warn: "#e0af68",
  bad: "#f7768e",
  /** Edge colors by heat level (index = level). */
  heat: ["#2f3440", "#4a5368", "#3d7a8c", "#41a6b5", "#9ece6a", "#e0af68", "#ff9e64", "#f7768e"],
} as const

/** Stable per-client colors. */
export const clientPalette = [
  "#7aa2f7",
  "#bb9af7",
  "#7dcfff",
  "#9ece6a",
  "#ff9e64",
  "#f7768e",
  "#e0af68",
  "#73daca",
  "#c0caf5",
  "#2ac3de",
] as const

export function clientColor(label: string): string {
  let h = 2166136261
  for (let i = 0; i < label.length; i++) h = Math.imul(h ^ label.charCodeAt(i), 16777619)
  return clientPalette[(h >>> 0) % clientPalette.length]!
}

export function delayColor(d: number | null | undefined): string {
  if (d === undefined) return theme.dim
  if (d === null) return theme.bad
  if (d < 150) return theme.good
  if (d < 300) return theme.warn
  return theme.bad
}

/**
 * Heat level of an edge: 0 = idle selection path, 1 = has connections but no traffic,
 * 2..7 = log-scaled live rate.
 */
export function heatLevel(rate: number, conns: number): number {
  if (conns === 0) return 0
  if (rate < 64) return 1
  if (rate < 1024) return 2
  if (rate < 16 * 1024) return 3
  if (rate < 128 * 1024) return 4
  if (rate < 1024 * 1024) return 5
  if (rate < 8 * 1024 * 1024) return 6
  return 7
}
