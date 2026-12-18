// The image engine's WebAssembly build (public/photo-engine/, `bun run build:photo-engine`) end to
// end: open a PNG, run commands, undo, render and save. Skipped where the engine is not built.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { deflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'

const dir = join(import.meta.dirname, '..', 'public', 'photo-engine')
const built = existsSync(join(dir, 'dream_photo_engine_bg.wasm'))

type Engine = {
  open(name: string, bytes: Uint8Array): string
  commands(): string
  run(id: string, params: string): string
  inspect(): string
  undo(): boolean
  redo(): boolean
  renderPng(maxSide: number): Uint8Array
  save(format: string): Uint8Array
}

function crc32(bytes: Uint8Array): number {
  let c = ~0
  for (const b of bytes) {
    c ^= b
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1))
  }
  return ~c >>> 0
}

function chunk(type: string, data: Uint8Array): Buffer {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(data.length, 0)
  head.write(type, 4, 'latin1')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0)
  return Buffer.concat([head, data, crc])
}

/** A solid RGBA PNG. */
function png(width: number, height: number, rgba: number[]): Uint8Array {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr.set([8, 6, 0, 0, 0], 8)
  const row = [0, ...Array.from({ length: width }, () => rgba).flat()]
  const raw = Buffer.from(Array.from({ length: height }, () => row).flat())
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array())])
}

describe.skipIf(!built)('photo engine (wasm)', () => {
  it('opens, edits, undoes, renders and saves', async () => {
    const mod = (await import(pathToFileURL(join(dir, 'dream_photo_engine.js')).href)) as {
      default: (init: { module_or_path: Uint8Array }) => Promise<unknown>
      PhotoEngine: new () => Engine
    }
    await mod.default({ module_or_path: readFileSync(join(dir, 'dream_photo_engine_bg.wasm')) })
    const engine = new mod.PhotoEngine()

    const opened = JSON.parse(engine.open('red.png', png(4, 3, [255, 0, 0, 255]))) as { width: number; layers: number }
    expect(opened.width).toBe(4)

    const ids = (JSON.parse(engine.commands()) as { id: string }[]).map((c) => c.id)
    expect(ids).toContain('image.adjustments.invert')

    const before = engine.renderPng(0)
    engine.run('image.adjustments.invert', '{}')
    const inverted = engine.renderPng(0)
    expect(Buffer.compare(before, inverted)).not.toBe(0)
    expect(engine.undo()).toBe(true)
    expect(Buffer.compare(before, engine.renderPng(0))).toBe(0)
    expect(engine.redo()).toBe(true)

    engine.run('layer.new.layer', '{}')
    expect(engine.inspect()).toContain('Layer 1')

    const again = new mod.PhotoEngine()
    const reopened = JSON.parse(again.open('copy.pcraft', engine.save('pcraft'))) as { layers: number }
    expect(reopened.layers).toBe(opened.layers + 1)
    expect(Buffer.compare(inverted, again.renderPng(0))).toBe(0)
    expect(engine.save('psd').length).toBeGreaterThan(0)
  }, 120_000)
})
