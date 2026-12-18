// The agents' image tools (server/mcp/tools/photo.ts) over a real MCP connection: find a command, read an
// image layer's document, edit it so the layer points at the new picture and .pcraft, and a failing command
// writes nothing. Skipped where the engine is not built (`bun run build:photo-engine`).
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Client as McpClient } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { Canvas, Frame } from '../shared/types'
import { Client, startServer, type Server } from './harness.ts'

const built = existsSync(join(import.meta.dirname, '..', 'public', 'photo-engine', 'dream_photo_engine_bg.wasm'))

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

function redPng(width: number, height: number): Buffer {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr.set([8, 6, 0, 0, 0], 8)
  const row = [0, ...Array.from({ length: width }, () => [255, 0, 0, 255]).flat()]
  const raw = Buffer.from(Array.from({ length: height }, () => row).flat())
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array())])
}

let server: Server
let owner: Client
let agent: McpClient

beforeAll(async () => {
  if (!built) return
  server = await startServer()
  owner = await new Client(server).signUp('photo-tools@test.dev', 'Photo Owner')
  const { secret } = await (await owner.post('/api/agent-keys', { name: 'Photo agent' })).json()
  agent = new McpClient({ name: 'photo-test', version: '1.0.0' })
  await agent.connect(
    new StreamableHTTPClientTransport(new URL('/mcp', server.base), {
      requestInit: { headers: { Authorization: `Bearer ${secret}` } },
    }),
  )
}, 60_000)

afterAll(async () => {
  await agent?.close()
  await server?.stop()
})

async function call(name: string, args: Record<string, unknown>) {
  const result = await agent.callTool({ name, arguments: args })
  const content = result.content as { type: string; text?: string }[]
  const body = content.find((item) => item.type === 'text')!.text!
  return { error: !!result.isError, body, json: () => JSON.parse(body) }
}

async function frameOf(frame: Frame): Promise<Frame> {
  const canvas: Canvas = await (await owner.get(`/api/canvases/${frame.canvasId}`)).json()
  return canvas.frames.find((f) => f.id === frame.id)!
}

describe.skipIf(!built)('photo tools', () => {
  it('finds commands, edits an image layer and keeps its layers', async () => {
    const canvas: Canvas = await (await owner.post('/api/canvases', { name: 'Photos' })).json()
    const uploaded = await owner.req(`/api/canvases/${canvas.id}/assets`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/png' },
      body: new Uint8Array(redPng(24, 16)),
    })
    const { url } = (await uploaded.json()) as { url: string }
    const frame: Frame = await (
      await owner.post(`/api/canvases/${canvas.id}/frames`, {
        name: 'Hero',
        html: `<main><h1>Hi</h1><img class="hero" src="${url}" alt="Hero"></main>`,
      })
    ).json()

    const found = (await call('photo_commands', { query: 'invert', agent_name: 'Painter' })).json()
    expect(found.commands.map((c: { id: string }) => c.id)).toContain('image.adjustments.invert')

    const layer = { frame_id: frame.id, selector: 'img.hero', agent_name: 'Painter' }
    const before = (await call('photo_inspect', layer)).json()
    expect(before.document).toMatchObject({ width: 24, height: 16 })
    expect(before.document.layers).toHaveLength(1)
    expect(before.document_url).toBeNull()

    const edited = await call('photo_edit', {
      ...layer,
      operations: [{ command: 'image.adjustments.invert' }, { command: 'layer.new.layer', params: { name: 'Glow' } }],
    })
    expect(edited.error, edited.body).toBe(false)
    const result = edited.json()
    expect(result.src).toMatch(/\/a\/[\w-]+\.png$/)
    expect(result.document_url).toMatch(/\/a\/[\w-]+\.pcraft$/)
    expect(result.document.layers.map((l: { name: string }) => l.name)).toEqual(['Glow', 'Layer 0'])

    const html = (await frameOf(frame)).html
    expect(html).toContain(`src="${result.src}"`)
    expect(html).toContain(`data-doop-photo="${result.document_url}"`)
    expect(html).toContain('<h1>Hi</h1>')

    const after = (await call('photo_inspect', layer)).json()
    expect(after.document_url).toBe(result.document_url)
    expect(after.document.layers.map((l: { name: string }) => l.name)).toEqual(['Glow', 'Layer 0'])

    const failed = await call('photo_edit', {
      ...layer,
      operations: [{ command: 'layer.new.layer' }, { command: 'no.such.command' }],
    })
    expect(failed.error).toBe(true)
    expect(failed.body).toMatch(/operation 1 \(no\.such\.command\) failed.*Nothing was saved/)
    expect((await frameOf(frame)).html).toBe(html)

    const notImage = await call('photo_inspect', { ...layer, selector: 'h1' })
    expect(notImage.error).toBe(true)
    expect(notImage.body).toMatch(/not an <img>/)
  }, 180_000)
})
