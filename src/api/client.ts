import type { ConnectionsResponse, ProxiesResponse, Traffic, VersionResponse } from "./types"

export class MihomoError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message)
  }
}

export class MihomoClient {
  readonly baseUrl: string

  constructor(
    baseUrl: string,
    private readonly secret?: string,
  ) {
    this.baseUrl = baseUrl.replace(/\/+$/, "")
  }

  private headers(): Record<string, string> {
    return this.secret ? { Authorization: `Bearer ${this.secret}` } : {}
  }

  private async get<T>(path: string, timeoutMs = 5000): Promise<T> {
    const res = await fetch(this.baseUrl + path, {
      headers: this.headers(),
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!res.ok) {
      const body = await res.text().catch(() => "")
      throw new MihomoError(`${path}: HTTP ${res.status} ${body}`.trim(), res.status)
    }
    return (await res.json()) as T
  }

  version() {
    return this.get<VersionResponse>("/version")
  }

  proxies() {
    return this.get<ProxiesResponse>("/proxies")
  }

  connections() {
    return this.get<ConnectionsResponse>("/connections")
  }

  /**
   * Run a URL test for one proxy (or group, which tests its current selection).
   * Resolves to the delay in ms, or `null` when the test failed / timed out.
   */
  async delay(name: string, url: string, timeoutMs: number): Promise<number | null> {
    const q = new URLSearchParams({ url, timeout: String(timeoutMs) })
    try {
      const r = await this.get<{ delay?: number }>(
        `/proxies/${encodeURIComponent(name)}/delay?${q}`,
        timeoutMs + 2000,
      )
      return typeof r.delay === "number" && r.delay > 0 ? r.delay : null
    } catch {
      return null
    }
  }

  /**
   * Subscribe to the `/traffic` stream (one JSON object per second).
   * Reconnects automatically until `signal` is aborted.
   */
  async streamTraffic(onData: (t: Traffic) => void, signal: AbortSignal, onError?: (e: unknown) => void) {
    while (!signal.aborted) {
      try {
        const res = await fetch(this.baseUrl + "/traffic", { headers: this.headers(), signal })
        if (!res.ok || !res.body) throw new MihomoError(`/traffic: HTTP ${res.status}`, res.status)
        const decoder = new TextDecoder()
        let buf = ""
        for await (const chunk of res.body) {
          buf += decoder.decode(chunk, { stream: true })
          let nl: number
          while ((nl = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, nl).trim()
            buf = buf.slice(nl + 1)
            if (line) onData(JSON.parse(line) as Traffic)
          }
        }
      } catch (e) {
        if (signal.aborted) return
        onError?.(e)
      }
      await Bun.sleep(2000)
    }
  }
}
