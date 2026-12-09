import type { Proxy } from "../api/types"
import type { ConnSample } from "../stats/connections"
import type { UpDown } from "../stats/daily"

/**
 * Routing flow: clients → entry policy groups → dependent groups / chained proxies → exits.
 *
 * - A *group* is a policy group (Selector, URLTest, …).
 * - A *chain* node is a proxy with `dialer-proxy`: it is reached like an exit but its own
 *   connection is carried through another outbound (the dialer), so it sits in the middle.
 * - An *exit* is a proxy with no further dependency: the first hop mihomo actually dials.
 */
export type NodeKind = "client" | "group" | "chain" | "exit"

export interface FNode {
  id: string
  kind: NodeKind
  name: string
  col: number
  /** Stable sort key within a column (config order / IP order). */
  order: number
  /** Live rates, bytes/s. */
  up: number
  down: number
  conns: number
  delay?: number | null
  today?: UpDown
  /** Proxy type (Selector, Shadowsocks, …). */
  type?: string
  /** For chain nodes: the outbound it dials through. */
  dialer?: string
}

export interface FEdge {
  from: string
  to: string
  up: number
  down: number
  conns: number
  /** Part of a group's current selection (or a chain's dialer link). */
  selected: boolean
  /** Chain node → its dialer-proxy. */
  dialer: boolean
}

export interface Flow {
  nodes: Map<string, FNode>
  edges: FEdge[]
  /** Number of columns; clients are column 0, exits the last one. */
  ncols: number
}

/** Keeps recently seen clients and edges around so the layout doesn't jump. */
export class FlowMemory {
  /** Client label → last time it had traffic. Clients idle longer than `clientIdleMs` are hidden. */
  readonly clients = new Map<string, number>()
  readonly edges = new Map<string, { from: string; to: string; dialer: boolean; seen: number }>()
  constructor(
    readonly ttlMs = 60_000,
    readonly clientIdleMs = 120_000,
  ) {}

  prune(now: number) {
    for (const [k, t] of this.clients) if (now - t > this.clientIdleMs) this.clients.delete(k)
    for (const [k, e] of this.edges) if (now - e.seen > this.ttlMs) this.edges.delete(k)
  }
}

export interface BuildFlowOptions {
  samples: ConnSample[]
  proxies: Record<string, Proxy>
  delays: Map<string, number | null>
  today?: (name: string) => UpDown
  memory?: FlowMemory
  now?: number
}

const isGroup = (proxies: Record<string, Proxy>, name: string) => !!proxies[name]?.all
const dialerOf = (proxies: Record<string, Proxy>, name: string) => proxies[name]?.["dialer-proxy"] || undefined

/** Follow `now` (groups) and `dialer-proxy` (chains) down to the proxy that gets dialed first. */
export function resolveFinal(name: string, proxies: Record<string, Proxy>): string {
  const seen = new Set<string>()
  let cur = name
  while (!seen.has(cur)) {
    seen.add(cur)
    const p = proxies[cur]
    if (p?.all && p.now) cur = p.now
    else break
  }
  return cur
}

/** Delay of the last test mihomo itself recorded for a proxy (any test URL). */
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

/** Config order: walk GLOBAL's members depth-first, numbering every name on first visit. */
export function configOrder(proxies: Record<string, Proxy>): Map<string, number> {
  const order = new Map<string, number>()
  const visit = (name: string) => {
    if (order.has(name)) return
    order.set(name, order.size)
    for (const m of proxies[name]?.all ?? []) if (proxies[m]?.all) visit(m)
    for (const m of proxies[name]?.all ?? []) visit(m)
  }
  for (const m of proxies.GLOBAL?.all ?? []) if (proxies[m]?.all) visit(m)
  for (const m of proxies.GLOBAL?.all ?? []) visit(m)
  for (const name of Object.keys(proxies).sort()) visit(name)
  return order
}

/** Sort key for an IP-ish client label: IPv4 numerically, then IPv6, then anything else. */
export function clientOrder(label: string): number {
  const v4 = label.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/)
  if (v4) return v4.slice(1).reduce((a, x) => a * 256 + Number(x), 0)
  return 2 ** 32 + [...label].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 2 ** 20, 0)
}

export const edgeKey = (e: { from: string; to: string }) => `${e.from}\u0000${e.to}`

