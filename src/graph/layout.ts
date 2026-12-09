import { fmtBytes, fmtDelay, truncate, width } from "../ui/format"
import { delayColor, heatLevel, theme } from "../ui/theme"
import { Canvas } from "./canvas"
import type { FlowGraph, GEdge, GNode } from "./model"

/** Rows above the graph body: column titles + one blank row. */
export const HEADER_ROWS = 2
const MIN_GAP = 6
const MAX_GAP = 18

const nodeHeight = (n: GNode) => (n.kind === "group" || n.kind === "proxy" ? 2 : 1)

/** How many client/rule rows fit in a graph body of `height` rows. */
export function maxRowsFor(height: number): number {
  return Math.max(3, height - HEADER_ROWS)
}

interface ColSpec {
  min: number
  max: number
}

const SPEC: Record<GNode["kind"], ColSpec> = {
  client: { min: 10, max: 24 },
  rule: { min: 12, max: 32 },
  group: { min: 16, max: 26 },
  proxy: { min: 18, max: 40 },
  dummy: { min: 4, max: 4 },
}

function columnWidths(cols: GNode[][], total: number): { widths: number[]; gap: number } {
  const n = cols.length
  const want: number[] = []
  const mins: number[] = []
  for (const col of cols) {
    const real = col.filter((x) => x.kind !== "dummy")
    const kind = real[0]?.kind ?? "dummy"
    const spec = SPEC[kind]
    let w = spec.min
    for (const node of real) {
      const extra = kind === "group" || kind === "proxy" ? 7 : 8
      w = Math.max(w, width(node.label) + extra)
      if (kind === "group" || kind === "proxy") w = Math.max(w, 24)
    }
    want.push(Math.min(spec.max, w))
    mins.push(spec.min)
  }
  let gap = MIN_GAP
  const sum = () => want.reduce((a, b) => a + b, 0) + gap * Math.max(0, n - 1)
  // Shrink widest columns first while too wide.
  while (sum() > total) {
    let idx = -1
    let slack = 0
    for (let i = 0; i < n; i++) {
      if (want[i]! - mins[i]! > slack) {
        slack = want[i]! - mins[i]!
        idx = i
      }
    }
    if (idx < 0) break
    want[idx]!--
  }
  // Spend leftover space on gaps (edges read better with room), then on the last column.
  if (n > 1) {
    const free = total - sum()
    gap = Math.min(MAX_GAP, gap + Math.floor(free / (n - 1)))
  }
  const left = total - sum()
  if (left > 0 && n > 0) want[n - 1] = want[n - 1]! + Math.min(left, 12)
  return { widths: want, gap }
}

/** Barycenter crossing reduction over node order within columns. */
function orderColumns(cols: GNode[][], preds: Map<string, GEdge[]>, succs: Map<string, GEdge[]>) {
  const pos = new Map<string, number>()
  const index = () => cols.forEach((c) => c.forEach((n, i) => pos.set(n.id, i)))
  const weight = (e: GEdge) => 1 + Math.log2(1 + e.up + e.down) + e.conns * 0.1
  const sortBy = (col: GNode[], nb: Map<string, GEdge[]>, end: "from" | "to") => {
    const bary = new Map<string, number>()
    for (const n of col) {
      const es = nb.get(n.id) ?? []
      if (!es.length) {
        bary.set(n.id, pos.get(n.id)!)
        continue
      }
      let s = 0
      let w = 0
      for (const e of es) {
        const k = weight(e)
        s += pos.get(e[end])! * k
        w += k
      }
      bary.set(n.id, s / w)
    }
    col.sort((a, b) => bary.get(a.id)! - bary.get(b.id)!)
  }

  // Initial order: busiest first.
  for (const col of cols) col.sort((a, b) => b.down + b.up - (a.down + a.up) || b.conns - a.conns || a.label.localeCompare(b.label))
  index()
  for (let iter = 0; iter < 4; iter++) {
    for (let c = 1; c < cols.length; c++) {
      sortBy(cols[c]!, preds, "from")
      index()
    }
    for (let c = cols.length - 2; c >= 0; c--) {
      sortBy(cols[c]!, succs, "to")
      index()
    }
  }
}

/** Place a column's nodes as close as possible to desired rows, keeping order and spacing. */
function pack(col: GNode[], desired: number[], height: number, ys: Map<string, number>) {
  const hs = col.map(nodeHeight)
  const need = hs.reduce((a, b) => a + b, 0)
  const sp = need + col.length - 1 <= height ? 1 : 0
  const y: number[] = []
  for (let i = 0; i < col.length; i++) {
    const min = i ? y[i - 1]! + hs[i - 1]! + sp : 0
    y.push(Math.max(min, Math.round(desired[i]!)))
  }
  for (let i = col.length - 1; i >= 0; i--) {
    const max = i === col.length - 1 ? height - hs[i]! : y[i + 1]! - hs[i]! - sp
    y[i] = Math.max(0, Math.min(y[i]!, max))
  }
  col.forEach((n, i) => ys.set(n.id, y[i]!))
}

