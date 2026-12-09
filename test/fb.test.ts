import { expect, test } from "bun:test"
import { convertFrame } from "../src/fb/framebuffer"
import { parseKeys } from "../src/fb/keys"

test("converts RGBA to XRGB8888 honouring stride", () => {
  const rgba = new Uint8Array([0x11, 0x22, 0x33, 0xff, 0xaa, 0xbb, 0xcc, 0xff])
  const out = new Uint8Array(12 * 1) // stride 12 bytes: 2 px + 4 bytes padding
  convertFrame(rgba, 2, 1, { width: 2, height: 1, stride: 12, bpp: 32 }, out)
  expect([...out]).toEqual([0x33, 0x22, 0x11, 0, 0xcc, 0xbb, 0xaa, 0, 0, 0, 0, 0])
})

test("converts RGBA to RGB565", () => {
  const rgba = new Uint8Array([0xff, 0x00, 0x00, 0xff, 0x00, 0xff, 0x00, 0xff])
  const out = new Uint8Array(4)
  convertFrame(rgba, 2, 1, { width: 2, height: 1, stride: 4, bpp: 16 }, out)
  expect([...new Uint16Array(out.buffer)]).toEqual([0xf800, 0x07e0])
})

test("parses raw key sequences", () => {
  expect(parseKeys("\x1b[A\x1b[Bq")).toEqual(["up", "down", "q"])
  expect(parseKeys("\x1b")).toEqual(["escape"])
  expect(parseKeys("\x03t")).toEqual(["ctrl-c", "t"])
})

test("--fb takes an optional device; --tui wins", async () => {
  const { loadConfig } = await import("../src/config")
  const base = ["-u", "h:1"]
  const c = (a: string[], env: Record<string, string> = {}) => {
    const r = loadConfig([...base, ...a], env)
    if (r === "help") throw new Error("help")
    return r
  }
  expect(c(["--fb"]).fb).toBe("/dev/fb0")
  expect(c(["--fb", "/dev/fb1"]).fb).toBe("/dev/fb1")
  expect(c(["--fb=/dev/fb2", "--poll", "500"]).fb).toBe("/dev/fb2")
  expect(c([]).fb).toBeUndefined()
  expect(c(["--fb", "--tui"]).fb).toBeUndefined()
  expect(c(["--png", "x.png", "--size", "800x600"]).pngSize).toEqual({ width: 800, height: 600 })
  expect(c(["--font", "a.ttf", "--font", "b.otf"]).fonts).toEqual(["a.ttf", "b.otf"])
})
