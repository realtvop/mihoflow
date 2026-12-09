import { expect, test } from "bun:test"
import type { Proxy } from "../src/api/types"
import { Canvas } from "../src/graph/canvas"
import { layoutGraph } from "../src/graph/layout"
import { buildGraph } from "../src/graph/model"
import { fmtBytes, truncate } from "../src/ui/format"

test("canvas merges line directions into junction glyphs", () => {
  const c = new Canvas(5, 3)
  c.route(0, 0, 2, 4, 2, 1)
  c.route(0, 0, 2, 4, 0, 1)
  expect(c.toString()).toBe(["──┬──", "  │", "  ╰──"].join("\n"))
})

test("format helpers", () => {
  expect(fmtBytes(0)).toBe("0B")
  expect(fmtBytes(1536)).toBe("1.50K")
  expect(fmtBytes(5 * 1024 ** 3)).toBe("5.00G")
  expect(truncate("🚀 节点选择", 6)).toBe("🚀 节…")
  expect(truncate("abc", 3)).toBe("abc")
})

test("layout draws every real node and connects columns", () => {
  const P = (name: string, type: string, extra: Partial<Proxy> = {}): Proxy => ({ name, type, history: [], ...extra })
  const proxies = {
    Sel: P("Sel", "Selector", { all: ["n1"], now: "n1" }),
    n1: P("n1", "Vless"),
    DIRECT: P("DIRECT", "Direct"),
  }
  const mk = (chains: string[], rule: string, payload: string) => ({
    conn: {
      id: rule + payload,
      upload: 0,
      download: 0,
      start: "",
      chains,
      rule,
      rulePayload: payload,
      metadata: { network: "tcp", type: "x", sourceIP: "1.2.3.4", sourcePort: "", destinationIP: "", destinationPort: "", host: "" },
    },
    dUp: 0,
    dDown: 0,
    rateUp: 100,
    rateDown: 2048,
  })
  const g = buildGraph({
    samples: [mk(["n1", "Sel"], "Match", ""), mk(["DIRECT"], "GeoIP", "CN")],
    proxies,
    delays: new Map([["n1", 88]]),
    showClients: false,
    maxRows: 10,
  })
  const { canvas, boxes } = layoutGraph(g, 80, 12)
  const out = canvas.toString()
  for (const s of ["规则", "策略组", "节点", "MATCH", "CN", "Sel", "n1", "88ms", "DIRECT", "▸"]) expect(out).toContain(s)
  expect(boxes.size).toBe(5)
  // no box overflows the canvas
  for (const b of boxes.values()) expect(b.x + b.w).toBeLessThanOrEqual(80)
})
