#!/usr/bin/env bun
import { createCliRenderer } from "@opentui/core"
import { createRoot } from "@opentui/react"

function App() {
  return (
    <box flexGrow={1} border borderStyle="rounded" title=" mihoflow ">
      <text>mihoflow — press q to quit</text>
    </box>
  )
}

const renderer = await createCliRenderer({ exitOnCtrlC: true })
renderer.keyInput.on("keypress", (key) => {
  if (key.name === "q") renderer.destroy()
})
createRoot(renderer).render(<App />)
