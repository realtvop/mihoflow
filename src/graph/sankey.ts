import { fmtBytes, fmtDelay, truncate, width } from "../ui/format"
import { clientColor, delayColor, theme } from "../ui/theme"
import type { FEdge, FNode, Flow } from "./flow"

// ---------------------------------------------------------------------------------
// Colors as packed 0xRRGGBB ints so half-cells can be blended cheaply.

export const rgb = (hex: string) => parseInt(hex.slice(1, 7), 16)
export const hexOf = (c: number) => `#${c.toString(16).padStart(6, "0")}`
export function mix(a: number, b: number, t: number): number {
  const ch = (s: number) => {
    const x = (a >> s) & 255
    const y = (b >> s) & 255
    return Math.round(x + (y - x) * t) << s
  }
  return ch(16) | ch(8) | ch(0)
}
const BG = rgb(theme.bg)

export interface TextOp {
  x: number
  y: number
  text: string
  fg: string
  bold?: boolean
}

/**
 * Cell canvas with two layers: half-block color fills (two vertical halves per cell,
 * giving bands half-row precision) and text on top.
 */
export class SankeyCanvas {
  readonly top: Int32Array
  readonly bot: Int32Array
  readonly texts: TextOp[] = []

  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.top = new Int32Array(width * height).fill(-1)
    this.bot = new Int32Array(width * height).fill(-1)
  }

  /** Paint half-row `hy` (0 = top half of row 0) at column x, blending over what's there. */
  paint(x: number, hy: number, color: number, alpha: number) {
    const y = hy >> 1
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return
    const layer = hy & 1 ? this.bot : this.top
    const i = y * this.width + x
    const c = mix(BG, color, alpha)
    layer[i] = layer[i]! < 0 ? c : mix(layer[i]!, c, 0.7)
  }

  text(op: TextOp) {
    if (op.y < 0 || op.y >= this.height || !op.text || op.x >= this.width) return
    this.texts.push(op)
  }

  /** Plain-text rendering for tests: █ ▀ ▄ for fills, text on top. */
  toString(): string {
    const rows: string[][] = []
    for (let y = 0; y < this.height; y++) {
      const row: string[] = []
      for (let x = 0; x < this.width; x++) {
        const i = y * this.width + x
        const t = this.top[i]! >= 0
        const b = this.bot[i]! >= 0
        row.push(t && b ? "█" : t ? "▀" : b ? "▄" : " ")
      }
      rows.push(row)
    }
    for (const t of this.texts) {
      const row = rows[t.y]!
      let x = t.x
      for (const ch of t.text) {
        if (x >= this.width) break
        const w = width(ch)
        row[x] = ch
        for (let k = 1; k < w && x + k < this.width; k++) row[x + k] = ""
        x += Math.max(1, w)
      }
    }
    return rows.map((r) => r.join("").trimEnd()).join("\n")
  }
}

// ---------------------------------------------------------------------------------

export const HEADER_ROWS = 2

const ROWS: Record<FNode["kind"], number> = { client: 2, group: 2, chain: 3, exit: 3 }

export function nodeColor(n: FNode): string {
  switch (n.kind) {
    case "client":
      return clientColor(n.name)
    case "group":
      return theme.group
    case "chain":
      return theme.chain
    case "exit":
      if (n.name === "DIRECT") return theme.direct
      if (n.name.startsWith("REJECT")) return theme.bad
      return theme.proxy
  }
}

/** Absolute log scale (stable across frames): 100 B/s → 0.12, 10 MB/s → 1. */
export function activity(rate: number): number {
  if (rate <= 0) return 0
  return Math.min(1, Math.max(0.12, (Math.log10(rate) - 2) / 5))
}

export interface Box {
  x: number
  y: number
  w: number
  h: number
  col: number
}

export interface SankeyLayout {
  canvas: SankeyCanvas
  boxes: Map<string, Box>
  /** Node ids per column in display order (for keyboard navigation). */
  columns: string[][]
}

export interface SankeyOptions {
  /** When set, only these node / edge keys (`from\0to`) are drawn at full strength. */
  highlight?: { nodes: Set<string>; edges: Set<string> }
  selected?: string
}

export const edgeKey = (e: FEdge) => `${e.from}\u0000${e.to}`

function columnTitle(c: number, n: number): string {
  if (c === 0) return "来源"
  if (c === n - 1) return "出口"
  if (c === 1) return "入口策略组"
  return n > 4 ? `依赖 ${c - 1}` : "依赖"
}

