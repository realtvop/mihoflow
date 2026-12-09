import { expect, test } from "bun:test"
import { fmtBytes, truncate } from "../src/ui/format"
import { ruleText } from "../src/ui/rules"

test("format helpers", () => {
  expect(fmtBytes(0)).toBe("0B")
  expect(fmtBytes(1536)).toBe("1.50K")
  expect(fmtBytes(5 * 1024 ** 3)).toBe("5.00G")
  expect(truncate("🚀 节点选择", 6)).toBe("🚀 节…")
  expect(truncate("abc", 3)).toBe("abc")
})

test("ruleText", () => {
  expect(ruleText("DomainSuffix", "a.com")).toBe("DOMAIN-SUFFIX,a.com")
  expect(ruleText("Match", "")).toBe("MATCH")
  expect(ruleText("", "")).toBe("(链式代理)")
})
