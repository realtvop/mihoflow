import { describe, expect, test } from "bun:test"
import type { Connection, ConnectionsResponse } from "../src/api/types"
import { ConnectionTracker } from "../src/stats/connections"
import { DailyStats, StateStore, localDate } from "../src/stats/daily"

const conn = (id: string, upload: number, download: number): Connection => ({
  id,
  upload,
  download,
  start: "",
  chains: ["node", "group"],
  rule: "Match",
  rulePayload: "",
  metadata: { network: "tcp", type: "HTTP", sourceIP: "1.1.1.1", sourcePort: "1", destinationIP: "", destinationPort: "443", host: "x" },
})
const snap = (...c: Connection[]): ConnectionsResponse => ({ downloadTotal: 0, uploadTotal: 0, connections: c })

describe("ConnectionTracker", () => {
  test("first snapshot is a baseline", () => {
    const t = new ConnectionTracker()
    const u = t.update(snap(conn("a", 100, 200)), 0)
    expect(u.dt).toBe(0)
    expect(u.samples[0]!.dUp).toBe(0)
  })

  test("computes deltas, rates and counts new connections fully", () => {
    const t = new ConnectionTracker()
    t.update(snap(conn("a", 100, 200)), 0)
    const u = t.update(snap(conn("a", 150, 600), conn("b", 10, 20)), 2000)
    expect(u.dt).toBe(2)
    const [a, b] = u.samples
    expect([a!.dUp, a!.dDown, a!.rateDown]).toEqual([50, 400, 200])
    expect([b!.dUp, b!.dDown]).toEqual([10, 20])
  })

  test("counts closed connections", () => {
    const t = new ConnectionTracker()
    t.update(snap(conn("a", 1, 1), conn("b", 1, 1)), 0)
    expect(t.update(snap(conn("a", 1, 1)), 1000).closed).toBe(1)
  })
})

describe("DailyStats", () => {
  const noon = new Date(2026, 11, 10, 12).getTime()

  test("fresh state is partial and starts from first observation", () => {
    const d = new DailyStats(null, noon)
    d.observeCore({ up: 1000, down: 5000 }, noon)
    expect(d.state.total).toEqual({ up: 0, down: 0 })
    d.observeCore({ up: 1100, down: 5500 }, noon + 1000)
    expect(d.state.total).toEqual({ up: 100, down: 500 })
    expect(d.state.partialSince).toBe(noon)
  })

  test("core restart counts the new cumulative value", () => {
    const d = new DailyStats(null, noon)
    d.observeCore({ up: 1000, down: 1000 }, noon)
    d.observeCore({ up: 30, down: 40 }, noon + 1000)
    expect(d.state.total).toEqual({ up: 30, down: 40 })
  })

  test("same-day state resumes and includes the gap", () => {
    const d = new DailyStats(
      { date: localDate(noon), total: { up: 10, down: 10 }, byName: {}, lastCore: { up: 100, down: 100 }, partialSince: null },
      noon,
    )
    d.observeCore({ up: 150, down: 300 }, noon)
    expect(d.state.total).toEqual({ up: 60, down: 210 })
  })

  test("stale state from yesterday is discarded", () => {
    const yesterday = localDate(noon - 86400_000)
    const d = new DailyStats(
      { date: yesterday, total: { up: 9, down: 9 }, byName: { a: { up: 1, down: 1 } }, lastCore: { up: 1, down: 1 }, partialSince: null },
      noon,
    )
    d.observeCore({ up: 500, down: 500 }, noon)
    expect(d.state.total).toEqual({ up: 0, down: 0 })
    expect(d.get("a")).toEqual({ up: 0, down: 0 })
  })

  test("midnight rollover keeps baseline and resets counters", () => {
    const late = new Date(2026, 11, 10, 23, 59, 59).getTime()
    const d = new DailyStats(null, late)
    d.observeCore({ up: 0, down: 0 }, late)
    d.add("n", 5, 5, late)
    d.observeCore({ up: 10, down: 20 }, late + 2000)
    expect(d.state.date).toBe("2026-12-11")
    expect(d.state.total).toEqual({ up: 10, down: 20 })
    expect(d.state.partialSince).toBeNull()
    expect(d.get("n")).toEqual({ up: 0, down: 0 })
  })
})

test("StateStore round-trips per server", async () => {
  const path = `${process.env.TMPDIR ?? "/tmp"}/mihoflow-test-${process.pid}/state.json`
  const s = new StateStore(path)
  const st = { date: "2026-12-10", total: { up: 1, down: 2 }, byName: {}, lastCore: null, partialSince: null }
  await s.save("http://a", st)
  await s.save("http://b", { ...st, total: { up: 3, down: 4 } })
  expect((await s.load("http://a"))!.total).toEqual({ up: 1, down: 2 })
  expect((await s.load("http://b"))!.total).toEqual({ up: 3, down: 4 })
  expect(await s.load("http://c")).toBeNull()
})
