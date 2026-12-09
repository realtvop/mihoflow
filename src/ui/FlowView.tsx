import { type OptimizedBuffer, RGBA, TextAttributes } from "@opentui/core"
import { useRef } from "react"
import type { Snapshot } from "../app/store"
import { type Layout, layoutGraph, maxRowsFor } from "../graph/layout"
import { buildGraph } from "../graph/model"
import { theme } from "./theme"

const rgbaCache = new Map<string, RGBA>()
const rgba = (hex: string) => {
  let c = rgbaCache.get(hex)
  if (!c) rgbaCache.set(hex, (c = RGBA.fromHex(hex)))
  return c
}

interface Cache {
  key: string
  layout: Layout
}

export function drawLayout(buf: OptimizedBuffer, layout: Layout, ox: number, oy: number) {
  const cv = layout.canvas
  const bg = rgba(theme.bg)
  for (let y = 0; y < cv.height; y++) {
    for (let x = 0; x < cv.width; x++) {
      const l = cv.lineAt(x, y)
      if (l) buf.setCell(ox + x, oy + y, l.ch, rgba(theme.heat[Math.max(0, l.heat)] ?? theme.faint), bg)
    }
  }
  for (const t of cv.texts) {
    let attrs = 0
    if (t.bold) attrs |= TextAttributes.BOLD
    if (t.dim) attrs |= TextAttributes.DIM
    buf.drawText(t.text, ox + t.x, oy + t.y, rgba(t.fg), bg, attrs)
  }
}

export function FlowView({ snap, showClients }: { snap: Snapshot; showClients: boolean }) {
  const cache = useRef<Cache | null>(null)

  return (
    <box
      flexGrow={1}
      border
      borderStyle="rounded"
      borderColor={theme.border}
      title=" 分流图 "
      titleAlignment="left"
      renderAfter={function (buf) {
        const w = this.width - 4
        const h = this.height - 2
        if (w <= 10 || h <= 3) return
        const key = `${snap.rev}:${w}x${h}:${showClients}`
        if (cache.current?.key !== key) {
          const graph = buildGraph({
            samples: snap.samples,
            proxies: snap.proxies,
            delays: snap.delays,
            today: (name) => snap.today.byName[name] ?? { up: 0, down: 0 },
            showClients,
            maxRows: maxRowsFor(h),
          })
          cache.current = { key, layout: layoutGraph(graph, w, h) }
        }
        drawLayout(buf, cache.current.layout, this.x + 2, this.y + 1)
      }}
    />
  )
}
