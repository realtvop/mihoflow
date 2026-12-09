import type { Proxy } from "../api/types"
import type { ConnSample } from "../stats/connections"
import type { UpDown } from "../stats/daily"

export type NodeKind = "client" | "rule" | "group" | "proxy" | "dummy"

export interface GNode {
  id: string
  kind: NodeKind
  label: string
  /** Secondary text, e.g. rule type or group type. */
  detail?: string
  col: number
  /** Live rates, bytes/s. */
  up: number
  down: number
  conns: number
  /** Today's traffic (groups / proxies). */
  today?: UpDown
  /** Measured delay: number = ms, null = failed, undefined = not tested yet. */
  delay?: number | null
  /** For groups: currently selected member. */
  now?: string
}

export interface GEdge {
  from: string
  to: string
  up: number
  down: number
  conns: number
  /** Part of a group's current selection path (shown even when idle). */
  selected: boolean
}

export interface FlowGraph {
  nodes: Map<string, GNode>
  edges: GEdge[]
  /** Column titles, index = column. */
  columns: string[]
}

export interface BuildOptions {
  samples: ConnSample[]
  proxies: Record<string, Proxy>
  delays: Map<string, number | null>
  today?: (name: string) => UpDown
  showClients: boolean
  /** Max entries in the client / rule columns before the tail is merged into "others". */
  maxRows: number
}

const RULE_ABBR: Record<string, string> = {
  DomainSuffix: "DOMAIN-SUFFIX",
  DomainKeyword: "DOMAIN-KEYWORD",
  Domain: "DOMAIN",
  DomainRegex: "DOMAIN-REGEX",
  GeoSite: "GEOSITE",
  GeoIP: "GEOIP",
  IPCIDR: "IP-CIDR",
  IPCIDR6: "IP-CIDR6",
  SrcIPCIDR: "SRC-IP-CIDR",
  IPASN: "IP-ASN",
  RuleSet: "RULE-SET",
  ProcessName: "PROCESS-NAME",
  ProcessPath: "PROCESS-PATH",
  DstPort: "DST-PORT",
  SrcPort: "SRC-PORT",
  InPort: "IN-PORT",
  InName: "IN-NAME",
  InType: "IN-TYPE",
  Network: "NETWORK",
  Match: "MATCH",
}

export function ruleKey(rule: string, payload: string): string {
  return `rule:${rule}|${payload}`
}

export function ruleLabel(rule: string, payload: string): { label: string; detail: string } {
  if (!rule) return { label: "(链式代理)", detail: "dialer" }
  const type = RULE_ABBR[rule] ?? rule.toUpperCase()
  if (rule === "Match" || !payload) return { label: type, detail: "" }
  return { label: payload, detail: type }
}

/** Follow `now` pointers from a group down to the final proxy. */
export function resolveFinal(name: string, proxies: Record<string, Proxy>): string {
  const seen = new Set<string>()
  let cur = name
  while (proxies[cur]?.now && !seen.has(cur)) {
    seen.add(cur)
    cur = proxies[cur]!.now!
  }
  return cur
}

const isGroup = (p: Proxy | undefined) => !!p?.all

/** Delay of the last test recorded by mihomo itself for a proxy (any test URL). */
export function historyDelay(p: Proxy | undefined): number | null | undefined {
  if (!p) return undefined
  let best: { time: string; delay: number } | undefined
  const consider = (h: { time: string; delay: number }[] | undefined) => {
    const last = h?.at(-1)
    if (last && (!best || last.time > best.time)) best = last
  }
  consider(p.history)
  for (const e of Object.values(p.extra ?? {})) consider(e.history)
  if (!best) return undefined
  return best.delay > 0 ? best.delay : null
}

