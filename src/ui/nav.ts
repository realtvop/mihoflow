import type { SankeyLayout } from "../graph/sankey"

export type Dir = "up" | "down" | "left" | "right"

/** Move a node selection around the sankey columns. */
export function navigate(layout: Pick<SankeyLayout, "boxes" | "columns">, current: string | null, dir: Dir): string | null {
  const cols = layout.columns.map((c) => c.filter((id) => layout.boxes.has(id)))
  const where = current ? cols.findIndex((c) => c.includes(current)) : -1
  if (where < 0) {
    // Nothing (or something gone) selected: start at the busiest-looking spot, the entry groups.
    const start = cols[1]?.length ? 1 : cols.findIndex((c) => c.length)
    return start >= 0 ? cols[start]![0]! : null
  }
  const col = cols[where]!
  const i = col.indexOf(current!)
  if (dir === "up") return col[Math.max(0, i - 1)]!
  if (dir === "down") return col[Math.min(col.length - 1, i + 1)]!
  const step = dir === "left" ? -1 : 1
  for (let c = where + step; c >= 0 && c < cols.length; c += step) {
    if (!cols[c]!.length) continue
    const y = layout.boxes.get(current!)!.y
    let best = cols[c]![0]!
    for (const id of cols[c]!) if (Math.abs(layout.boxes.get(id)!.y - y) < Math.abs(layout.boxes.get(best)!.y - y)) best = id
    return best
  }
  return current
}
