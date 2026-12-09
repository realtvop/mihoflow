const RULE_ABBR: Record<string, string> = {
  DomainSuffix: "DOMAIN-SUFFIX",
  DomainKeyword: "DOMAIN-KEYWORD",
  Domain: "DOMAIN",
  DomainRegex: "DOMAIN-REGEX",
  GeoSite: "GEOSITE",
  GeoIP: "GEOIP",
  IPCIDR: "IP-CIDR",
  IPCIDR6: "IP-CIDR6",
  SrcIPCIDR: "SRC-IP-CIDR",
  IPASN: "IP-ASN",
  RuleSet: "RULE-SET",
  ProcessName: "PROCESS-NAME",
  ProcessPath: "PROCESS-PATH",
  DstPort: "DST-PORT",
  SrcPort: "SRC-PORT",
  InPort: "IN-PORT",
  InName: "IN-NAME",
  InType: "IN-TYPE",
  Network: "NETWORK",
  Match: "MATCH",
}

/** Clash-style rule text, e.g. `DOMAIN-SUFFIX,example.com`; empty rule = chained-proxy transport. */
export function ruleText(rule: string, payload: string): string {
  if (!rule) return "(链式代理)"
  const type = RULE_ABBR[rule] ?? rule.toUpperCase()
  return rule === "Match" || !payload ? type : `${type},${payload}`
}
