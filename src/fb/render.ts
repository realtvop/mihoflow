import { type Canvas, GlobalFonts, type SKRSContext2D, createCanvas } from "@napi-rs/canvas"
import type { Snapshot } from "../app/store"
import { type Flow, type FNode, connThrough } from "../graph/flow"
import { type SankeyGeometry, computeSankey, nodeColor } from "../graph/sankey"
import { connected } from "../graph/flow"
import { fmtBytes, fmtDelay, fmtRate } from "../ui/format"
import { ruleText } from "../ui/rules"
import { delayColor, theme } from "../ui/theme"

const CJK = [
  "Noto Sans CJK SC",
  "Noto Sans SC",
  "Source Han Sans SC",
  "PingFang SC",
  "Hiragino Sans GB",
  "WenQuanYi Micro Hei",
  "WenQuanYi Zen Hei",
  "Droid Sans Fallback",
]
const EMOJI = ["Noto Color Emoji", "Apple Color Emoji", "Twemoji", "Symbola"]
const q = (fs: string[]) => fs.map((f) => `"${f}"`).join(", ")
const SANS = `"Inter", "DejaVu Sans", ${q(CJK)}, ${q(EMOJI)}, sans-serif`
const MONO = `"JetBrains Mono", "DejaVu Sans Mono", "Menlo", "Liberation Mono", ${q(CJK)}, ${q(EMOJI)}, monospace`

/** Register extra font files and report whether a CJK-capable family is available. */
export function setupFonts(extra: string[] = []): { cjk: boolean; emoji: boolean } {
  for (const f of extra) GlobalFonts.registerFromPath(f)
  const fams = new Set(GlobalFonts.families.map((f) => f.family))
  return { cjk: CJK.some((f) => fams.has(f)), emoji: EMOJI.some((f) => fams.has(f)) }
}

export interface FbViewState {
  selected: string | null
  showConns: boolean
  url: string
  testUrl: string
  /** Shown at the bottom right (e.g. missing fonts); keep it ASCII. */
  notice?: string
}

const alphaHex = (hex: string, a: number) => {
  const v = parseInt(hex.slice(1, 7), 16)
  return `rgba(${(v >> 16) & 255},${(v >> 8) & 255},${v & 255},${a.toFixed(3)})`
}

