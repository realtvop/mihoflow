import { MihomoClient } from "../api/client"
import type { Proxy, Traffic } from "../api/types"
import type { Config } from "../config"
import { type ConnSample, ConnectionTracker } from "../stats/connections"
import { resolveFinal } from "../graph/flow"
import { DailyStats, type DayState, StateStore, type UpDown } from "../stats/daily"

const HISTORY = 240
const PROXIES_REFRESH_MS = 5000
const SAVE_EVERY_MS = 10_000
const DELAY_CONCURRENCY = 6

export interface Snapshot {
  /** Bumped on every change; cheap cache key for consumers. */
  rev: number
  status: "connecting" | "ok" | "error"
  error?: string
  version?: string
  /** Core-wide live rate. */
  rate: UpDown
  /** Recent core-wide rates, oldest first. */
  history: UpDown[]
  /** Cumulative bytes since the core started. */
  coreTotal: UpDown
  today: DayState
  memory?: number
  samples: ConnSample[]
  proxies: Record<string, Proxy>
  /** Delay test results by proxy name: ms, or null for a failed test. */
  delays: Map<string, number | null>
  /** Delay test round in progress: done / total. */
  testing: { done: number; total: number } | null
  lastTestAt?: number
  lastUpdate?: number
}

type Listener = () => void

/** Owns all polling/streaming and exposes an immutable-ish snapshot for the UI. */
export class Store {
  readonly client: MihomoClient
  private readonly tracker = new ConnectionTracker()
  private readonly stateStore: StateStore
  private daily!: DailyStats
  private listeners = new Set<Listener>()
  private abort = new AbortController()
  private timers: ReturnType<typeof setInterval>[] = []
  private lastSave = 0
  private polling = false
  snap: Snapshot

  constructor(readonly config: Config) {
    this.client = new MihomoClient(config.url, config.secret)
    this.stateStore = new StateStore(config.statePath)
    this.snap = {
      rev: 0,
      status: "connecting",
      rate: { up: 0, down: 0 },
      history: [],
      coreTotal: { up: 0, down: 0 },
      today: new DailyStats(null).state,
      samples: [],
      proxies: {},
      delays: new Map(),
      testing: null,
    }
  }

  subscribe = (fn: Listener) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  getSnapshot = () => this.snap

  protected emit(patch: Partial<Snapshot>) {
    this.snap = { ...this.snap, ...patch, rev: this.snap.rev + 1 }
    for (const fn of this.listeners) fn()
  }

  async start() {
    this.daily = new DailyStats(await this.stateStore.load(this.config.url))
    this.emit({ today: this.daily.state })

    this.client
      .version()
      .then((v) => this.emit({ version: v.version }))
      .catch(() => {})
    void this.client.streamTraffic(
      (t) => this.onTraffic(t),
      this.abort.signal,
      (e) => this.fail(e),
    )
    await Promise.all([this.pollConnections(), this.refreshProxies()])
    this.timers.push(setInterval(() => void this.pollConnections(), this.config.pollInterval))
    this.timers.push(setInterval(() => void this.refreshProxies(), PROXIES_REFRESH_MS))
    void this.testDelays()
    if (this.config.testInterval > 0) {
      this.timers.push(setInterval(() => void this.testDelays(), this.config.testInterval * 1000))
    }
  }

  /** Proxies worth testing: what every policy group resolves to, chained proxies, and nodes carrying traffic. */
  delayTargets(): string[] {
    const { proxies, samples } = this.snap
    const out = new Set<string>()
    for (const p of Object.values(proxies)) {
      if (p.all && p.name !== "GLOBAL") out.add(resolveFinal(p.name, proxies))
    }
    for (const s of samples) if (s.conn.chains[0]) out.add(s.conn.chains[0])
    for (const p of Object.values(proxies)) if (p["dialer-proxy"] && out.has(p.name)) out.add(resolveFinal(p["dialer-proxy"], proxies))
    for (const n of out) {
      const t = proxies[n]?.type
      if (n.startsWith("REJECT") || t === "Reject" || t === "RejectDrop" || t === "Pass") out.delete(n)
    }
    return [...out].sort()
  }

  /** Run one URL-test round over `delayTargets()`; no-op if a round is already running. */
  async testDelays() {
    if (this.snap.testing || this.abort.signal.aborted) return
    if (!Object.keys(this.snap.proxies).length) await this.refreshProxies()
    const targets = this.delayTargets()
    if (!targets.length) return
    let done = 0
    this.emit({ testing: { done, total: targets.length } })
    const queue = [...targets]
    const worker = async () => {
      for (let name = queue.shift(); name !== undefined; name = queue.shift()) {
        const d = await this.client.delay(name, this.config.testUrl, this.config.testTimeout)
        if (this.abort.signal.aborted) return
        const delays = new Map(this.snap.delays).set(name, d)
        this.emit({ delays, testing: { done: ++done, total: targets.length } })
      }
    }
    await Promise.all(Array.from({ length: Math.min(DELAY_CONCURRENCY, targets.length) }, worker))
    this.emit({ testing: null, lastTestAt: Date.now() })
    // URLTest groups may have switched after fresh results.
    void this.refreshProxies()
  }

  async stop() {
    this.abort.abort()
    for (const t of this.timers) clearInterval(t)
    await this.save(true)
  }

  private fail(e: unknown) {
    this.emit({ status: "error", error: e instanceof Error ? e.message : String(e) })
  }

  private onTraffic(t: Traffic) {
    const history = [...this.snap.history, { up: t.up, down: t.down }].slice(-HISTORY)
    this.emit({ rate: { up: t.up, down: t.down }, history })
  }

  private async pollConnections() {
    if (this.polling) return
    this.polling = true
    try {
      const res = await this.client.connections()
      const now = Date.now()
      const { samples } = this.tracker.update(res, now)
      const core = { up: res.uploadTotal, down: res.downloadTotal }
      this.daily.observeCore(core, now)
      for (const s of samples) {
        if (!s.dUp && !s.dDown) continue
        // Attribute to every outbound on the chain: final node and each policy group.
        for (const name of new Set(s.conn.chains)) this.daily.add(name, s.dUp, s.dDown, now)
      }
      this.emit({
        status: "ok",
        error: undefined,
        samples,
        coreTotal: core,
        memory: res.memory,
        today: { ...this.daily.state },
        lastUpdate: now,
      })
      await this.save()
    } catch (e) {
      this.tracker.reset()
      this.fail(e)
    } finally {
      this.polling = false
    }
  }

  async refreshProxies() {
    try {
      const { proxies } = await this.client.proxies()
      this.emit({ proxies })
    } catch (e) {
      this.fail(e)
    }
  }

  private async save(force = false) {
    const now = Date.now()
    if (!force && now - this.lastSave < SAVE_EVERY_MS) return
    if (!this.daily?.takeDirty() && !force) return
    this.lastSave = now
    try {
      await this.stateStore.save(this.config.url, this.daily.state)
    } catch {
      // Persisting is best-effort; the dashboard keeps working without it.
    }
  }
}
