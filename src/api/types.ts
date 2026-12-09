/** Subset of the mihomo RESTful API payloads used by mihoflow. */

export interface DelayHistory {
  time: string
  delay: number
}

export interface Proxy {
  name: string
  type: string
  alive?: boolean
  udp?: boolean
  /** Selected member, for groups (Selector / URLTest / Fallback / LoadBalance). */
  now?: string
  /** Members, for groups only. */
  all?: string[]
  history: DelayHistory[]
  /** Per-test-URL history (mihomo ≥ 1.18). */
  extra?: Record<string, { alive: boolean; history: DelayHistory[] }>
  "provider-name"?: string
  /** Outbound this proxy's own connection is dialed through (proxy chaining). */
  "dialer-proxy"?: string
}

export interface ProxiesResponse {
  proxies: Record<string, Proxy>
}

export interface ConnectionMetadata {
  network: string
  type: string
  sourceIP: string
  sourcePort: string
  destinationIP: string
  destinationPort: string
  host: string
  sniffHost?: string
  process?: string
  processPath?: string
  inboundName?: string
  remoteDestination?: string
}

export interface Connection {
  id: string
  metadata: ConnectionMetadata
  upload: number
  download: number
  start: string
  /** Outbound chain, final node first, entry policy last. */
  chains: string[]
  rule: string
  rulePayload: string
}

export interface ConnectionsResponse {
  downloadTotal: number
  uploadTotal: number
  memory?: number
  connections: Connection[] | null
}

export interface Traffic {
  /** Bytes/s. */
  up: number
  down: number
  /** Cumulative bytes since the core started (mihomo ≥ 1.19). */
  upTotal?: number
  downTotal?: number
}

export interface VersionResponse {
  version: string
  meta?: boolean
}
