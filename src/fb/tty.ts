import { dlopen, FFIType } from "bun:ffi"

const KDSETMODE = 0x4b3a
const KD_TEXT = 0
const KD_GRAPHICS = 1

let libc: { symbols: { ioctl: (fd: number, req: number, arg: number) => number } } | null = null
function ioctl(fd: number, req: number, arg: number): number {
  if (process.platform !== "linux") return -1
  libc ??= dlopen("libc.so.6", {
    ioctl: { args: [FFIType.i32, FFIType.u64, FFIType.i32], returns: FFIType.i32 },
  }) as unknown as typeof libc
  return libc!.symbols.ioctl(fd, req, arg)
}

/**
 * Put the Linux virtual console into graphics mode so the kernel stops drawing text
 * (cursor, printk, our own stdout) over the framebuffer. Always restored on exit.
 * Returns false when stdin isn't a virtual console (e.g. over SSH).
 */
export function enterGraphicsMode(fd = 0): boolean {
  const ok = ioctl(fd, KDSETMODE, KD_GRAPHICS) === 0
  if (ok) {
    const restore = () => ioctl(fd, KDSETMODE, KD_TEXT)
    process.once("exit", restore)
  }
  return ok
}

export function leaveGraphicsMode(fd = 0) {
  ioctl(fd, KDSETMODE, KD_TEXT)
}