function columnWidths(cols: FNode[][], total: number) {
  const n = cols.length
  const want = cols.map((col, c) => {
    const kind = c === 0 ? "client" : c === n - 1 ? "exit" : "group"
    const [min, max] = kind === "client" ? [12, 18] : kind === "exit" ? [20, 34] : [12, 20]
    let w = min
    for (const node of col) w = Math.max(w, width(node.name) + (kind === "exit" ? 7 : 1))
    return Math.min(max, w)
  })
  const mins = want.map((_, c) => (c === 0 ? 8 : c === n - 1 ? 14 : 9))
  // Each column also owns a 1-cell bar on each side.
  const gapWeights = Array.from({ length: Math.max(0, n - 1) }, (_, i) => (i === 0 ? 2.5 : 1))
  const minGap = 4
  const sum = () => want.reduce((a, b) => a + b + 2, 0)
  while (sum() + minGap * (n - 1) > total) {
    let idx = -1
    let slack = 0
    want.forEach((w, i) => {
      if (w - mins[i]! > slack) {
        slack = w - mins[i]!
        idx = i
      }
    })
    if (idx < 0) break
    want[idx]!--
  }
  const free = Math.max(minGap * (n - 1), total - sum())
  const wsum = gapWeights.reduce((a, b) => a + b, 0) || 1
  const gaps = gapWeights.map((g) => Math.max(minGap, Math.floor((free * g) / wsum)))
  const xs: number[] = []
  let x = 1
  for (let c = 0; c < n; c++) {
    xs.push(x)
    x += want[c]! + 2 + (gaps[c] ?? 0)
  }
  return { xs, widths: want }
}

