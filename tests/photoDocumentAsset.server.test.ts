// An editable image's PhotoCraft document (shared/photoDocument.ts) is stored as an asset: a ZIP
// is accepted under its own media type, anything else is refused, and it is served only as a download.
import { expect, it } from 'vitest'
import { Client, startServer } from './harness.ts'

it('stores a .pcraft document and serves it as a download', async () => {
  const server = await startServer()
  try {
    const owner = new Client(server)
    await owner.signUp('photo@test.dev', 'Photo Owner')
    const canvas = await (await owner.post('/api/canvases', { name: 'Photos' })).json()
    const upload = (body: Buffer) =>
      owner.req(`/api/canvases/${canvas.id}/assets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/vnd.dream-design.pcraft' },
        body: new Uint8Array(body),
      })

    const zip = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(60)])
    const stored = await upload(zip)
    const asset = (await stored.json()) as { url: string; mime: string }
    expect(stored.status, JSON.stringify(asset)).toBe(200)
    expect(asset.mime).toBe('application/vnd.dream-design.pcraft')
    expect(asset.url).toMatch(/\/a\/[A-Za-z0-9_-]+\.pcraft$/)

    const served = await owner.req(new URL(asset.url).pathname)
    expect(served.status).toBe(200)
    expect(served.headers.get('content-disposition')).toMatch(/^attachment/)
    expect(served.headers.get('content-security-policy')).toBe("default-src 'none'")
    expect(Buffer.from(await served.arrayBuffer()).equals(zip)).toBe(true)

    expect((await upload(Buffer.from('<html><script>alert(1)</script></html>'))).status).toBe(400)
  } finally {
    await server.stop()
  }
})
