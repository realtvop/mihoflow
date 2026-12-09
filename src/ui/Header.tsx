import type { Snapshot } from "../app/store"
import { fmtBytes, fmtRate } from "./format"
import { theme } from "./theme"

const BARS = "▁▂▃▄▅▆▇█"

export function sparkline(values: number[], width: number): string {
  const v = values.slice(-width)
  const max = Math.max(1, ...v)
  const s = v.map((x) => (x <= 0 ? " " : BARS[Math.min(7, Math.floor((x / max) * 7.999))]!)).join("")
  return s.padStart(width, " ")
}

const hhmm = (t: number) => new Date(t).toTimeString().slice(0, 5)

export function Header({ snap, url, sparkWidth }: { snap: Snapshot; url: string; sparkWidth: number }) {
  const dot = snap.status === "ok" ? theme.good : snap.status === "error" ? theme.bad : theme.warn
  const t = snap.today.total
  const conns = snap.samples.length
  return (
    <box
      border
      borderStyle="rounded"
      borderColor={theme.border}
      title=" mihoflow "
      titleAlignment="left"
      flexDirection="column"
      paddingLeft={1}
      paddingRight={1}
      height={4}
      flexShrink={0}
    >
      <text>
        <span fg={dot}>●</span>
        <span fg={theme.text}> {url}</span>
        <span fg={theme.dim}>
          {"  "}mihomo {snap.version ?? "?"}
        </span>
        <span fg={theme.dim}>{"   连接 "}</span>
        <span fg={theme.text}>{conns}</span>
        {snap.memory !== undefined && (
          <>
            <span fg={theme.dim}>{"   内存 "}</span>
            <span fg={theme.text}>{fmtBytes(snap.memory)}</span>
          </>
        )}
        {snap.status === "error" && <span fg={theme.bad}>{"   ✗ " + (snap.error ?? "error")}</span>}
      </text>
      <text>
        <span fg={theme.dim}>实时 </span>
        <span fg={theme.down}>↓{fmtRate(snap.rate.down).padStart(9)}</span>
        <span fg={theme.up}> ↑{fmtRate(snap.rate.up).padStart(9)} </span>
        <span fg={theme.down}>{sparkline(snap.history.map((h) => h.down), sparkWidth)}</span>
        <span fg={theme.dim}>{"   今日 "}</span>
        <span fg={theme.down}>↓{fmtBytes(t.down)}</span>
        <span fg={theme.up}> ↑{fmtBytes(t.up)}</span>
        <span fg={theme.text}> Σ{fmtBytes(t.down + t.up)}</span>
        {snap.today.partialSince !== null && <span fg={theme.faint}> (自 {hhmm(snap.today.partialSince)} 起)</span>}
        <span fg={theme.dim}>{"   启动以来 "}</span>
        <span fg={theme.down}>↓{fmtBytes(snap.coreTotal.down)}</span>
        <span fg={theme.up}> ↑{fmtBytes(snap.coreTotal.up)}</span>
        <span fg={theme.text}> Σ{fmtBytes(snap.coreTotal.down + snap.coreTotal.up)}</span>
      </text>
    </box>
  )
}
