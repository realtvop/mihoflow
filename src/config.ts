import { existsSync } from "node:fs"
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
  /** Draw on this Linux framebuffer device instead of the terminal. */
  fb?: string
  /** Render one frame to this PNG file and exit. */
  png?: string
  /** PNG size. */
  pngSize: { width: number; height: number }
  /** Extra font files for the framebuffer / PNG renderer. */
  fonts: string[]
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

Display:
      --fb [device]        draw directly on the Linux framebuffer (default /dev/fb0);
                           chosen automatically on a bare Linux console (TERM=linux)
      --tui                always use the terminal UI
      --png <file>         render one framebuffer-style frame to a PNG and exit
      --size <WxH>         PNG size                   (default 1920x1080)
      --font <file>        extra font file for --fb / --png (repeatable)
  -h, --help               show this help
`

export function loadConfig(argv = Bun.argv.slice(2), env = process.env): Config | "help" {
  // `--fb` takes an optional device: `--fb /dev/fb1` → `--fb --fb-device=/dev/fb1`.
  let fbDevice: string | undefined
  argv = argv.flatMap((a, i, all) => {
    if (a.startsWith("--fb=")) {
      fbDevice = a.slice(5)
      return ["--fb"]
    }
    if (all[i - 1] === "--fb" && a.startsWith("/dev/")) {
      fbDevice = a
      return []
    }
    return [a]
  })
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
      fb: { type: "boolean" },
      tui: { type: "boolean" },
      png: { type: "string" },
      size: { type: "string" },
      font: { type: "string", multiple: true },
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

  const size = /^(\d+)x(\d+)$/.exec(values.size ?? "1920x1080")
  if (!size) throw new Error(`invalid --size: ${values.size}`)
  const autoFb = !values.tui && !values.png && env.TERM === "linux" && existsSync("/dev/fb0")

  const stateDir = env.XDG_STATE_HOME ?? join(homedir(), ".local", "state")
  return {
    url,
    secret: values.secret ?? env.MIHOMO_SECRET ?? undefined,
    testUrl: values["test-url"] ?? "https://www.gstatic.com/generate_204",
    testTimeout: num(values.timeout, 5000, "timeout"),
    testInterval: num(values.interval, 300, "interval"),
    pollInterval: Math.max(250, num(values.poll, 1000, "poll")),
    statePath: values.state ?? join(stateDir, "mihoflow", "state.json"),
    fb: values.tui ? undefined : values.fb || fbDevice ? (fbDevice ?? "/dev/fb0") : autoFb ? "/dev/fb0" : undefined,
    png: values.png,
    pngSize: { width: Number(size[1]), height: Number(size[2]) },
    fonts: values.font ?? [],
  }
}