export function layoutSankey(flow: Flow, totalWidth: number, totalHeight: number, opts: SankeyOptions = {}): SankeyLayout {
  const canvas = new SankeyCanvas(totalWidth, totalHeight)
  const boxes = new Map<string, Box>()
  const bodyH = totalHeight - HEADER_ROWS
  const ncols = flow.ncols
  const cols: FNode[][] = Array.from({ length: ncols }, () => [])
  for (const n of flow.nodes.values()) cols[n.col]?.push(n)
  for (const col of cols) col.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))
  const columns = cols.map((c) => c.map((n) => n.id))
  if (bodyH < 3 || !flow.nodes.size) return { canvas, boxes, columns }

  const { xs, widths } = columnWidths(cols, totalWidth)

  // --- Fixed slots: config / IP order, evenly spread, centered -----------------------
  for (let c = 0; c < ncols; c++) {
    const col = cols[c]!
    let fit = col.length
    while (fit > 0 && col.slice(0, fit).reduce((a, n) => a + ROWS[n.kind], 0) > bodyH) fit--
    const shown = col.slice(0, fit)
    const rows = shown.reduce((a, n) => a + ROWS[n.kind], 0)
    // Spread sparse columns out so bands fan smoothly instead of funnelling into one spot.
    const gap = shown.length > 1 ? Math.min(6, Math.floor((bodyH - rows) / (shown.length + 1))) : 0
    const total = rows + gap * Math.max(0, shown.length - 1)
    let y = HEADER_ROWS + Math.max(0, Math.floor((bodyH - total) / 2))
    for (const n of shown) {
      boxes.set(n.id, { x: xs[c]!, y, w: widths[c]!, h: ROWS[n.kind], col: c })
      y += ROWS[n.kind] + gap
    }
    if (fit < col.length) {
      canvas.text({ x: xs[c]!, y: totalHeight - 1, text: `+${col.length - fit} 未显示`, fg: theme.dim })
    }
  }

  const hl = opts.highlight
  const visible = flow.edges.filter((e) => boxes.has(e.from) && boxes.has(e.to))

  // --- Ports: stack bands on each node edge, ordered by the other end's position -----
  const outs = new Map<string, FEdge[]>()
  const ins = new Map<string, FEdge[]>()
  for (const e of visible) {
    ;(outs.get(e.from) ?? outs.set(e.from, []).get(e.from)!).push(e)
    ;(ins.get(e.to) ?? ins.set(e.to, []).get(e.to)!).push(e)
  }
  const port = new Map<FEdge, { a: number; ta: number; b: number; tb: number }>()
  const ensure = (e: FEdge) => port.get(e) ?? port.set(e, { a: 0, ta: 1, b: 0, tb: 1 }).get(e)!
  const rate = (e: FEdge) => e.up + e.down
  const assign = (id: string, list: FEdge[] | undefined, side: "a" | "b") => {
    if (!list?.length) return
    const box = boxes.get(id)!
    const other = (e: FEdge) => boxes.get(side === "a" ? e.to : e.from)!
    list.sort((p, q) => other(p).y - other(q).y || other(p).col - other(q).col)
    const H = box.h * 2
    const total = list.reduce((s, e) => s + rate(e), 0)
    const idle = list.filter((e) => rate(e) === 0).length
    const active = list.length - idle
    const use = Math.max(list.length, Math.round(H * activity(total)) + idle)
    const share = Math.max(active, use - idle)
    let off = box.y * 2 + Math.max(0, Math.floor((H - use) / 2))
    for (const e of list) {
      const t = rate(e) > 0 && total > 0 ? Math.max(1, Math.round((share * rate(e)) / total)) : 1
      const p = ensure(e)
      if (side === "a") Object.assign(p, { a: off, ta: t })
      else Object.assign(p, { b: off, tb: t })
      off += t
    }
  }
  for (const id of boxes.keys()) {
    assign(id, outs.get(id), "a")
    assign(id, ins.get(id), "b")
  }

  // --- Lanes for bands that skip columns: route through free space in between -------
  const occ = cols.map(() => new Uint8Array(totalHeight * 2))
  for (const b of boxes.values()) for (let h = b.y * 2 - 1; h < (b.y + b.h) * 2 + 1; h++) if (h >= 0) occ[b.col]![h] = 1
  const lanes = new Map<FEdge, Map<number, number>>()
  const long = visible.filter((e) => boxes.get(e.to)!.col - boxes.get(e.from)!.col > 1)
  long.sort((p, q) => port.get(p)!.b - port.get(q)!.b)
  for (const e of long) {
    const p = port.get(e)!
    const t = p.tb
    const m = new Map<number, number>()
    let want = p.b
    for (let c = boxes.get(e.from)!.col + 1; c < boxes.get(e.to)!.col; c++) {
      const o = occ[c]!
      const free = (y: number) => {
        if (y < HEADER_ROWS * 2 || y + t > totalHeight * 2) return false
        for (let k = 0; k < t; k++) if (o[y + k]) return false
        return true
      }
      let y = want
      for (let d = 0; d < totalHeight * 2; d++) {
        if (free(want + d)) {
          y = want + d
          break
        }
        if (free(want - d)) {
          y = want - d
          break
        }
      }
      for (let k = 0; k < t; k++) o[y + k] = 1
      m.set(c, y)
      want = y
    }
    lanes.set(e, m)
  }

  // --- Bands ---------------------------------------------------------------------------
  const ss = (t: number) => t * t * (3 - 2 * t)
  const leftBar = (c: number) => xs[c]! - 1
  const rightBar = (c: number) => xs[c]! + widths[c]!
  /** Smooth ribbon from (x0,y0,t0) to (x1,y1,t1); each column also covers the step from the previous one so steep bands stay connected. */
  const curve = (
    x0: number,
    y0: number,
    t0: number,
    x1: number,
    y1: number,
    t1: number,
    draw: (x: number, from: number, to: number) => void,
  ) => {
    if (x1 < x0) return
    let prev = y0
    for (let x = x0; x <= x1; x++) {
      const k = x1 === x0 ? 1 : ss((x - x0) / (x1 - x0))
      const y = Math.round(y0 + (y1 - y0) * k)
      const t = Math.max(1, Math.round(t0 + (t1 - t0) * k))
      const lo = Math.min(y, prev + (y > prev ? 1 : 0))
      const hi = Math.max(y + t, prev + (y < prev ? 0 : 1)) - 1
      draw(x, Math.min(lo, y), Math.max(hi, y + t - 1))
      prev = y
    }
  }
  const order = [...visible].sort((p, q) => rate(p) - rate(q) || p.conns - q.conns)
  for (const e of order) {
    const from = flow.nodes.get(e.from)!
    const to = flow.nodes.get(e.to)!
    const bf = boxes.get(e.from)!
    const bt = boxes.get(e.to)!
    const p = port.get(e)!
    const color = rgb(
      from.kind === "client"
        ? clientColor(from.name)
        : e.dialer
          ? theme.chain
          : to.name === "DIRECT"
            ? theme.direct
            : theme.flowProxy,
    )
    let alpha = rate(e) > 0 ? 0.35 + 0.6 * activity(rate(e)) : e.conns > 0 ? 0.24 : 0.13
    if (hl && !hl.edges.has(edgeKey(e))) alpha *= 0.18
    const draw = (x: number, from: number, to: number) => {
      if (e.dialer && x % 2) return
      for (let h = from; h <= to; h++) canvas.paint(x, h, color, alpha)
    }
    const lane = lanes.get(e)
    let x = rightBar(bf.col) + 1
    let y = p.a
    let t = p.ta
    for (let c = bf.col + 1; c < bt.col; c++) {
      const ly = lane!.get(c)!
      curve(x, y, t, leftBar(c) - 1, ly, p.tb, draw)
      for (let xx = leftBar(c); xx <= rightBar(c); xx++) draw(xx, ly, ly + p.tb - 1)
      x = rightBar(c) + 1
      y = ly
      t = p.tb
    }
    curve(x, y, t, leftBar(bt.col) - 1, p.b, p.tb, draw)
  }

  // --- Nodes ---------------------------------------------------------------------------
  for (let c = 0; c < ncols; c++) {
    canvas.text({ x: xs[c]!, y: 0, text: truncate(columnTitle(c, ncols), widths[c]!), fg: theme.dim, bold: true })
  }
  for (const [id, b] of boxes) {
    const n = flow.nodes.get(id)!
    const dim = hl ? !hl.nodes.has(id) : false
    const color = nodeColor(n)
    const barColor = rgb(color)
    const barAlpha = dim ? 0.12 : n.up + n.down > 0 ? 0.55 : 0.3
    for (let h = 0; h < b.h * 2; h++) {
      if (n.kind !== "client") canvas.paint(b.x - 1, b.y * 2 + h, barColor, barAlpha)
      if (n.kind !== "exit") canvas.paint(b.x + b.w, b.y * 2 + h, barColor, barAlpha)
    }
    drawNode(canvas, n, b, dim, opts.selected === id)
  }
  return { canvas, boxes, columns }
}

