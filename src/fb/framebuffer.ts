import { closeSync, openSync, readFileSync, writeSync } from "node:fs"
import { basename } from "node:path"

export interface FbInfo {
  width: number
  height: number
  /** Bytes per line (may exceed width × 4). */
  stride: number
  bpp: number
}

/** Read geometry of /dev/fbN from sysfs. */
export function readFbInfo(device: string): FbInfo {
  const sys = `/sys/class/graphics/${basename(device)}`
  const read = (f: string) => readFileSync(`${sys}/${f}`, "utf8").trim()
  const [width, height] = read("virtual_size").split(",").map(Number) as [number, number]
  const bpp = Number(read("bits_per_pixel"))
  let stride = width * (bpp / 8)
  try {
    stride = Number(read("stride")) || stride
  } catch {}
  return { width, height, stride, bpp }
}

/**
 * Convert premultiplied RGBA (opaque) into the framebuffer's pixel format.
 * Supports XRGB8888 (32 bpp, little-endian B,G,R,X bytes) and RGB565 (16 bpp).
 */
export function convertFrame(rgba: Uint8Array, width: number, height: number, info: FbInfo, out: Uint8Array) {
  const src = new Uint32Array(rgba.buffer, rgba.byteOffset, (width * height) | 0)
  const w = Math.min(width, info.width)
  const h = Math.min(height, info.height)
  if (info.bpp === 32) {
    const dst = new Uint32Array(out.buffer, out.byteOffset, out.byteLength >> 2)
    const line = info.stride >> 2
    for (let y = 0; y < h; y++) {
      let s = y * width
      let d = y * line
      for (let x = 0; x < w; x++, s++, d++) {
        const v = src[s]!
        // RGBA in memory (LE uint32 = A B G R) → XRGB (LE uint32 = X R G B)
        dst[d] = ((v & 0xff) << 16) | (v & 0xff00) | ((v >>> 16) & 0xff)
      }
    }
    return
  }
  if (info.bpp === 16) {
    const dst = new Uint16Array(out.buffer, out.byteOffset, out.byteLength >> 1)
    const line = info.stride >> 1
    for (let y = 0; y < h; y++) {
      let s = y * width
      let d = y * line
      for (let x = 0; x < w; x++, s++, d++) {
        const v = src[s]!
        dst[d] = (((v & 0xf8) << 8) | ((v >>> 5) & 0x7e0) | ((v >>> 19) & 0x1f)) & 0xffff
      }
    }
    return
  }
  throw new Error(`unsupported framebuffer depth: ${info.bpp} bpp`)
}

export class Framebuffer {
  private fd: number
  private frame: Uint8Array

  constructor(
    readonly device: string,
    readonly info: FbInfo = readFbInfo(device),
  ) {
    if (info.bpp !== 32 && info.bpp !== 16) throw new Error(`unsupported framebuffer depth: ${info.bpp} bpp`)
    this.fd = openSync(device, "r+")
    this.frame = new Uint8Array(info.stride * info.height)
  }

  /** Blit a premultiplied RGBA image (e.g. Skia canvas data()) to the screen. */
  present(rgba: Uint8Array, width: number, height: number) {
    convertFrame(rgba, width, height, this.info, this.frame)
    writeSync(this.fd, this.frame, 0, this.frame.byteLength, 0)
  }

  clear() {
    this.frame.fill(0)
    writeSync(this.fd, this.frame, 0, this.frame.byteLength, 0)
  }

  close() {
    closeSync(this.fd)
  }
}