export class FbRenderer {
  readonly canvas: Canvas
  private g: SKRSContext2D
  /** UI scale relative to 1920×1080. */
  readonly k: number
  /** Geometry of the last frame, for keyboard navigation. */
  geometry: SankeyGeometry | null = null

  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.canvas = createCanvas(width, height)
    this.g = this.canvas.getContext("2d")
    this.k = Math.max(0.5, Math.min(width / 1920, height / 1080))
  }

  private font(px: number, weight: 400 | 600 = 400, mono = false) {
    this.g.font = `${weight === 600 ? "bold " : ""}${Math.round(px * this.k)}px ${mono ? MONO : SANS}`
  }

  private text(s: string, x: number, y: number, color: string, maxW?: number, align: "left" | "right" = "left") {
    const g = this.g
    g.fillStyle = color
    g.textAlign = align
    g.fillText(maxW !== undefined ? this.fit(s, maxW) : s, x, y)
    g.textAlign = "left"
  }

  private fit(s: string, maxW: number): string {
    if (maxW <= 0) return ""
    if (this.g.measureText(s).width <= maxW) return s
    const chars = [...new Intl.Segmenter().segment(s)].map((x) => x.segment)
    let lo = 0
    let hi = chars.length
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (this.g.measureText(chars.slice(0, mid).join("") + "…").width <= maxW) lo = mid
      else hi = mid - 1
    }
    return chars.slice(0, lo).join("") + "…"
  }

  private roundRect(x: number, y: number, w: number, h: number, r: number) {
    const g = this.g
    g.beginPath()
    g.roundRect(x, y, w, h, r)
  }

  render(snap: Snapshot, flow: Flow, view: FbViewState): Uint8Array {
    const { g, k, width: W, height: H } = this
    g.fillStyle = theme.bg
    g.fillRect(0, 0, W, H)
    g.textBaseline = "middle"

    const pad = Math.round(24 * k)
    const headerH = Math.round(118 * k)
    const footerH = Math.round(34 * k)
    const rowH = Math.round(30 * k)
    const rows = view.showConns ? Math.max(3, Math.min(10, Math.floor((H * 0.24) / rowH) - 1)) : 0
    const tableH = rows ? rowH * (rows + 1) + Math.round(28 * k) : 0

    this.drawHeader(snap, view, pad, pad, W - 2 * pad, headerH)
    const flowY = pad + headerH + Math.round(14 * k)
    const flowH = H - flowY - footerH - (tableH ? tableH + Math.round(14 * k) : 0) - Math.round(8 * k)
    this.drawFlow(snap, flow, view, pad, flowY, W - 2 * pad, flowH)
    if (tableH) this.drawTable(snap, view, pad, H - footerH - tableH, W - 2 * pad, tableH, rows, rowH)
    this.drawFooter(snap, view, pad, H - footerH, W - 2 * pad, footerH)
    return this.canvas.data()
  }

  // --- Header --------------------------------------------------------------------------

  private drawHeader(snap: Snapshot, view: FbViewState, x: number, y: number, w: number, h: number) {
    const { g, k } = this
    g.fillStyle = theme.panel
    this.roundRect(x, y, w, h, 12 * k)
    g.fill()

    const ix = x + 22 * k
    const line1 = y + 30 * k
    this.font(22, 600)
    this.text("mihoflow", ix, line1, theme.text)
    const dot = snap.status === "ok" ? theme.good : snap.status === "error" ? theme.bad : theme.warn
    g.fillStyle = dot
    g.beginPath()
    g.arc(ix + 128 * k, line1, 6 * k, 0, Math.PI * 2)
    g.fill()
    this.font(16)
    const conns = snap.samples.filter((s) => s.conn.metadata.type !== "Inner").length
    const meta = [view.url, `mihomo ${snap.version ?? "?"}`, `${conns} 连接`, snap.memory !== undefined ? `内存 ${fmtBytes(snap.memory)}` : ""]
      .filter(Boolean)
      .join("   ·   ")
    this.text(meta, ix + 148 * k, line1, theme.dim, w * 0.6)
    if (snap.status === "error") this.text(`✗ ${snap.error ?? "error"}`, x + w - 22 * k, line1, theme.bad, w * 0.3, "right")
    else this.text(new Date().toLocaleTimeString("zh-CN", { hour12: false }), x + w - 22 * k, line1, theme.dim, 200 * k, "right")

    // Stats row
    const line2 = y + 82 * k
    let cx = ix
    const stat = (label: string, down: string, up: string, extra?: string) => {
      this.font(15)
      this.text(label, cx, line2 - 1 * k, theme.dim)
      cx += g.measureText(label).width + 14 * k
      this.font(28, 600, true)
      this.text(`↓${down}`, cx, line2, theme.down)
      cx += g.measureText(`↓${down}`).width + 18 * k
      this.text(`↑${up}`, cx, line2, theme.up)
      cx += g.measureText(`↑${up}`).width + 14 * k
      if (extra) {
        this.font(15)
        this.text(extra, cx, line2 + 2 * k, theme.dim)
        cx += g.measureText(extra).width
      }
      cx += 44 * k
    }
    stat("实时", fmtRate(snap.rate.down), fmtRate(snap.rate.up))

    // Sparkline (area) of recent core-wide rates.
    const sw = Math.min(420 * k, w * 0.24)
    const sh = 46 * k
    const sx = cx
    const sy = line2 - sh / 2
    const hist = snap.history.slice(-120)
    const max = Math.max(1024, ...hist.map((p) => Math.max(p.down, p.up)))
    const series = (pick: (p: { up: number; down: number }) => number, color: string, fill: boolean) => {
      if (hist.length < 2) return
      g.beginPath()
      hist.forEach((p, i) => {
        const px = sx + (sw * (i + 120 - hist.length)) / 119
        const py = sy + sh - (pick(p) / max) * sh
        if (i === 0) g.moveTo(px, py)
        else g.lineTo(px, py)
      })
      if (fill) {
        g.lineTo(sx + sw, sy + sh)
        g.lineTo(sx + (sw * (120 - hist.length)) / 119, sy + sh)
        g.closePath()
        g.fillStyle = alphaHex(color, 0.22)
        g.fill()
      } else {
        g.strokeStyle = alphaHex(color, 0.9)
        g.lineWidth = 1.5 * k
        g.stroke()
      }
    }
    g.strokeStyle = theme.border
    g.lineWidth = 1
    g.beginPath()
    g.moveTo(sx, sy + sh + 0.5)
    g.lineTo(sx + sw, sy + sh + 0.5)
    g.stroke()
    series((p) => p.down, theme.down, true)
    series((p) => p.down, theme.down, false)
    series((p) => p.up, theme.up, false)
    cx += sw + 44 * k

    const t = snap.today.total
    const partial = snap.today.partialSince !== null ? `自 ${new Date(snap.today.partialSince).toTimeString().slice(0, 5)} 起` : undefined
    stat("今日", fmtBytes(t.down), fmtBytes(t.up), partial)
    stat("启动以来", fmtBytes(snap.coreTotal.down), fmtBytes(snap.coreTotal.up))
  }

  // --- Flow ----------------------------------------------------------------------------

  private drawFlow(snap: Snapshot, flow: Flow, view: FbViewState, x: number, y: number, w: number, h: number) {
    const { g, k } = this
    g.fillStyle = theme.panel
    this.roundRect(x, y, w, h, 12 * k)
    g.fill()

    const cw = 12 * k
    const ch = 26 * k
    const hh = ch / 2
    const ox = x + 16 * k
    const oy = y + 12 * k
    const cols = Math.floor((w - 32 * k) / cw) - 2
    const rows = Math.floor((h - 20 * k) / ch)
    const sel = view.selected && flow.nodes.has(view.selected) ? view.selected : null
    const geo = computeSankey(flow, cols, rows, { columnExtra: 6, ...(sel ? { selected: sel, highlight: connected(flow, sel) } : {}) })
    this.geometry = geo
    const px = (cx: number) => ox + cx * cw
    const py = (hy: number) => oy + hy * hh

    // Column titles
    this.font(15, 600)
    geo.titles.forEach((t, c) => {
      if (geo.xs[c] !== undefined) this.text(t, px(geo.xs[c]!), py(1), theme.dim, geo.widths[c]! * cw)
    })

    // Bands
    for (const band of geo.bands) {
      const fill = alphaHex(band.color, Math.min(1, band.alpha * 0.95))
      for (const s of band.segments) {
        if (s.kind === "line") {
          if (band.dotted) continue
          g.fillStyle = fill
          g.fillRect(px(s.x0) - 3 * k, py(s.y), px(s.x1 + 1) - px(s.x0) + 6 * k, s.t * hh)
          continue
        }
        if (s.x1 < s.x0) continue
        const x0 = px(s.x0) - 3 * k
        const x1 = px(s.x1 + 1) + 3 * k
        const mx = (x0 + x1) / 2
        const ya = py(s.y0)
        const yb = py(s.y1)
        const ta = s.t0 * hh
        const tb = s.t1 * hh
        if (band.dotted) {
          g.save()
          g.setLineDash([10 * k, 7 * k])
          g.lineWidth = Math.max(2 * k, (ta + tb) / 2)
          g.strokeStyle = fill
          g.beginPath()
          g.moveTo(x0, ya + ta / 2)
          g.bezierCurveTo(mx, ya + ta / 2, mx, yb + tb / 2, x1, yb + tb / 2)
          g.stroke()
          g.restore()
          continue
        }
        g.fillStyle = fill
        g.beginPath()
        g.moveTo(x0, ya)
        g.bezierCurveTo(mx, ya, mx, yb, x1, yb)
        g.lineTo(x1, yb + tb)
        g.bezierCurveTo(mx, yb + tb, mx, ya + ta, x0, ya + ta)
        g.closePath()
        g.fill()
      }
    }

    // Nodes
    for (const [id, b] of geo.boxes) {
      const n = flow.nodes.get(id)!
      const dim = geo.dimmed.has(id)
      const color = nodeColor(n)
      const bx = px(b.x) - 4 * k
      const by = py(b.y * 2) + 2 * k
      const bw = b.w * cw + 8 * k
      const bh = b.h * ch - 4 * k
      g.fillStyle = dim ? theme.bg : "#1b1f2b"
      this.roundRect(bx, by, bw, bh, 7 * k)
      g.fill()
      g.lineWidth = (id === sel ? 2 : 1) * k
      g.strokeStyle = id === sel ? theme.accent : alphaHex(color, dim ? 0.12 : 0.4)
      g.stroke()
      // port bars
      g.fillStyle = alphaHex(color, dim ? 0.15 : n.up + n.down > 0 ? 0.95 : 0.55)
      if (n.kind !== "client") {
        this.roundRect(px(b.x) - 10 * k, by, 5 * k, bh, 2.5 * k)
        g.fill()
      }
      if (n.kind !== "exit") {
        this.roundRect(px(b.x + b.w) + 5 * k, by, 5 * k, bh, 2.5 * k)
        g.fill()
      }
      this.drawNode(n, bx + 10 * k, by, bw - 20 * k, ch, dim)
    }
    if (!geo.boxes.size) {
      this.font(18)
      this.text(snap.status === "error" ? "无法连接 mihomo" : "等待数据…", x + w / 2, y + h / 2, theme.dim, undefined, "left")
    }
    geo.hidden.forEach((n, c) => {
      if (!n || geo.xs[c] === undefined) return
      this.font(13)
      this.text(`+${n} 未显示`, px(geo.xs[c]!), y + h - 12 * k, theme.dim)
    })
  }

  private drawNode(n: FNode, x: number, y: number, w: number, ch: number, dim: boolean) {
    const fade = (c: string) => (dim ? theme.faint : c)
    const r0 = y + ch * 0.5
    const r1 = y + ch * 1.42
    const r2 = y + ch * 2.32
    const color = nodeColor(n)
    const delay = n.kind === "client" ? "" : fmtDelay(n.delay)
    this.font(14, 400, true)
    const dw = delay ? this.g.measureText(delay).width + 8 * this.k : 0
    if (delay) this.text(delay, x + w, r0, fade(delayColor(n.delay)), undefined, "right")
    this.font(17, 600)
    this.text(n.name, x, r0, fade(color), w - dw)

    this.font(14, 400, true)
    const down = `↓${fmtBytes(n.down)}`
    const up = `↑${fmtBytes(n.up)}`
    this.text(down, x, r1, fade(n.down > 0 ? theme.down : theme.faint))
    const dx = this.g.measureText(down).width + 10 * this.k
    this.text(up, x + dx, r1, fade(n.up > 0 ? theme.up : theme.faint))
    if (n.today && n.kind === "group") {
      const used = dx + this.g.measureText(up).width
      this.font(13)
      const t = `今日 ${fmtBytes(n.today.up + n.today.down)}`
      if (used + this.g.measureText(t).width + 12 * this.k <= w) this.text(t, x + w, r1, fade(theme.dim), undefined, "right")
    }
    if (n.kind === "chain" && n.dialer) {
      this.font(14)
      this.text(`⇢ ${n.dialer}`, x, r2, fade(theme.chain), w)
    }
    if (n.kind === "exit") {
      this.font(13)
      this.text(`${n.conns} 连接`, x, r2, fade(theme.dim))
      if (n.today) this.text(`今日 ${fmtBytes(n.today.up + n.today.down)}`, x + w, r2, fade(theme.dim), undefined, "right")
    }
  }

  // --- Connections table ---------------------------------------------------------------

  private drawTable(snap: Snapshot, view: FbViewState, x: number, y: number, w: number, h: number, rows: number, rowH: number) {
    const { g, k } = this
    g.fillStyle = theme.panel
    this.roundRect(x, y, w, h, 12 * k)
    g.fill()
    const through = view.selected
    const list = snap.samples
      .filter((s) => (through ? connThrough(s, through) : s.conn.metadata.type !== "Inner"))
      .sort(
        (a, b) =>
          b.rateDown + b.rateUp - (a.rateDown + a.rateUp) ||
          b.conn.download + b.conn.upload - (a.conn.download + a.conn.upload),
      )
      .slice(0, rows)

    const ix = x + 22 * k
    const iw = w - 44 * k
    const cols = [
      { t: "目标", w: 0.26 },
      { t: "来源", w: 0.11 },
      { t: "规则", w: 0.15 },
      { t: "链路", w: 0.27 },
      { t: "下行", w: 0.07, r: true },
      { t: "上行", w: 0.07, r: true },
      { t: "累计", w: 0.07, r: true },
    ]
    const colX: number[] = []
    let acc = ix
    for (const c of cols) {
      colX.push(acc)
      acc += c.w * iw
    }
    const cell = (i: number, s: string, yy: number, color: string) => {
      const c = cols[i]!
      const cw = c.w * iw - 14 * k
      if (c.r) this.text(s, colX[i]! + c.w * iw - 14 * k, yy, color, cw, "right")
      else this.text(s, colX[i]!, yy, color, cw)
    }
    const hy = y + 14 * k + rowH / 2
    this.font(14, 600)
    const title = through ? `经过 ${through.slice(2)} 的连接` : "活动连接"
    cols.forEach((_, i) => cell(i, i === 0 ? title : cols[i]!.t, hy, theme.dim))
    g.fillStyle = theme.border
    g.fillRect(ix, hy + rowH / 2, iw, 1)

    list.forEach((s, r) => {
      const yy = hy + rowH * (r + 1)
      const m = s.conn.metadata
      const active = s.rateDown + s.rateUp > 0
      this.font(15)
      cell(0, `${m.host || m.sniffHost || m.destinationIP}:${m.destinationPort}`, yy, active ? theme.text : theme.dim)
      cell(1, m.sourceIP || m.inboundName || "-", yy, theme.client)
      cell(2, ruleText(s.conn.rule, s.conn.rulePayload), yy, theme.rule)
      cell(3, [...s.conn.chains].reverse().join(" → "), yy, theme.group)
      this.font(15, 400, true)
      cell(4, fmtRate(s.rateDown), yy, s.rateDown > 0 ? theme.down : theme.faint)
      cell(5, fmtRate(s.rateUp), yy, s.rateUp > 0 ? theme.up : theme.faint)
      cell(6, fmtBytes(s.conn.download + s.conn.upload), yy, theme.dim)
    })
  }

  // --- Footer --------------------------------------------------------------------------

  private drawFooter(snap: Snapshot, view: FbViewState, x: number, y: number, w: number, h: number) {
    const { g, k } = this
    const cy = y + h / 2
    let cx = x + 6 * k
    const key = (kk: string, label: string) => {
      this.font(14, 600, true)
      this.text(kk, cx, cy, theme.accent)
      cx += g.measureText(kk).width + 8 * k
      this.font(14)
      this.text(label, cx, cy, theme.dim)
      cx += g.measureText(label).width + 26 * k
    }
    key("q", "退出")
    key("←↑↓→", view.selected ? "移动选中" : "选中节点")
    if (view.selected) key("Esc", "取消选中")
    key("l", view.showConns ? "隐藏连接列表" : "显示连接列表")
    key("t", "测延迟")
    if (view.notice) {
      this.font(14, 600)
      this.text(view.notice, x + w - 6 * k, cy, theme.warn, w * 0.45, "right")
    }
    this.font(14)
    if (snap.testing) this.text(`测速中 ${snap.testing.done}/${snap.testing.total}`, cx, cy, theme.warn)
    else if (snap.lastTestAt)
      this.text(`上次测速 ${new Date(snap.lastTestAt).toTimeString().slice(0, 8)} · ${view.testUrl}`, cx, cy, theme.faint, x + w - cx)
  }
}
