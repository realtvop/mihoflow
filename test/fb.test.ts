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
