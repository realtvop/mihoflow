import { width } from "../ui/format"

export const U = 1
export const D = 2
export const L = 4
export const R = 8

const ROUND: Record<number, string> = {
  [L]: "─",
  [R]: "─",
  [L | R]: "─",
  [U]: "│",
  [D]: "│",
  [U | D]: "│",
  [R | D]: "╭",
  [L | D]: "╮",
  [R | U]: "╰",
  [L | U]: "╯",
  [L | R | D]: "┬",
  [L | R | U]: "┴",
  [U | D | R]: "├",
  [U | D | L]: "┤",
  [U | D | L | R]: "┼",
}

export interface TextOp {
  x: number
  y: number
  text: string
  fg: string
  bold?: boolean
  dim?: boolean
}

/**
 * Character canvas made of two layers: box-drawing lines (merged per cell from
 * direction bits, colored by the hottest edge through the cell) and text on top.
 */
export class Canvas {
  readonly bits: Uint8Array
  readonly heat: Int8Array
  readonly marks = new Map<number, { ch: string; heat: number }>()
  readonly texts: TextOp[] = []

  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.bits = new Uint8Array(width * height)
    this.heat = new Int8Array(width * height).fill(-1)
  }

  private inside(x: number, y: number) {
    return x >= 0 && y >= 0 && x < this.width && y < this.height
  }

  private set(x: number, y: number, b: number, heat: number) {
    if (!this.inside(x, y)) return
    const i = y * this.width + x
    this.bits[i]! |= b
    if (heat > this.heat[i]!) this.heat[i] = heat
  }

  hline(x0: number, x1: number, y: number, heat: number) {
    if (x0 === x1) return
    const [a, b] = x0 < x1 ? [x0, x1] : [x1, x0]
    for (let x = a; x <= b; x++) this.set(x, y, (x > a ? L : 0) | (x < b ? R : 0), heat)
  }

  vline(x: number, y0: number, y1: number, heat: number) {
    if (y0 === y1) return
    const [a, b] = y0 < y1 ? [y0, y1] : [y1, y0]
    for (let y = a; y <= b; y++) this.set(x, y, (y > a ? U : 0) | (y < b ? D : 0), heat)
  }

  /** Orthogonal route: right from (x0,y0) to trunk column tx, vertical to y1, right to x1. */
  route(x0: number, y0: number, tx: number, x1: number, y1: number, heat: number) {
    this.hline(x0, tx, y0, heat)
    this.vline(tx, y0, y1, heat)
    this.hline(tx, x1, y1, heat)
    if (y0 === y1 && x0 === tx && tx === x1) this.set(x0, y0, L | R, heat)
  }

  /** Replace the line glyph at a cell (e.g. an arrow head). */
  mark(x: number, y: number, ch: string, heat: number) {
    if (!this.inside(x, y)) return
    const i = y * this.width + x
    const prev = this.marks.get(i)
    this.marks.set(i, { ch, heat: Math.max(heat, prev?.heat ?? -1, this.heat[i]!) })
  }

  text(op: TextOp) {
    if (op.y < 0 || op.y >= this.height || !op.text) return
    this.texts.push(op)
  }

  /** Line glyph and heat at a cell, or null when empty. */
  lineAt(x: number, y: number): { ch: string; heat: number } | null {
    const i = y * this.width + x
    const m = this.marks.get(i)
    if (m) return m
    const b = this.bits[i]!
    if (!b) return null
    return { ch: ROUND[b] ?? "┼", heat: this.heat[i]! }
  }

  /** Plain-text rendering, for tests and debugging. */
  toString(): string {
    const rows: string[][] = []
    for (let y = 0; y < this.height; y++) {
      const row: string[] = []
      for (let x = 0; x < this.width; x++) row.push(this.lineAt(x, y)?.ch ?? " ")
      rows.push(row)
    }
    for (const t of this.texts) {
      const row = rows[t.y]!
      let x = t.x
      for (const ch of t.text) {
        const w = width(ch)
        if (x >= this.width) break
        row[x] = ch
        for (let k = 1; k < w && x + k < this.width; k++) row[x + k] = ""
        x += Math.max(1, w)
      }
    }
    return rows.map((r) => r.join("").trimEnd()).join("\n")
  }
}
