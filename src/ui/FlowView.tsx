import { type OptimizedBuffer, RGBA, TextAttributes } from "@opentui/core"
import { useRef } from "react"
import type { Snapshot } from "../app/store"
import { type Flow, FlowMemory, buildFlow, connected } from "../graph/flow"
import { type SankeyLayout, hexOf, layoutSankey } from "../graph/sankey"
import { theme } from "./theme"

const rgbaCache = new Map<string, RGBA>()
const rgba = (hex: string) => {
  let c = rgbaCache.get(hex)
  if (!c) rgbaCache.set(hex, (c = RGBA.fromHex(hex)))
  return c
}

export function drawSankey(buf: OptimizedBuffer, layout: SankeyLayout, ox: number, oy: number) {
  const cv = layout.canvas
  const bg = rgba(theme.bg)
  for (let y = 0; y < cv.height; y++) {
    for (let x = 0; x < cv.width; x++) {
      const i = y * cv.width + x
      const t = cv.top[i]!
      const b = cv.bot[i]!
      if (t < 0 && b < 0) continue
      if (t >= 0) buf.setCell(ox + x, oy + y, "▀", rgba(hexOf(t)), b >= 0 ? rgba(hexOf(b)) : bg)
      else buf.setCell(ox + x, oy + y, "▄", rgba(hexOf(b)), bg)
    }
  }
  for (const t of cv.texts) {
    buf.drawText(t.text, ox + t.x, oy + t.y, rgba(t.fg), bg, t.bold ? TextAttributes.BOLD : 0)
  }
}

export interface FlowViewProps {
  snap: Snapshot
  /** Selected node id: its paths are highlighted, everything else dimmed. */
  selected?: string | null
  /** Called with the latest flow / layout, e.g. for keyboard navigation. */
  onLayout?: (flow: Flow, layout: SankeyLayout) => void
}

export function FlowView({ snap, selected, onLayout }: FlowViewProps) {
  const memory = useRef(new FlowMemory())
  const flowCache = useRef<{ rev: number; flow: Flow } | null>(null)
  const layoutCache = useRef<{ key: string; layout: SankeyLayout } | null>(null)

  return (
    <box
      flexGrow={1}
      border
      borderStyle="rounded"
      borderColor={theme.border}
      title=" 分流图 "
      titleAlignment="left"
      renderAfter={function (buf) {
        const w = this.width - 2
        const h = this.height - 2
        if (w <= 20 || h <= 4) return
        if (flowCache.current?.rev !== snap.rev) {
          flowCache.current = {
            rev: snap.rev,
            flow: buildFlow({
              samples: snap.samples,
              proxies: snap.proxies,
              delays: snap.delays,
              today: (name) => snap.today.byName[name] ?? { up: 0, down: 0 },
              memory: memory.current,
            }),
          }
        }
        const flow = flowCache.current.flow
        const sel = selected && flow.nodes.has(selected) ? selected : undefined
        const key = `${snap.rev}:${w}x${h}:${sel ?? ""}`
        if (layoutCache.current?.key !== key) {
          const options = sel ? { selected: sel, highlight: connected(flow, sel) } : {}
          layoutCache.current = { key, layout: layoutSankey(flow, w, h, options) }
          onLayout?.(flow, layoutCache.current.layout)
        }
        drawSankey(buf, layoutCache.current.layout, this.x + 1, this.y + 1)
      }}
    />
  )
}
