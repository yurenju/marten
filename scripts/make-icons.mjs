#!/usr/bin/env node
/**
 * Generate the PWA icons into public/.
 *
 * Written by hand rather than exported from a design tool so the icons are reproducible
 * from the repo alone — no binary source of truth, no "which Figma file was this?".
 * A PWA is only installable with a 192 and a 512 icon, and iOS needs a PNG
 * apple-touch-icon (it ignores SVG), so PNG it is.
 */
import { deflateSync } from 'node:zlib'
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'public')

const BACKGROUND = [0x1a, 0x1d, 0x23]
const FOREGROUND = [0xf5, 0xf0, 0xe6]

/** The mark: a lowercase "m" drawn as three stems under one bar. */
function paint(size) {
  const pixels = new Uint8Array(size * size * 3)
  for (let i = 0; i < size * size; i++) pixels.set(BACKGROUND, i * 3)

  const unit = size / 16
  const stem = Math.round(unit * 1.6)
  const top = Math.round(unit * 5)
  const bottom = Math.round(unit * 11)
  const left = Math.round(unit * 3)
  const right = Math.round(unit * 13) - stem
  const middle = Math.round((left + right) / 2)

  const fill = (x0, y0, x1, y1) => {
    for (let y = Math.max(0, y0); y < Math.min(size, y1); y++) {
      for (let x = Math.max(0, x0); x < Math.min(size, x1); x++) {
        pixels.set(FOREGROUND, (y * size + x) * 3)
      }
    }
  }

  fill(left, top, left + stem, bottom)
  fill(middle, top, middle + stem, bottom)
  fill(right, top, right + stem, bottom)
  fill(left, top, right + stem, top + stem)

  return pixels
}

function png(size) {
  const raw = paint(size)
  // PNG scanlines are each prefixed with a filter byte; 0 means "no filter".
  const scanlines = Buffer.alloc(size * (size * 3 + 1))
  for (let y = 0; y < size; y++) {
    scanlines[y * (size * 3 + 1)] = 0
    Buffer.from(raw.subarray(y * size * 3, (y + 1) * size * 3)).copy(
      scanlines,
      y * (size * 3 + 1) + 1,
    )
  }

  const chunk = (type, data) => {
    const length = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(body) >>> 0)
    return Buffer.concat([length, body, crc])
  }

  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header[8] = 8 // bit depth
  header[9] = 2 // truecolour

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(scanlines, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

function crc32(buffer) {
  let crc = 0xffffffff
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return crc ^ 0xffffffff
}

for (const [name, size] of [
  ['icon-192.png', 192],
  ['icon-512.png', 512],
  ['apple-touch-icon.png', 180],
]) {
  writeFileSync(join(OUT, name), png(size))
  console.log(`wrote public/${name}`)
}
