import { readFileSync, readlinkSync } from "node:fs"
import type { Store } from "../app/store"
import type { Config } from "../config"
import { type Flow, FlowMemory, buildFlow } from "../graph/flow"
import { navigate } from "../ui/nav"
import { Framebuffer } from "./framebuffer"
import { parseKeys } from "./keys"
import { FbRenderer, setupFonts } from "./render"
import { enterGraphicsMode, leaveGraphicsMode } from "./tty"

/** Returns an ASCII notice when CJK / emoji fonts are missing (CJK can't be shown then). */
function fontWarning(fonts: { cjk: boolean; emoji: boolean }): string | undefined {
  const missing = [!fonts.cjk && "fonts-noto-cjk", !fonts.emoji && "fonts-noto-color-emoji"].filter(Boolean)
  if (!missing.length) return undefined
  console.error(`mihoflow: 缺少字体，中文/emoji 会显示为方块。可安装：sudo apt install ${missing.join(" ")}（或用 --font 指定字体文件）`)
  return `Missing fonts: sudo apt install ${missing.join(" ")}`
}

function flowOf(store: Store, memory: FlowMemory): Flow {
  const s = store.snap
  return buildFlow({
    samples: s.samples,
    proxies: s.proxies,
    delays: s.delays,
    today: (name) => s.today.byName[name] ?? { up: 0, down: 0 },
    memory,
  })
}

/** Render one frame to a PNG file (for previewing the framebuffer look anywhere). */
export async function renderPng(store: Store, cfg: Config, file: string, size: { width: number; height: number }) {
  fontWarning(setupFonts(cfg.fonts))
  await store.start()
  // Two connection polls are needed before rates exist.
  await Bun.sleep(Math.max(2500, cfg.pollInterval * 2.5))
  const r = new FbRenderer(size.width, size.height)
  r.render(store.snap, flowOf(store, new FlowMemory()), { selected: null, showConns: true, url: cfg.url, testUrl: cfg.testUrl })
  await Bun.write(file, await r.canvas.encode("png"))
  await store.stop()
  console.log(`wrote ${file} (${size.width}×${size.height})`)
}

/** Which virtual console this process sits on (e.g. "tty1"), if any. */
function ownVt(): string | null {
  try {
    const m = /^\/dev\/(tty\d+)$/.exec(readlinkSync("/proc/self/fd/0"))
    return m ? m[1]! : null
  } catch {
    return null
  }
}

function activeVt(): string | null {
  try {
    return readFileSync("/sys/class/tty/tty0/active", "utf8").trim()
  } catch {
    return null
  }
}

/** Full-screen dashboard drawn straight onto the Linux framebuffer. */
export async function runFramebuffer(store: Store, cfg: Config) {
  const notice = fontWarning(setupFonts(cfg.fonts))
  let fb: Framebuffer
  try {
    fb = new Framebuffer(cfg.fb!)
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    console.error(`mihoflow: 无法使用帧缓冲 ${cfg.fb}：${msg}`)
    if (/EACCES|permission/i.test(msg)) console.error("  需要把当前用户加入 video 组：sudo usermod -aG video $USER（重新登录后生效）")
    console.error("  或者用 --tui 改用终端界面。")
    process.exit(1)
  }
  const { width, height } = fb.info
  const vt = ownVt()
  if (!vt) console.error("mihoflow: 当前不在本机虚拟控制台（tty）上，画面会画到屏幕上，但键盘输入来自当前终端。")

  const r = new FbRenderer(width, height)
  const memory = new FlowMemory()
  const view = { selected: null as string | null, showConns: true, url: cfg.url, testUrl: cfg.testUrl, notice }
  let flow: Flow | null = null
  let flowRev = -1
  let dirty = true
  let wasActive = true
  let quitting = false

  const graphics = vt ? enterGraphicsMode(0) : false
  process.stdout.write("\x1b[?25l")
  if (process.stdin.isTTY) process.stdin.setRawMode(true)
  process.stdin.resume()

  const quit = async () => {
    if (quitting) return
    quitting = true
    clearInterval(timer)
    unsubscribe()
    await store.stop()
    try {
      fb.clear()
    } catch {}
    fb.close()
    if (graphics) leaveGraphicsMode(0)
    if (process.stdin.isTTY) process.stdin.setRawMode(false)
    process.stdout.write("\x1b[?25h\x1b[2J\x1b[H")
    process.exit(0)
  }

  process.stdin.on("data", (buf: Buffer) => {
    for (const key of parseKeys(buf.toString("latin1"))) {
      if (key === "q" || key === "ctrl-c") void quit()
      else if (key === "escape") view.selected = null
      else if (key === "l") view.showConns = !view.showConns
      else if (key === "t") void store.testDelays()
      else if (r.geometry) view.selected = navigate(r.geometry, view.selected, key)
      dirty = true
    }
  })
  process.on("SIGTERM", quit)
  process.on("SIGINT", quit)
  process.on("SIGHUP", quit)

  const unsubscribe = store.subscribe(() => {
    dirty = true
  })
  let lastSecond = 0
  const frame = () => {
    // Don't scribble over another console the user switched to (Ctrl+Alt+Fn).
    const active = !vt || activeVt() === vt
    if (!active) {
      wasActive = false
      return
    }
    if (!wasActive) {
      wasActive = true
      dirty = true
      if (graphics) enterGraphicsMode(0)
    }
    const sec = Math.floor(Date.now() / 1000)
    if (!dirty && sec === lastSecond) return
    lastSecond = sec
    dirty = false
    if (flowRev !== store.snap.rev || !flow) {
      flow = flowOf(store, memory)
      flowRev = store.snap.rev
    }
    fb.present(r.render(store.snap, flow, view), width, height)
  }
  const timer = setInterval(frame, 100)
  void store.start()
  frame()
}