/** Everything upstream and downstream of a node: the paths its traffic takes. */
export function connected(flow: Flow, id: string): { nodes: Set<string>; edges: Set<string> } {
  const nodes = new Set<string>([id])
  const edges = new Set<string>()
  const walk = (dir: "from" | "to") => {
    const queue = [id]
    const seen = new Set(queue)
    while (queue.length) {
      const cur = queue.shift()!
      for (const e of flow.edges) {
        if (e[dir] !== cur) continue
        const next = dir === "from" ? e.to : e.from
        edges.add(edgeKey(e))
        nodes.add(next)
        if (!seen.has(next)) {
          seen.add(next)
          queue.push(next)
        }
      }
    }
  }
  walk("from")
  walk("to")
  return { nodes, edges }
}

/** Whether a connection passes through the node with this id (`c:`/`g:`/`p:` + name). */
export function connThrough(s: ConnSample, id: string): boolean {
  const name = id.slice(2)
  if (id.startsWith("c:")) return s.conn.metadata.type !== "Inner" && clientLabel(s) === name
  return s.conn.chains.includes(name)
}

export const clientLabel = (s: ConnSample) => s.conn.metadata.sourceIP || s.conn.metadata.inboundName || "?"

export function buildFlow(opts: BuildFlowOptions): Flow {
  const { samples, proxies, delays } = opts
  const now = opts.now ?? Date.now()
  const mem = opts.memory
  const order = configOrder(proxies)
  const nodes = new Map<string, FNode>()
  const edges = new Map<string, FEdge>()

  const outOrder = (name: string) => {
    // DIRECT / REJECT go last among exits.
    if (name === "DIRECT" || name.startsWith("REJECT") || name === "PASS") return 1e9 + (order.get(name) ?? 0)
    return order.get(name) ?? 1e8
  }
  const delayOf = (name: string) => {
    const final = resolveFinal(name, proxies)
    return delays.has(final) ? delays.get(final) : historyDelay(proxies[final])
  }
  const outNode = (name: string): FNode => {
    const group = isGroup(proxies, name)
    const dialer = group ? undefined : dialerOf(proxies, name)
    const id = group ? `g:${name}` : `p:${name}`
    let n = nodes.get(id)
    if (!n) {
      n = {
        id,
        kind: group ? "group" : dialer ? "chain" : "exit",
        name,
        col: 0,
        order: outOrder(name),
        up: 0,
        down: 0,
        conns: 0,
        delay: delayOf(name),
        today: opts.today?.(name),
        type: proxies[name]?.type,
        dialer,
      }
      nodes.set(id, n)
    }
    return n
  }
  const clientNode = (label: string): FNode => {
    const id = `c:${label}`
    let n = nodes.get(id)
    if (!n) nodes.set(id, (n = { id, kind: "client", name: label, col: 0, order: clientOrder(label), up: 0, down: 0, conns: 0 }))
    return n
  }
  const edge = (from: FNode, to: FNode, dialer = false): FEdge => {
    const k = `${from.id}\u0000${to.id}`
    let e = edges.get(k)
    if (!e) edges.set(k, (e = { from: from.id, to: to.id, up: 0, down: 0, conns: 0, selected: false, dialer }))
    return e
  }
  const addPath = (path: FNode[], s: ConnSample, countNodes: boolean) => {
    if (countNodes) {
      for (const n of path) {
        n.up += s.rateUp
        n.down += s.rateDown
        n.conns++
      }
    }
    for (let i = 1; i < path.length; i++) {
      const e = edge(path[i - 1]!, path[i]!)
      e.up += s.rateUp
      e.down += s.rateDown
      e.conns++
    }
  }

  // --- Connections ------------------------------------------------------------------
  // Inner connections are the transport of chained proxies, grouped by the dialer they use.
  const inner = new Map<string, { up: number; down: number; conns: number }>()
  for (const s of samples) {
    const chain = s.conn.chains.length ? [...s.conn.chains].reverse() : ["DIRECT"]
    if (s.conn.metadata.type === "Inner") {
      const head = chain[0]!
      const agg = inner.get(head) ?? { up: 0, down: 0, conns: 0 }
      agg.up += s.rateUp
      agg.down += s.rateDown
      agg.conns++
      inner.set(head, agg)
      // From the dialer onwards this is real traffic through those outbounds.
      const path = chain.map(outNode)
      for (const n of path) {
        n.up += s.rateUp
        n.down += s.rateDown
        n.conns++
      }
      addPath(path, s, false)
      continue
    }
    const label = clientLabel(s)
    if (mem) {
      if (s.rateUp + s.rateDown > 0) mem.clients.set(label, now)
      else if (!mem.clients.has(label) || now - mem.clients.get(label)! > mem.clientIdleMs) {
        // Idle client: hidden, but its connections still count towards the groups.
        addPath(chain.map(outNode), s, true)
        continue
      }
    }
    addPath([clientNode(label), ...chain.map(outNode)], s, true)
  }

  // Attribute dialer transport traffic to the chain nodes using that dialer,
  // proportionally to their own traffic (equal split when idle).
  for (const [dialer, agg] of inner) {
    const users = [...nodes.values()].filter((n) => n.kind === "chain" && n.dialer === dialer)
    if (!users.length) {
      for (const p of Object.values(proxies)) if (p["dialer-proxy"] === dialer) users.push(outNode(p.name))
    }
    if (!users.length) continue
    const total = users.reduce((a, n) => a + n.up + n.down, 0)
    const target = outNode(dialer)
    for (const u of users) {
      const w = total > 0 ? (u.up + u.down) / total : 1 / users.length
      const e = edge(u, target, true)
      e.up += agg.up * w
      e.down += agg.down * w
      e.conns += Math.max(1, Math.round(agg.conns * w))
    }
  }

  // --- Static structure: every group's current selection, every chain's dialer -------
  const walkFrom = (start: FNode) => {
    const seen = new Set<string>()
    let cur: FNode | undefined = start
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id)
      let next: FNode | undefined
      if (cur.kind === "group") {
        const sel = proxies[cur.name]?.now
        if (sel && proxies[sel]) next = outNode(sel)
        if (next) edge(cur, next).selected = true
      } else if (cur.kind === "chain" && cur.dialer && proxies[cur.dialer]) {
        next = outNode(cur.dialer)
        edge(cur, next, true).selected = true
      }
      cur = next
    }
  }
  for (const p of Object.values(proxies)) if (p.all && p.name !== "GLOBAL") walkFrom(outNode(p.name))
  for (const n of [...nodes.values()]) if (n.kind === "chain") walkFrom(n)

  // --- Memory: keep recent clients and edges so nodes don't blink in and out ----------
  if (mem) {
    for (const e of edges.values()) mem.edges.set(`${e.from}\u0000${e.to}`, { from: e.from, to: e.to, dialer: e.dialer, seen: now })
    mem.prune(now)
    for (const label of mem.clients.keys()) clientNode(label)
    for (const [k, m] of mem.edges) {
      if (edges.has(k)) continue
      const from = nodes.get(m.from) ?? revive(m.from)
      const to = nodes.get(m.to) ?? revive(m.to)
      if (from && to) edges.set(k, { from: from.id, to: to.id, up: 0, down: 0, conns: 0, selected: false, dialer: m.dialer })
    }
  }
  function revive(id: string): FNode | undefined {
    if (id.startsWith("c:")) return mem?.clients.has(id.slice(2)) ? clientNode(id.slice(2)) : undefined
    const name = id.slice(2)
    return proxies[name] ? outNode(name) : undefined
  }

  const edgeList = [...edges.values()]
  const ncols = assignColumns(nodes, edgeList)
  return { nodes, edges: edgeList, ncols }
}

/** Longest-path layering; clients in column 0, exits all in the last column. */
function assignColumns(nodes: Map<string, FNode>, edges: FEdge[]): number {
  for (const n of nodes.values()) n.col = n.kind === "client" ? 0 : 1
  for (let iter = 0; iter <= nodes.size; iter++) {
    let changed = false
    for (const e of edges) {
      const a = nodes.get(e.from)!
      const b = nodes.get(e.to)!
      if (b.kind === "exit" || b.kind === "client") continue
      if (b.col < a.col + 1 && a.col < 32) {
        b.col = a.col + 1
        changed = true
      }
    }
    if (!changed) break
  }
  let last = 1
  for (const n of nodes.values()) if (n.kind === "group" || n.kind === "chain") last = Math.max(last, n.col + 1)
  for (const n of nodes.values()) if (n.kind === "exit") n.col = last
  return last + 1
}
