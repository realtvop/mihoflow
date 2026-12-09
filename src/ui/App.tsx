import { useKeyboard, useTerminalDimensions } from "@opentui/react"
import { useState, useSyncExternalStore } from "react"
import type { Store } from "../app/store"
import { ConnTable } from "./ConnTable"
import { FlowView } from "./FlowView"
import { Header } from "./Header"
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
  const [showClients, setShowClients] = useState(true)
  const [showConns, setShowConns] = useState(true)

  useKeyboard((key) => {
    if (key.name === "q" || key.name === "escape" || (key.ctrl && key.name === "c")) onQuit()
    else if (key.name === "c") setShowClients((v) => !v)
    else if (key.name === "l") setShowConns((v) => !v)
    else if (key.name === "t") void store.testDelays()
  })

  const connRows = Math.max(3, Math.min(10, Math.floor(height * 0.22)))
  const showTable = showConns && height >= 30

  return (
    <box flexDirection="column" width="100%" height="100%" backgroundColor={theme.bg}>
      <Header snap={snap} url={store.config.url} sparkWidth={Math.max(8, Math.min(40, width - 150))} />
      <FlowView snap={snap} showClients={showClients} />
      {showTable && <ConnTable snap={snap} rows={connRows} width={width} />}
      <box height={1} flexShrink={0} paddingLeft={1}>
        <text>
          <Key k="q" label="退出" />
          <Key k="c" label={showClients ? "隐藏来源" : "显示来源"} />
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
