#!/usr/bin/env bun
import { createCliRenderer } from "@opentui/core"
import { createRoot } from "@opentui/react"
import { Store } from "./app/store"
import { HELP, loadConfig } from "./config"
import { App } from "./ui/App"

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
const renderer = await createCliRenderer({ exitOnCtrlC: false, targetFps: 30 })

let quitting = false
async function quit() {
  if (quitting) return
  quitting = true
  await store.stop()
  renderer.destroy()
  process.exit(0)
}
process.on("SIGTERM", quit)

createRoot(renderer).render(<App store={store} onQuit={quit} />)
void store.start()
