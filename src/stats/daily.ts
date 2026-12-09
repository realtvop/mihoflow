import { mkdir, rename } from "node:fs/promises"
import { dirname } from "node:path"

export interface UpDown {
  up: number
  down: number
}

/** Per-server traffic counters for one local calendar day. */
export interface DayState {
  date: string
  /** Total traffic of the whole core today. */
  total: UpDown
  /** Today's traffic per outbound name (final nodes and policy groups), seen while mihoflow ran. */
  byName: Record<string, UpDown>
  /** Last observed core-wide cumulative counters, used to diff across restarts. */
  lastCore: UpDown | null
  /** ms timestamp: counting for `date` started at this time instead of midnight (state was missing / stale). */
  partialSince: number | null
}

interface StateFile {
  version: 1
  servers: Record<string, DayState>
}

export function localDate(t: number | Date = Date.now()): string {
  const d = new Date(t)
  const p = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

const zero = (): UpDown => ({ up: 0, down: 0 })

/**
 * Keeps "today" counters for one server.
 *
 * - Core totals come from mihomo's cumulative `uploadTotal/downloadTotal`; a drop means the
 *   core restarted, in which case the new cumulative value is all new traffic.
 * - If the persisted state is from an earlier day, today's counter starts at the first
 *   observation and is flagged `partialSince` (we cannot split the unseen gap between days).
 * - Per-node counters only include traffic observed while mihoflow was running.
 */
export class DailyStats {
  state: DayState
  private dirty = false

  constructor(state?: DayState | null, now = Date.now()) {
    const today = localDate(now)
    if (state && state.date === today) {
      this.state = state
    } else {
      this.state = { date: today, total: zero(), byName: {}, lastCore: null, partialSince: now }
      // A previous day's core baseline must not leak into today's total.
      this.dirty = true
    }
  }

  private rollover(now: number) {
    const today = localDate(now)
    if (this.state.date === today) return
    // Live rollover at midnight: today genuinely starts from zero, keep the baseline.
    this.state = { date: today, total: zero(), byName: {}, lastCore: this.state.lastCore, partialSince: null }
    this.dirty = true
  }

  /** Feed the core's cumulative counters. */
  observeCore(core: UpDown, now = Date.now()) {
    this.rollover(now)
    const last = this.state.lastCore
    if (last) {
      const dUp = core.up >= last.up ? core.up - last.up : core.up
      const dDown = core.down >= last.down ? core.down - last.down : core.down
      this.state.total.up += dUp
      this.state.total.down += dDown
    }
    this.state.lastCore = { up: core.up, down: core.down }
    this.dirty = true
  }

  /** Attribute observed bytes to an outbound name. */
  add(name: string, dUp: number, dDown: number, now = Date.now()) {
    if (!dUp && !dDown) return
    this.rollover(now)
    const e = (this.state.byName[name] ??= zero())
    e.up += dUp
    e.down += dDown
    this.dirty = true
  }

  get(name: string): UpDown {
    return this.state.byName[name] ?? zero()
  }

  takeDirty(): boolean {
    const d = this.dirty
    this.dirty = false
    return d
  }
}

/** JSON file holding a `DayState` per server URL. */
export class StateStore {
  constructor(private readonly path: string) {}

  async load(server: string): Promise<DayState | null> {
    try {
      const f = (await Bun.file(this.path).json()) as StateFile
      return f.servers?.[server] ?? null
    } catch {
      return null
    }
  }

  async save(server: string, state: DayState) {
    let f: StateFile = { version: 1, servers: {} }
    try {
      f = (await Bun.file(this.path).json()) as StateFile
      f.servers ??= {}
    } catch {}
    f.servers[server] = state
    await mkdir(dirname(this.path), { recursive: true })
    const tmp = `${this.path}.${process.pid}.tmp`
    await Bun.write(tmp, JSON.stringify(f))
    await rename(tmp, this.path)
  }
}
