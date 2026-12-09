import { expect, test } from "bun:test"
import type { Connection, Proxy } from "../src/api/types"
import { FlowMemory, buildFlow, clientOrder, configOrder, resolveFinal } from "../src/graph/flow"
import type { ConnSample } from "../src/stats/connections"

const P = (name: string, type: string, extra: Partial<Proxy> = {}): Proxy => ({ name, type, history: [], ...extra })
const proxies: Record<string, Proxy> = {
  GLOBAL: P("GLOBAL", "Selector", { all: ["DIRECT", "Chain", "Sel", "Pre", "Auto", "Local"], now: "Sel" }),
  Sel: P("Sel", "Selector", { all: ["Auto", "Chain"], now: "Auto" }),
  Ai: P("Ai", "Selector", { all: ["Chain", "Sel"], now: "Chain" }),
  Pre: P("Pre", "Selector", { all: ["Auto"], now: "Auto" }),
  Auto: P("Auto", "URLTest", { all: ["n1", "n2"], now: "n1" }),
  Local: P("Local", "Selector", { all: ["DIRECT"], now: "DIRECT" }),
  Chain: P("Chain", "Shadowsocks", { "dialer-proxy": "Pre", history: [{ time: "t", delay: 210 }] }),
  n1: P("n1", "Vless"),
  n2: P("n2", "Vless"),
  DIRECT: P("DIRECT", "Direct"),
}

let seq = 0
const sample = (chains: string[], rate: number, src = "10.0.0.2", type = "TProxy"): ConnSample => ({
  conn: {
    id: String(seq++),
    upload: 0,
    download: 0,
    start: "",
    chains,
    rule: type === "Inner" ? "" : "Match",
    rulePayload: "",
    metadata: { network: "tcp", type, sourceIP: type === "Inner" ? "" : src, sourcePort: "1", destinationIP: "", destinationPort: "443", host: "h" },
  } as Connection,
  dUp: 0,
  dDown: rate,
  rateUp: 0,
  rateDown: rate,
})

test("resolveFinal and orders", () => {
  expect(resolveFinal("Sel", proxies)).toBe("n1")
  expect(resolveFinal("Ai", proxies)).toBe("Chain")
  const o = configOrder(proxies)
  expect(o.get("Sel")!).toBeLessThan(o.get("Pre")!)
  expect(clientOrder("10.0.0.2")).toBeLessThan(clientOrder("192.168.1.1"))
  expect(clientOrder("192.168.1.1")).toBeLessThan(clientOrder("fe80::1"))
})

test("chained proxy sits between its group and its dialer, inner traffic goes on the dialer edge", () => {
  const f = buildFlow({
    samples: [
      sample(["n1", "Auto", "Sel"], 1000),
      sample(["Chain", "Ai"], 500, "10.0.0.3"),
      sample(["n1", "Auto", "Pre"], 520, "", "Inner"),
      sample(["DIRECT"], 5, "10.0.0.2"),
    ],
    proxies,
    delays: new Map(),
  })
  const n = (id: string) => f.nodes.get(id)!
  expect(n("p:Chain").kind).toBe("chain")
  expect(n("c:10.0.0.2").col).toBe(0)
  expect(n("g:Ai").col).toBe(1)
  expect(n("p:Chain").col).toBe(2)
  expect(n("g:Pre").col).toBe(3)
  expect(n("g:Auto").col).toBe(4)
  // all exits share the last column
  expect(n("p:n1").col).toBe(f.ncols - 1)
  expect(n("p:DIRECT").col).toBe(f.ncols - 1)
  // no client is invented for the inner connection
  expect([...f.nodes.values()].filter((x) => x.kind === "client").map((x) => x.name).sort()).toEqual(["10.0.0.2", "10.0.0.3"])
  const dial = f.edges.find((e) => e.from === "p:Chain" && e.to === "g:Pre")!
  expect(dial.dialer).toBe(true)
  expect(dial.down).toBe(520)
  // n1 carries direct + chained traffic
  expect(n("p:n1").down).toBe(1520)
  // the chain node shows its own delay, its group shows the chain node's
  expect(n("p:Chain").delay).toBe(210)
  expect(n("g:Ai").delay).toBe(210)
  // GLOBAL is never drawn
  expect(f.nodes.has("g:GLOBAL")).toBe(false)
})

test("idle groups still show their selection path", () => {
  const f = buildFlow({ samples: [], proxies, delays: new Map() })
  const sel = f.edges.find((e) => e.from === "g:Local" && e.to === "p:DIRECT")!
  expect(sel.selected).toBe(true)
  expect(sel.conns).toBe(0)
})

test("memory keeps recently seen clients and edges", () => {
  const mem = new FlowMemory(60_000)
  buildFlow({ samples: [sample(["n2", "Auto", "Sel"], 10, "10.9.9.9")], proxies, delays: new Map(), memory: mem, now: 0 })
  const later = buildFlow({ samples: [], proxies, delays: new Map(), memory: mem, now: 30_000 })
  expect(later.nodes.has("c:10.9.9.9")).toBe(true)
  expect(later.edges.some((e) => e.from === "g:Auto" && e.to === "p:n2")).toBe(true)
  const gone = buildFlow({ samples: [], proxies, delays: new Map(), memory: mem, now: 200_000 })
  expect(gone.nodes.has("c:10.9.9.9")).toBe(false)
  expect(gone.nodes.has("p:n2")).toBe(false)
})

test("clients idle for a while are hidden even with open connections", () => {
  const mem = new FlowMemory(60_000, 120_000)
  const ids = (now: number, rate: number) =>
    [...buildFlow({ samples: [sample(["n1", "Auto", "Sel"], rate, "10.0.0.9")], proxies, delays: new Map(), memory: mem, now }).nodes.keys()]
  expect(ids(0, 100)).toContain("c:10.0.0.9")
  expect(ids(60_000, 0)).toContain("c:10.0.0.9")
  const later = buildFlow({ samples: [sample(["n1", "Auto", "Sel"], 0, "10.0.0.9")], proxies, delays: new Map(), memory: mem, now: 200_000 })
  expect(later.nodes.has("c:10.0.0.9")).toBe(false)
  expect(later.nodes.get("g:Sel")!.conns).toBe(1)
  expect(ids(201_000, 5)).toContain("c:10.0.0.9")
})
