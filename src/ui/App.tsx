import { useKeyboard, useTerminalDimensions } from "@opentui/react"
import { useRef, useState, useSyncExternalStore } from "react"
import type { Store } from "../app/store"
import type { SankeyLayout } from "../graph/sankey"
import { ConnTable } from "./ConnTable"
import { FlowView } from "./FlowView"
import { Header } from "./Header"
import { navigate } from "./nav"
import { theme } from "./theme"

export interface AppProps {
  store: Store
  onQuit: () => void
}

function Key({ k, label }: { k: string; label: string }) {
  return (
    <>
      <span fg={theme.accent}>{k}</span>
      <span fg={theme.dim}> {label}   </span>
    </>
  )
}

export function App({ store, onQuit }: AppProps) {
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const { width, height } = useTerminalDimensions()
  const [showConns, setShowConns] = useState(true)
  const [selected, setSelected] = useState<string | null>(null)
  const layout = useRef<SankeyLayout | null>(null)

  useKeyboard((key) => {
    if (key.name === "q" || (key.ctrl && key.name === "c")) onQuit()
    else if (key.name === "escape") setSelected(null)
    else if (key.name === "up" || key.name === "down" || key.name === "left" || key.name === "right") {
      const dir = key.name
      if (layout.current) setSelected((cur) => navigate(layout.current!, cur, dir))
    }
    else if (key.name === "l") setShowConns((v) => !v)
    else if (key.name === "t") void store.testDelays()
  })

  const connRows = Math.max(3, Math.min(10, Math.floor(height * 0.22)))
  const showTable = showConns && height >= 30

  return (
    <box flexDirection="column" width="100%" height="100%" backgroundColor={theme.bg}>
      <Header snap={snap} url={store.config.url} sparkWidth={Math.max(8, Math.min(40, width - 150))} />
      <FlowView snap={snap} selected={selected} onLayout={(_, l) => (layout.current = l)} />
      {showTable && <ConnTable snap={snap} rows={connRows} width={width} through={selected} />}
      <box height={1} flexShrink={0} paddingLeft={1}>
        <text>
          <Key k="q" label="退出" />
          <Key k="←↑↓→" label={selected ? "移动选中" : "选中节点"} />
          {selected && <Key k="Esc" label="取消选中" />}
          <Key k="l" label={showConns ? "隐藏连接列表" : "显示连接列表"} />
          <Key k="t" label="测延迟" />
          {snap.testing ? (
            <span fg={theme.warn}>
              测速中 {snap.testing.done}/{snap.testing.total}
            </span>
          ) : snap.lastTestAt ? (
            <span fg={theme.faint}>
              上次测速 {new Date(snap.lastTestAt).toTimeString().slice(0, 8)} · {store.config.testUrl}
            </span>
          ) : null}
        </text>
      </box>
    </box>
  )
}
