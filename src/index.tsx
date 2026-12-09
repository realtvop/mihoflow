#!/usr/bin/env bun
import { Store } from "./app/store"
import { HELP, loadConfig } from "./config"

let config
try {
  config = loadConfig()
} catch (e) {
  console.error(e instanceof Error ? e.message : e)
  console.error(HELP)
  process.exit(2)
}
if (config === "help") {
  console.log(HELP)
  process.exit(0)
}

const store = new Store(config)

if (config.png) {
  const { renderPng } = await import("./fb/main")
  await renderPng(store, config, config.png, config.pngSize)
  process.exit(0)
} else if (config.fb) {
  const { runFramebuffer } = await import("./fb/main")
  await runFramebuffer(store, config)
} else {
  await runTui(store)
}

async function runTui(store: Store) {
  const { createCliRenderer } = await import("@opentui/core")
  const { createRoot } = await import("@opentui/react")
  const { App } = await import("./ui/App")
  const renderer = await createCliRenderer({ exitOnCtrlC: false, targetFps: 30 })

  let quitting = false
  const quit = async () => {
    if (quitting) return
    quitting = true
    await store.stop()
    renderer.destroy()
    process.exit(0)
  }
  process.on("SIGTERM", quit)

  createRoot(renderer).render(<App store={store} onQuit={quit} />)
  void store.start()
}
