import type { Snapshot } from "../app/store"
import { connThrough } from "../graph/flow"
import { fmtBytes, fmtRate, padEnd, padStart, truncate } from "./format"
import { ruleText } from "./rules"
import { theme } from "./theme"

export interface ConnTableProps {
  snap: Snapshot
  rows: number
  width: number
  /** Only show connections through this node (`c:`/`g:`/`p:` id). */
  through?: string | null
}

export function ConnTable({ snap, rows, width, through }: ConnTableProps) {
  const top = snap.samples
    .filter((s) => (through ? connThrough(s, through) : s.conn.metadata.type !== "Inner"))
    .sort(
      (a, b) =>
        b.rateDown + b.rateUp - (a.rateDown + a.rateUp) ||
        b.conn.download + b.conn.upload - (a.conn.download + a.conn.upload),
    )
    .slice(0, rows)

  // Fixed columns; host and chain share what's left.
  const inner = Math.max(40, width - 4)
  const wSrc = 16
  const wRule = 22
  const wNum = 10
  const flex = inner - wSrc - wRule - wNum * 3 - 6
  const wHost = Math.max(12, Math.floor(flex * 0.45))
  const wChain = Math.max(10, flex - wHost)

  return (
    <box
      border
      borderStyle="rounded"
      borderColor={theme.border}
      title={through ? ` 经过 ${through.slice(2)} 的连接 · 前 ${rows} ` : ` 活动连接 · 前 ${rows} (按速率) `}
      titleAlignment="left"
      flexDirection="column"
      paddingLeft={1}
      paddingRight={1}
      height={rows + 3}
      flexShrink={0}
    >
      <text fg={theme.dim}>
        {padEnd("目标", wHost)} {padEnd("来源", wSrc)} {padEnd("规则", wRule)} {padEnd("链路", wChain)}{" "}
        {padStart("下行", wNum)} {padStart("上行", wNum)} {padStart("累计", wNum)}
      </text>
      {top.map((s) => {
        const m = s.conn.metadata
        const host = `${m.host || m.sniffHost || m.destinationIP}:${m.destinationPort}`
        const rule = ruleText(s.conn.rule, s.conn.rulePayload)
        const chain = [...s.conn.chains].reverse().join(" → ")
        const active = s.rateDown + s.rateUp > 0
        return (
          <text key={s.conn.id}>
            <span fg={active ? theme.text : theme.dim}>{padEnd(truncate(host, wHost), wHost)}</span>{" "}
            <span fg={theme.client}>{padEnd(truncate(m.sourceIP || m.inboundName || "-", wSrc), wSrc)}</span>{" "}
            <span fg={theme.rule}>{padEnd(truncate(rule, wRule), wRule)}</span>{" "}
            <span fg={theme.group}>{padEnd(truncate(chain, wChain), wChain)}</span>{" "}
            <span fg={s.rateDown > 0 ? theme.down : theme.faint}>{padStart(fmtRate(s.rateDown), wNum)}</span>{" "}
            <span fg={s.rateUp > 0 ? theme.up : theme.faint}>{padStart(fmtRate(s.rateUp), wNum)}</span>{" "}
            <span fg={theme.dim}>{padStart(fmtBytes(s.conn.download + s.conn.upload), wNum)}</span>
          </text>
        )
      })}
    </box>
  )
}