export interface Layout {
  canvas: Canvas
  /** Top-left of each real node, in canvas coordinates. */
  boxes: Map<string, { x: number; y: number; w: number; h: number }>
}

export function layoutGraph(g: FlowGraph, totalWidth: number, totalHeight: number): Layout {
  const canvas = new Canvas(totalWidth, totalHeight)
  const boxes: Layout["boxes"] = new Map()
  const bodyH = totalHeight - HEADER_ROWS
  const ncol = g.columns.length
  const cols: GNode[][] = Array.from({ length: ncol }, () => [])
  for (const n of g.nodes.values()) cols[n.col]?.push(n)
  if (bodyH <= 0 || cols.every((c) => !c.length)) return { canvas, boxes }

  const preds = new Map<string, GEdge[]>()
  const succs = new Map<string, GEdge[]>()
  for (const e of g.edges) {
    ;(preds.get(e.to) ?? preds.set(e.to, []).get(e.to)!).push(e)
    ;(succs.get(e.from) ?? succs.set(e.from, []).get(e.from)!).push(e)
  }
  orderColumns(cols, preds, succs)

  const { widths, gap } = columnWidths(cols, totalWidth)
  const colX: number[] = []
  let x = 0
  for (let c = 0; c < ncol; c++) {
    colX.push(x)
    x += widths[c]! + gap
  }

  // --- Vertical placement ------------------------------------------------------
  const ys = new Map<string, number>()
  for (const col of cols) {
    const need = col.reduce((a, n) => a + nodeHeight(n) + 1, -1)
    const top = Math.max(0, Math.floor((bodyH - need) / 2))
    let acc = top
    pack(
      col,
      col.map((n) => {
        const y = acc
        acc += nodeHeight(n) + 1
        return y
      }),
      bodyH,
      ys,
    )
  }
  const align = (c: number, nb: Map<string, GEdge[]>, end: "from" | "to") => {
    const col = cols[c]!
    const desired = col.map((n) => {
      const es = nb.get(n.id) ?? []
      if (!es.length) return ys.get(n.id)!
      let s = 0
      let w = 0
      for (const e of es) {
        const k = 1 + e.conns
        s += ys.get(e[end])! * k
        w += k
      }
      return s / w
    })
    pack(col, desired, bodyH, ys)
  }
  for (let iter = 0; iter < 3; iter++) {
    for (let c = 1; c < ncol; c++) align(c, preds, "from")
    for (let c = ncol - 2; c >= 0; c--) align(c, succs, "to")
  }
  for (let c = 1; c < ncol; c++) align(c, preds, "from")
  // Center the whole drawing vertically.
  let minY = Infinity
  let maxY = -Infinity
  for (const n of g.nodes.values()) {
    const y = ys.get(n.id)
    if (y === undefined) continue
    minY = Math.min(minY, y)
    maxY = Math.max(maxY, y + nodeHeight(n) - 1)
  }
  const shift = Math.floor((bodyH - (maxY - minY + 1)) / 2) - minY
  if (shift) for (const [id, y] of ys) ys.set(id, y + shift)

  // --- Edges -------------------------------------------------------------------
  const Y = (id: string) => HEADER_ROWS + ys.get(id)!
  const node = (id: string) => g.nodes.get(id)!
  for (let c = 0; c < ncol - 1; c++) {
    const right = colX[c]! + widths[c]!
    const nextLeft = colX[c + 1]!
    const bundles = new Map<string, GEdge[]>()
    for (const e of g.edges) {
      if (node(e.from).col !== c) continue
      ;(bundles.get(e.to) ?? bundles.set(e.to, []).get(e.to)!).push(e)
    }
    const spans = [...bundles.entries()].map(([to, es]) => {
      const rows = [Y(to), ...es.map((e) => Y(e.from))]
      return { to, es, top: Math.min(...rows), bot: Math.max(...rows) }
    })
    const x0Real = right + 1
    const lo = x0Real + 1
    const hi = nextLeft - 3
    const trackOf = assignTracks(
      spans.filter((s) => s.top !== s.bot),
      Math.max(1, hi - lo + 1),
      Y,
    )
    const ntracks = Math.max(1, ...[...trackOf.values()].map((t) => t + 1))
    const trackX = (t: number) => (hi <= lo ? lo : lo + Math.round(((t + 0.5) * (hi - lo + 1)) / ntracks - 0.5))

    for (const s of spans) {
      const target = node(s.to)
      const tx = trackX(trackOf.get(s.to) ?? 0)
      const yt = Y(s.to)
      const x1 = target.kind === "dummy" ? nextLeft - 1 : nextLeft - 2
      let arrowHeat = -1
      for (const e of s.es) {
        const src = node(e.from)
        const x0 = src.kind === "dummy" ? right - 1 : x0Real
        const heat = heatLevel(e.up + e.down, e.conns)
        canvas.route(x0, Y(e.from), tx, x1, yt, heat)
        arrowHeat = Math.max(arrowHeat, heat)
      }
      if (target.kind !== "dummy") canvas.mark(x1, yt, "▸", arrowHeat)
    }
  }

  // --- Nodes -------------------------------------------------------------------
  for (let c = 0; c < ncol; c++) {
    canvas.text({ x: colX[c]!, y: 0, text: truncate(g.columns[c]!, widths[c]!), fg: theme.dim, bold: true })
    for (const n of cols[c]!) {
      const y = Y(n.id)
      const x0 = colX[c]!
      const w = widths[c]!
      if (n.kind === "dummy") {
        canvas.hline(x0 - 1, x0 + w, y, heatLevel(n.up + n.down, n.conns))
        continue
      }
      boxes.set(n.id, { x: x0, y, w, h: nodeHeight(n) })
      drawNode(canvas, n, x0, y, w)
    }
  }
  return { canvas, boxes }
}

