import type { Connection, ConnectionsResponse } from "../api/types"

export interface ConnSample {
  conn: Connection
  /** Bytes transferred since the previous snapshot. */
  dUp: number
  dDown: number
  /** Bytes/s over the last interval. */
  rateUp: number
  rateDown: number
}

export interface ConnUpdate {
  samples: ConnSample[]
  /** Seconds covered by this update (0 on the first snapshot). */
  dt: number
  /** Number of connections that closed since the previous snapshot. */
  closed: number
}

/**
 * Turns successive `/connections` snapshots into per-connection deltas and rates.
 *
 * The first snapshot only establishes a baseline: bytes of connections that were
 * already open are not counted as "new" traffic.
 */
export class ConnectionTracker {
  private last = new Map<string, { up: number; down: number }>()
  private lastTime: number | null = null

  update(snap: ConnectionsResponse, now = Date.now()): ConnUpdate {
    const conns = snap.connections ?? []
    const first = this.lastTime === null
    const dt = first ? 0 : Math.max(0.001, (now - this.lastTime!) / 1000)
    const next = new Map<string, { up: number; down: number }>()
    const samples: ConnSample[] = []

    for (const conn of conns) {
      const prev = this.last.get(conn.id)
      let dUp = 0
      let dDown = 0
      if (!first) {
        // A connection opened between two polls: all of its bytes are new.
        dUp = Math.max(0, conn.upload - (prev?.up ?? 0))
        dDown = Math.max(0, conn.download - (prev?.down ?? 0))
      }
      next.set(conn.id, { up: conn.upload, down: conn.download })
      samples.push({
        conn,
        dUp,
        dDown,
        rateUp: dt ? dUp / dt : 0,
        rateDown: dt ? dDown / dt : 0,
      })
    }

    let closed = 0
    for (const id of this.last.keys()) if (!next.has(id)) closed++

    this.last = next
    this.lastTime = now
    return { samples, dt, closed }
  }

  reset() {
    this.last.clear()
    this.lastTime = null
  }
}
