// @vitest-environment happy-dom
// A layered file (PSD, .pcraft...) pasted or dropped becomes an editable image: a frame whose picture is
// the engine's flattened render and whose `data-doop-photo` names the stored document.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Frame } from '../shared/types'

const api = {
  uploadAsset: vi.fn(async () => ({ url: '/a/unused.png' })),
  createFrame: vi.fn(async (canvasId: string, rest: Partial<Frame>) => ({ ...rest, canvasId, id: 'f1' }) as Frame),
}
vi.mock('../src/lib/api', () => ({ api }))
vi.mock('../src/lib/posthog', () => ({ posthog: { capture: vi.fn() } }))
const readLayeredImage = vi.fn(async () => ({
  width: 640,
  height: 480,
  picture: 'https://dream.test/a/render.png',
  document: 'https://dream.test/a/doc.pcraft',
  warnings: [],
}))
vi.mock('../src/lib/photoImport', () => ({ readLayeredImage }))

const { splitIncoming, hasIncoming, pasteFilesCentered } = await import('../src/lib/frameClipboard')

beforeEach(() => vi.clearAllMocks())

describe('layered files', () => {
  it('sorts a PSD apart from bitmaps, whatever type the system gave it', () => {
    const psd = new File(['8BPS'], 'Poster.psd', { type: 'image/vnd.adobe.photoshop' })
    const png = new File(['png'], 'Photo.png', { type: 'image/png' })
    const incoming = splitIncoming([psd, png])
    expect(incoming.layered).toEqual([psd])
    expect(incoming.images).toEqual([png])
    expect(hasIncoming(splitIncoming([psd]))).toBe(true)
  })

  it('lands as a picture that names its editable document', async () => {
    const psd = new File(['8BPS'], 'Poster.psd', { type: '' })
    await pasteFilesCentered('c1', splitIncoming([psd]))
    expect(readLayeredImage).toHaveBeenCalledWith(psd, expect.any(Function))
    const [canvasId, frame] = api.createFrame.mock.calls[0]!
    expect(canvasId).toBe('c1')
    expect(frame).toMatchObject({ name: 'Poster' })
    const img = new DOMParser().parseFromString(frame.html!, 'text/html').querySelector('img')!
    expect(img.getAttribute('src')).toBe('https://dream.test/a/render.png')
    expect(img.getAttribute('data-doop-photo')).toBe('https://dream.test/a/doc.pcraft')
    expect(img.getAttribute('data-doop-drawing')).toBe('image')
    expect(frame.width! / frame.height!).toBeCloseTo(640 / 480)
  })
})