function drawNode(cv: SankeyCanvas, n: FNode, b: Box, dim: boolean, selected: boolean) {
  const { x, y, w } = b
  const fade = (c: string) => (dim ? theme.faint : c)
  const name = selected ? `▶ ${n.name}` : n.name
  const color = nodeColor(n)
  const down = `↓${fmtBytes(n.down)}`
  const up = `↑${fmtBytes(n.up)}`
  const rateRow = (row: number, maxW: number) => {
    cv.text({ x, y: row, text: down, fg: fade(n.down > 0 ? theme.down : theme.faint) })
    if (width(down) + 1 + width(up) <= maxW) cv.text({ x: x + width(down) + 1, y: row, text: up, fg: fade(n.up > 0 ? theme.up : theme.faint) })
  }

  if (n.kind === "client") {
    cv.text({ x, y, text: truncate(name, w), fg: fade(color), bold: true })
    rateRow(y + 1, w)
    return
  }

  const delay = fmtDelay(n.delay)
  const dw = width(delay)
  if (n.kind === "exit") {
    cv.text({ x, y, text: truncate(name, w - dw - 1), fg: fade(color), bold: true })
    cv.text({ x: x + w - dw, y, text: delay, fg: fade(delayColor(n.delay)) })
    rateRow(y + 1, w)
    const today = n.today ? `今日${fmtBytes(n.today.up + n.today.down)}` : ""
    const conns = `${n.conns} 连接`
    cv.text({ x, y: y + 2, text: conns, fg: fade(theme.dim) })
    if (today && width(conns) + 1 + width(today) <= w) cv.text({ x: x + w - width(today), y: y + 2, text: today, fg: fade(theme.dim) })
    return
  }

  // group / chain
  cv.text({ x, y, text: truncate(name, w), fg: fade(color), bold: true })
  cv.text({ x: x + w - dw, y: y + 1, text: delay, fg: fade(delayColor(n.delay)) })
  rateRow(y + 1, w - dw - 1)
  if (n.kind === "chain" && n.dialer) {
    cv.text({ x, y: y + 2, text: truncate(`⇢ ${n.dialer}`, w), fg: fade(theme.chain) })
  }
}