interface Span {
  to: string
  es: GEdge[]
  top: number
  bot: number
}

/**
 * Give each edge bundle (all edges into one target) a vertical trunk track in a gap.
 *
 * When a bundle's source sits on the same row as another bundle's target, the source's
 * trunk must be left of the target's, otherwise the two horizontal runs overlap and read
 * as a merge. With enough room every bundle gets its own track in a topological order of
 * these constraints; otherwise tracks are shared by non-overlapping bundles.
 */
function assignTracks(spans: Span[], room: number, Y: (id: string) => number): Map<string, number> {
  const out = new Map<string, number>()
  if (spans.length <= room) {
    const targetRow = new Map(spans.map((s) => [Y(s.to), s.to]))
    const after = new Map<string, Set<string>>(spans.map((s) => [s.to, new Set()]))
    const indeg = new Map<string, number>(spans.map((s) => [s.to, 0]))
    for (const s of spans) {
      for (const e of s.es) {
        const other = targetRow.get(Y(e.from))
        if (other && other !== s.to && !after.get(s.to)!.has(other)) {
          after.get(s.to)!.add(other)
          indeg.set(other, indeg.get(other)! + 1)
        }
      }
    }
    const rest = [...spans].sort((a, b) => Y(a.to) - Y(b.to))
    let t = 0
    while (rest.length) {
      let i = rest.findIndex((s) => indeg.get(s.to) === 0)
      if (i < 0) i = 0 // cycle: break it
      const [s] = rest.splice(i, 1)
      out.set(s!.to, t++)
      for (const o of after.get(s!.to)!) indeg.set(o, indeg.get(o)! - 1)
    }
    return out
  }
  // Not enough room: interval-color so only overlapping trunks need separate tracks.
  const sorted = [...spans].sort((a, b) => a.top - b.top || a.bot - b.bot)
  const ends: number[] = []
  for (const s of sorted) {
    let t = ends.findIndex((end) => end < s.top)
    if (t < 0 && ends.length >= room) t = ends.indexOf(Math.min(...ends))
    if (t < 0) t = ends.push(s.bot) - 1
    else ends[t] = s.bot
    out.set(s.to, t)
  }
  return out
}

function drawNode(cv: Canvas, n: GNode, x: number, y: number, w: number) {
  const rate = n.up + n.down
  if (n.kind === "client" || n.kind === "rule") {
    const right = rate > 0 ? fmtBytes(rate) : String(n.conns)
    const rw = width(right)
    const fg = n.kind === "client" ? theme.client : theme.rule
    const label = truncate(n.label, w - rw - 1)
    cv.text({ x, y, text: label, fg })
    const used = width(label)
    if (n.kind === "rule" && n.detail && width(n.detail) <= w - rw - used - 2) {
      cv.text({ x: x + used + 1, y, text: n.detail, fg: theme.faint })
    }
    cv.text({ x: x + w - rw, y, text: right, fg: rate > 0 ? theme.text : theme.dim })
    return
  }

  // group / proxy: two rows
  const delay = fmtDelay(n.delay)
  const dw = width(delay)
  const fg =
    n.kind === "group"
      ? theme.group
      : n.label === "DIRECT"
        ? theme.direct
        : n.label.startsWith("REJECT")
          ? theme.bad
          : theme.proxy
  cv.text({ x, y, text: truncate(n.label, w - dw - 1), fg, bold: true })
  cv.text({ x: x + w - dw, y, text: delay, fg: delayColor(n.delay) })

  const down = `↓${fmtBytes(n.down)}`
  const up = `↑${fmtBytes(n.up)}`
  cv.text({ x, y: y + 1, text: down, fg: n.down > 0 ? theme.down : theme.faint })
  cv.text({ x: x + width(down) + 1, y: y + 1, text: up, fg: n.up > 0 ? theme.up : theme.faint })
  const used = width(down) + width(up) + 2
  if (n.today) {
    const t = `今日${fmtBytes(n.today.up + n.today.down)}`
    if (used + width(t) <= w) cv.text({ x: x + w - width(t), y: y + 1, text: t, fg: theme.dim })
  }
}
