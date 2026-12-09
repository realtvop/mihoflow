/**
 * Print one rendered frame as plain text, without taking over the terminal.
 *
 *   bun scripts/snapshot.tsx [--cols 160] [--rows 45] [--wait 3000] [mihoflow options…]
 */
import { testRender } from "@opentui/react/test-utils"
import { parseArgs } from "node:util"
import { Store } from "../src/app/store"
import { loadConfig } from "../src/config"
import { App } from "../src/ui/App"

const { values, tokens } = parseArgs({
  args: Bun.argv.slice(2),
  options: { cols: { type: "string" }, rows: { type: "string" }, wait: { type: "string" } },
  strict: false,
  tokens: true,
})
const own = new Set(["cols", "rows", "wait"])
const rest: string[] = []
for (const t of tokens ?? []) {
  if (t.kind === "option" && !own.has(t.name)) rest.push(t.rawName, ...(t.value !== undefined ? [t.value] : []))
  else if (t.kind === "positional") rest.push(t.value)
}

const config = loadConfig(rest)
if (config === "help") process.exit(0)
// Don't touch the real daily counters.
config.statePath = `${process.env.TMPDIR ?? "/tmp"}/mihoflow-snapshot-${process.pid}.json`

const store = new Store(config)
await store.start()
await Bun.sleep(Number(values.wait ?? 3000))
const t = await testRender(<App store={store} onQuit={() => {}} />, {
  width: Number(values.cols ?? process.stdout.columns ?? 160),
  height: Number(values.rows ?? process.stdout.rows ?? 45),
})
await t.renderOnce()
console.log(t.captureCharFrame())
await store.stop()
process.exit(0)
