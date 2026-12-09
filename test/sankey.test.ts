import { expect, test } from "bun:test"
import type { Connection, Proxy } from "../src/api/types"
import { buildFlow } from "../src/graph/flow"
import { SankeyCanvas, activity, layoutSankey, mix, rgb } from "../src/graph/sankey"
import type { ConnSample } from "../src/stats/connections"

const P = (name: string, type: string, extra: Partial<Proxy> = {}): Proxy => ({ name, type, history: [], ...extra })
const proxies: Record<string, Proxy> = {
  Sel: P("Sel", "Selector", { all: ["Auto"], now: "Auto" }),
  Auto: P("Auto", "URLTest", { all: ["n1"], now: "n1" }),
  Local: P("Local", "Selector", { all: ["DIRECT"], now: "DIRECT" }),
  n1: P("n1", "Vless", { history: [{ time: "t", delay: 88 }] }),
  DIRECT: P("DIRECT", "Direct"),
}
let id = 0
const s = (chains: string[], rate: number, src: string): ConnSample => ({
  conn: {
    id: String(id++),
    upload: 0,
    download: 0,
    start: "",
    chains,
    rule: "Match",
    rulePayload: "",
    metadata: { network: "tcp", type: "TProxy", sourceIP: src, sourcePort: "", destinationIP: "", destinationPort: "", host: "" },
  } as Connection,
  dUp: 0,
  dDown: rate,
  rateUp: 0,
  rateDown: rate,
})

test("color helpers and activity scale", () => {
  expect(mix(0x000000, 0xffffff, 0.5)).toBe(0x808080)
  expect(rgb("#102030")).toBe(0x102030)
  expect(activity(0)).toBe(0)
  expect(activity(100)).toBeCloseTo(0.12)
  expect(activity(10_000_000)).toBe(1)
})

test("canvas blends half cells", () => {
  const c = new SankeyCanvas(2, 1)
  c.paint(0, 0, 0xffffff, 1)
  c.paint(1, 1, 0xffffff, 1)
  expect(c.toString()).toBe("▀▄")
})

const flow = () =>
  buildFlow({
    samples: [s(["n1", "Auto", "Sel"], 50_000, "10.0.0.1"), s(["DIRECT", "Local"], 2000, "10.0.0.9"), s(["DIRECT"], 10, "10.0.0.1")],
    proxies,
    delays: new Map(),
  })

test("layout places exits in one column and keeps node text", () => {
  const { canvas, boxes } = layoutSankey(flow(), 120, 24)
  const out = canvas.toString()
  for (const t of ["来源", "入口策略组", "出口", "10.0.0.1", "Sel", "Auto", "n1", "88ms", "DIRECT"]) expect(out).toContain(t)
  expect(boxes.get("p:n1")!.x).toBe(boxes.get("p:DIRECT")!.x)
  for (const b of boxes.values()) expect(b.x + b.w).toBeLessThanOrEqual(120)
})

test("layout is stable: same structure, different traffic → same boxes", () => {
  const a = layoutSankey(flow(), 120, 24).boxes
  const f2 = flow()
  for (const n of f2.nodes.values()) n.down *= 37
  const b = layoutSankey(f2, 120, 24).boxes
  expect([...b.entries()]).toEqual([...a.entries()])
})

test("bands never cover node text rows of columns they pass through", () => {
  const { canvas, boxes } = layoutSankey(flow(), 120, 24)
  for (const [, b] of boxes) {
    for (let y = b.y; y < b.y + b.h; y++) {
      for (let x = b.x; x < b.x + b.w; x++) {
        const i = y * canvas.width + x
        expect(canvas.top[i]! < 0 && canvas.bot[i]! < 0).toBe(true)
      }
    }
  }
})

test("connected() highlights upstream and downstream only", async () => {
  const { connected } = await import("../src/graph/flow")
  const f = flow()
  const h = connected(f, "g:Auto")
  expect(h.nodes.has("c:10.0.0.1")).toBe(true)
  expect(h.nodes.has("p:n1")).toBe(true)
  expect(h.nodes.has("g:Local")).toBe(false)
  expect(h.nodes.has("c:10.0.0.9")).toBe(false)
})

test("navigate moves within and across columns", async () => {
  const { navigate } = await import("../src/ui/nav")
  const l = layoutSankey(flow(), 120, 24)
  const start = navigate(l, null, "down")!
  expect(l.columns[1]).toContain(start)
  const down = navigate(l, start, "down")!
  expect(l.columns[1]).toContain(down)
  expect(navigate(l, start, "right")).not.toBe(start)
  const exit = navigate(l, navigate(l, navigate(l, navigate(l, start, "right"), "right"), "right"), "right")!
  expect(l.columns.at(-1)).toContain(exit)
  expect(navigate(l, exit, "right")).toBe(exit)
})

test("bands never spill outside their node, even with many edges", async () => {
  const { computeSankey } = await import("../src/graph/sankey")
  const nodes = new Map<string, any>()
  const edges: any[] = []
  nodes.set("g:G", { id: "g:G", kind: "group", name: "G", col: 1, order: 0, up: 0, down: 0, conns: 0 })
  for (let i = 0; i < 12; i++) {
    nodes.set(`c:${i}`, { id: `c:${i}`, kind: "client", name: `10.0.0.${i}`, col: 0, order: i, up: 0, down: 0, conns: 1 })
    edges.push({ from: `c:${i}`, to: "g:G", up: i * 1000, down: 0, conns: 1, selected: false, dialer: false })
  }
  const geo = computeSankey({ nodes, edges, ncols: 2 }, 80, 40)
  const g = geo.boxes.get("g:G")!
  for (const b of geo.bands) {
    const last = b.segments.at(-1)!
    if (last.kind !== "curve") continue
    expect(last.y1).toBeGreaterThanOrEqual(g.y * 2)
    expect(last.y1 + last.t1).toBeLessThanOrEqual((g.y + g.h) * 2)
  }
})
