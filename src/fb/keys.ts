export type KeyName = "up" | "down" | "left" | "right" | "escape" | "q" | "t" | "l" | "ctrl-c"

/** Decode a raw stdin chunk from a terminal in raw mode into key names. */
export function parseKeys(chunk: string): KeyName[] {
  const out: KeyName[] = []
  for (let i = 0; i < chunk.length; i++) {
    const c = chunk[i]!
    if (c === "\x03") out.push("ctrl-c")
    else if (c === "\x1b") {
      const seq = chunk.slice(i + 1, i + 3)
      const arrow = { "[A": "up", "[B": "down", "[C": "right", "[D": "left", OA: "up", OB: "down", OC: "right", OD: "left" }[seq] as
        | KeyName
        | undefined
      if (arrow) {
        out.push(arrow)
        i += 2
      } else out.push("escape")
    } else if (c === "q" || c === "Q") out.push("q")
    else if (c === "t" || c === "T") out.push("t")
    else if (c === "l" || c === "L") out.push("l")
  }
  return out
}
