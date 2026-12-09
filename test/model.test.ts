import { expect, test } from "bun:test"
import type { Connection, Proxy } from "../src/api/types"
import type { ConnSample } from "../src/stats/connections"
import { buildGraph, resolveFinal, ruleLabel } from "../src/graph/model"

const P = (name: string, type: string, extra: Partial<Proxy> = {}): Proxy => ({ name, type, history: [], ...extra })
const proxies: Record<string, Proxy> = {
  Select: P("Select", "Selector", { all: ["Auto", "DIRECT"], now: "Auto" }),
  Auto: P("Auto", "URLTest", { all: ["n1", "n2"], now: "n1" }),
  Local: P("Local", "Selector", { all: ["DIRECT"], now: "DIRECT" }),
  GLOBAL: P("GLOBAL", "Selector", { all: ["Select"], now: "Select" }),
  n1: P("n1", "Vless", { history: [{ time: "t1", delay: 120 }] }),
  n2: P("n2", "Vless"),
  DIRECT: P("DIRECT", "Direct"),
}

const sample = (chains: string[], rule: string, payload: string, down: number, src = "10.0.0.2"): ConnSample => ({
  conn: {
    id: Math.random().toString(),
    upload: 0,
    download: 0,
    start: "",
    chains,
    rule,
    rulePayload: payload,
    metadata: { network: "tcp", type: "TProxy", sourceIP: src, sourcePort: "1", destinationIP: "", destinationPort: "443", host: "h" },
  } as Connection,
  dUp: 0,
  dDown: down,
  rateUp: 0,
  rateDown: down,
})

test("ruleLabel", () => {
  expect(ruleLabel("DomainSuffix", "a.com")).toEqual({ label: "a.com", detail: "DOMAIN-SUFFIX" })
  expect(ruleLabel("Match", "")).toEqual({ label: "MATCH", detail: "" })
})

test("resolveFinal follows now pointers", () => {
  expect(resolveFinal("Select", proxies)).toBe("n1")
  expect(resolveFinal("n2", proxies)).toBe("n2")
})

test("builds layered graph with dummies and selection paths", () => {
  const g = buildGraph({
    samples: [
      sample(["n1", "Auto", "Select"], "Match", "", 1000),
      sample(["DIRECT", "Local"], "GeoIP", "CN", 50),
      sample(["DIRECT"], "ProcessName", "tailscaled", 5),
    ],
    proxies,
    delays: new Map([["n1", 99]]),
    showClients: false,
    maxRows: 10,
  })
  const col = (id: string) => g.nodes.get(id)!.col
  expect(col("rule:Match|")).toBe(0)
  expect(col("group:Select")).toBe(1)
  expect(col("group:Auto")).toBe(2)
  expect(col("proxy:n1")).toBe(3)
  expect(col("proxy:DIRECT")).toBe(3)
  expect(g.columns).toEqual(["规则", "策略组", "策略组 L2", "节点"])
  // GLOBAL is not part of the graph
  expect(g.nodes.has("group:GLOBAL")).toBe(false)
  // delays: measured value wins, group shows its resolved final's delay
  expect(g.nodes.get("proxy:n1")!.delay).toBe(99)
  expect(g.nodes.get("group:Select")!.delay).toBe(99)
  // every edge connects adjacent columns
  for (const e of g.edges) expect(col(e.to) - col(e.from)).toBe(1)
  // the process rule skips both group columns through two dummies
  expect([...g.nodes.values()].filter((n) => n.kind === "dummy" && n.id.includes("tailscaled")).length).toBe(2)
  // traffic aggregates along the path
  expect(g.nodes.get("group:Auto")!.down).toBe(1000)
  expect(g.nodes.get("proxy:DIRECT")!.down).toBe(55)
})

test("merges tail rules into others", () => {
  const g = buildGraph({
    samples: [
      sample(["DIRECT"], "DomainSuffix", "a", 100),
      sample(["DIRECT"], "DomainSuffix", "b", 50),
      sample(["DIRECT"], "DomainSuffix", "c", 1),
      sample(["DIRECT"], "DomainSuffix", "d", 0),
    ],
    proxies,
    delays: new Map(),
    showClients: true,
    maxRows: 3,
  })
  const rules = [...g.nodes.values()].filter((n) => n.kind === "rule").map((n) => n.label)
  expect(rules).toEqual(["a", "b", "其他 2 条规则"])
  expect(g.nodes.get("client:10.0.0.2")!.conns).toBe(4)
})
