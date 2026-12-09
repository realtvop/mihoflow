import { parseArgs } from "node:util"
import { homedir } from "node:os"
import { join } from "node:path"

export interface Config {
  url: string
  secret?: string
  /** URL used for delay tests. */
  testUrl: string
  /** Delay test timeout, ms. */
  testTimeout: number
  /** Seconds between automatic delay test rounds (0 disables). */
  testInterval: number
  /** Connections poll interval, ms. */
  pollInterval: number
  /** Where daily traffic counters are persisted. */
  statePath: string
}

export const HELP = `mihoflow — full-screen mihomo flow & traffic dashboard

Usage: mihoflow [options]

Options:
  -u, --url <url>          external-controller URL   (env MIHOMO_URL, default http://127.0.0.1:9090)
  -s, --secret <secret>    controller secret          (env MIHOMO_SECRET)
      --test-url <url>     delay test URL             (default https://www.gstatic.com/generate_204)
      --timeout <ms>       delay test timeout         (default 5000)
      --interval <sec>     auto delay test interval   (default 300, 0 = off)
      --poll <ms>          connections poll interval  (default 1000)
      --state <file>       traffic state file         (default ~/.local/state/mihoflow/state.json)
  -h, --help               show this help
`

export function loadConfig(argv = Bun.argv.slice(2), env = process.env): Config | "help" {
  const { values } = parseArgs({
    args: argv,
    options: {
      url: { type: "string", short: "u" },
      secret: { type: "string", short: "s" },
      "test-url": { type: "string" },
      timeout: { type: "string" },
      interval: { type: "string" },
      poll: { type: "string" },
      state: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
    strict: true,
  })
  if (values.help) return "help"

  let url = values.url ?? env.MIHOMO_URL ?? "http://127.0.0.1:9090"
  if (!/^https?:\/\//.test(url)) url = `http://${url}`

  const num = (v: string | undefined, def: number, name: string) => {
    if (v === undefined) return def
    const n = Number(v)
    if (!Number.isFinite(n) || n < 0) throw new Error(`invalid --${name}: ${v}`)
    return n
  }

  const stateDir = env.XDG_STATE_HOME ?? join(homedir(), ".local", "state")
  return {
    url,
    secret: values.secret ?? env.MIHOMO_SECRET ?? undefined,
    testUrl: values["test-url"] ?? "https://www.gstatic.com/generate_204",
    testTimeout: num(values.timeout, 5000, "timeout"),
    testInterval: num(values.interval, 300, "interval"),
    pollInterval: Math.max(250, num(values.poll, 1000, "poll")),
    statePath: values.state ?? join(stateDir, "mihoflow", "state.json"),
  }
}