export function buildGraph(opts: BuildOptions): FlowGraph {
  const { samples, proxies, delays, showClients, maxRows } = opts
  const nodes = new Map<string, GNode>()
  const edges = new Map<string, GEdge>()

  const delayOf = (name: string) => {
    const final = resolveFinal(name, proxies)
    return delays.has(final) ? delays.get(final) : historyDelay(proxies[final])
  }

  const node = (id: string, kind: NodeKind, label: string, detail?: string): GNode => {
    let n = nodes.get(id)
    if (!n) {
      n = { id, kind, label, detail, col: 0, up: 0, down: 0, conns: 0 }
      if (kind === "group" || kind === "proxy") {
        n.delay = delayOf(label)
        n.today = opts.today?.(label)
        if (kind === "group") {
          n.now = proxies[label]?.now
          n.detail = proxies[label]?.type
        } else {
          n.detail = proxies[label]?.type
        }
      }
      nodes.set(id, n)
    }
    return n
  }
  const edge = (from: string, to: string): GEdge => {
    const k = `${from}\u0000${to}`
    let e = edges.get(k)
    if (!e) edges.set(k, (e = { from, to, up: 0, down: 0, conns: 0, selected: false }))
    return e
  }
  const outId = (name: string, final: boolean) => (final || !isGroup(proxies[name]) ? `proxy:${name}` : `group:${name}`)

  // --- Rank clients and rules, merging the tail into "others" -----------------
  const rank = (key: (s: ConnSample) => string) => {
    const score = new Map<string, number>()
    for (const s of samples) {
      const k = key(s)
      // Live traffic dominates; connection count breaks ties.
      score.set(k, (score.get(k) ?? 0) + s.rateUp + s.rateDown + 1)
    }
    const sorted = [...score.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k)
    const keep = sorted.length > maxRows ? new Set(sorted.slice(0, Math.max(1, maxRows - 1))) : new Set(sorted)
    return { keep, dropped: sorted.length - keep.size }
  }
  const clientKey = (s: ConnSample) => s.conn.metadata.sourceIP || s.conn.metadata.inboundName || "(内部)"
  const rKey = (s: ConnSample) => ruleKey(s.conn.rule, s.conn.rulePayload)
  const clients = showClients ? rank(clientKey) : null
  const rules = rank(rKey)

  // --- Active connection paths ------------------------------------------------
  for (const s of samples) {
    const c = s.conn
    const path: GNode[] = []

    if (clients) {
      const k = clientKey(s)
      path.push(
        clients.keep.has(k)
          ? node(`client:${k}`, "client", k, c.metadata.inboundName)
          : node("client:~others", "client", `其他 ${clients.dropped} 个来源`),
      )
    }

    const rk = rKey(s)
    if (rules.keep.has(rk)) {
      const { label, detail } = ruleLabel(c.rule, c.rulePayload)
      path.push(node(rk, "rule", label, detail))
    } else {
      path.push(node("rule:~others", "rule", `其他 ${rules.dropped} 条规则`))
    }

    const chain = c.chains.length ? c.chains : ["DIRECT"]
    for (let i = chain.length - 1; i >= 0; i--) {
      const name = chain[i]!
      const final = i === 0
      path.push(node(outId(name, final), final ? "proxy" : "group", name))
    }

    for (const n of path) {
      n.up += s.rateUp
      n.down += s.rateDown
      n.conns++
    }
    for (let i = 1; i < path.length; i++) {
      const e = edge(path[i - 1]!.id, path[i]!.id)
      e.up += s.rateUp
      e.down += s.rateDown
      e.conns++
    }
  }

  // --- Static selection paths of every policy group ---------------------------
  for (const p of Object.values(proxies)) {
    if (!isGroup(p) || p.name === "GLOBAL" || !p.now) continue
    const seen = new Set<string>()
    let cur = p.name
    while (proxies[cur]?.now && !seen.has(cur)) {
      seen.add(cur)
      const nxt = proxies[cur]!.now!
      const nxtFinal = !isGroup(proxies[nxt]) || seen.has(nxt)
      const from = node(`group:${cur}`, "group", cur)
      const to = node(outId(nxt, nxtFinal), nxtFinal ? "proxy" : "group", nxt)
      edge(from.id, to.id).selected = true
      if (nxtFinal) break
      cur = nxt
    }
  }

  const edgeList = [...edges.values()]
  assignColumns(nodes, edgeList, showClients)
  const withDummies = insertDummies(nodes, edgeList)

  const groupCols = Math.max(0, ...[...nodes.values()].map((n) => n.col)) - (showClients ? 2 : 1)
  const columns = [
    ...(showClients ? ["来源"] : []),
    "规则",
    ...Array.from({ length: Math.max(0, groupCols) }, (_, i) => (i === 0 ? "策略组" : `策略组 L${i + 1}`)),
    "节点",
  ]
  return { nodes, edges: withDummies, columns }
}

/**
 * Longest-path layering: clients → rules → groups (by depth) → final proxies, which are
 * all aligned in the last column.
 */
function assignColumns(nodes: Map<string, GNode>, edges: GEdge[], showClients: boolean) {
  const base = showClients ? 1 : 0
  for (const n of nodes.values()) {
    n.col = n.kind === "client" ? 0 : n.kind === "rule" ? base : base + 1
  }
  // Relax group columns; bounded iterations guard against cycles.
  for (let iter = 0; iter < nodes.size + 1; iter++) {
    let changed = false
    for (const e of edges) {
      const a = nodes.get(e.from)!
      const b = nodes.get(e.to)!
      if (b.kind !== "group") continue
      if (b.col < a.col + 1 && b.col < 64) {
        b.col = a.col + 1
        changed = true
      }
    }
    if (!changed) break
  }
  let last = base + 1
  for (const n of nodes.values()) if (n.kind === "group") last = Math.max(last, n.col + 1)
  for (const n of nodes.values()) if (n.kind === "proxy") n.col = last
}

/** Split edges spanning several columns into unit-length segments through dummy nodes. */
function insertDummies(nodes: Map<string, GNode>, edges: GEdge[]): GEdge[] {
  const out: GEdge[] = []
  for (const e of edges) {
    const a = nodes.get(e.from)!
    const b = nodes.get(e.to)!
    if (b.col <= a.col + 1) {
      if (b.col > a.col) out.push(e)
      continue
    }
    let prev = a.id
    for (let c = a.col + 1; c < b.col; c++) {
      const id = `dummy:${e.from}>${e.to}@${c}`
      nodes.set(id, { id, kind: "dummy", label: "", col: c, up: e.up, down: e.down, conns: e.conns })
      out.push({ ...e, from: prev, to: id })
      prev = id
    }
    out.push({ ...e, from: prev, to: b.id })
  }
  return out
}
