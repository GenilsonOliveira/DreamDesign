// The image editor's model (src/lib/imageEditor.ts) on the real engine build: every tool and panel
// operation is one engine command that lands in the document and in its history. Skipped where the
// engine is not built (`bun run build:photo-engine`).
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { deflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { ImageEditorModel } from '../src/lib/imageEditor'
import { PhotoSession, type RawEngine } from '../src/lib/photoEngine'

const dir = join(import.meta.dirname, '..', 'public', 'photo-engine')
const built = existsSync(join(dir, 'dream_photo_engine_bg.wasm'))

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

async function engine(): Promise<new () => RawEngine> {
  const mod = (await import(pathToFileURL(join(dir, 'dream_photo_engine.js')).href)) as {
    default: (init: { module_or_path: Uint8Array }) => Promise<unknown>
    PhotoEngine: new () => RawEngine
  }
  await mod.default({ module_or_path: readFileSync(join(dir, 'dream_photo_engine_bg.wasm')) })
  return mod.PhotoEngine
}

async function opened(width = 40, height = 30): Promise<ImageEditorModel> {
  const Engine = await engine()
  const session = PhotoSession.wrap(new Engine())
  session.open('photo.png', png(width, height, [255, 255, 255, 255]))
  return ImageEditorModel.of(session)
}

describe.skipIf(!built)('image editor model', () => {
  it('lists layers front first and edits them', async () => {
    const model = await opened()
    expect(model.state()).toMatchObject({ width: 40, height: 30, canUndo: false })

    model.addLayer()
    let state = model.state()
    expect(state.layers.map((l) => l.name)).toEqual(['Layer 1', 'Layer 0'])
    const top = state.layers[0]!
    expect(top.selected).toBe(true)

    model.setOpacity(top.id, 0.5)
    model.toggleVisible(model.state().layers[0]!)
    model.rename(top.id, 'Ink')
    state = model.state()
    expect(state.layers[0]).toMatchObject({ name: 'Ink', visible: false, opacity: 0.5 })

    model.arrange('back')
    expect(model.state().layers.map((l) => l.name)).toEqual(['Layer 0', 'Ink'])
    expect(model.state().canUndo).toBe(true)
    expect(model.undo()).toBe(true)
    expect(model.state().layers.map((l) => l.name)).toEqual(['Ink', 'Layer 0'])
  }, 120_000)

  it('paints, erases, moves and adjusts, each an undo step', async () => {
    const model = await opened()
    const blank = model.render()
    const brush = { size: 8, color: '#ff0000', opacity: 1, hardness: 1 }
    model.stroke(
      [
        [4, 4],
        [30, 20],
      ],
      brush,
    )
    const painted = model.render()
    expect(Buffer.compare(blank, painted)).not.toBe(0)
    model.stroke([[10, 10]], brush, true)
    model.translate(3, 0)
    model.adjust('image.adjustments.invert')
    const steps = model.state().history.length
    expect(steps).toBe(5)
    for (let i = 0; i < 3; i++) model.undo()
    expect(Buffer.compare(painted, model.render())).toBe(0)

    const { png: flat, document } = model.export()
    expect(flat.length).toBeGreaterThan(0)
    expect(document[0]).toBe(0x50)
  }, 120_000)
})
