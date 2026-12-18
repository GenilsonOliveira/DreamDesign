import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parentPort, workerData } from 'node:worker_threads'
import type { PhotoJob, PhotoReply } from './photoEngine.ts'

/**
 * The worker thread server/photoEngine.ts runs PhotoCraft's engine in (the WebAssembly build in
 * `public/photo-engine/`), so a long edit never holds up the canvas server's event loop. It loads the
 * module once and answers one job at a time: open a document, run its commands in order, and hand back
 * the document's state with, when asked, its flattened PNG and its `.pcraft`.
 */

type Engine = {
  open(name: string, bytes: Uint8Array): string
  commands(): string
  run(id: string, paramsJson: string): string
  inspect(): string
  renderPng(maxSide: number): Uint8Array
  save(format: string): Uint8Array
  free(): void
}

type EngineModule = {
  default: (init: { module_or_path: Uint8Array }) => Promise<unknown>
  PhotoEngine: new () => Engine
}

const dir: string = workerData.dir
const ready: Promise<EngineModule> = (async () => {
  const mod = (await import(pathToFileURL(join(dir, 'dream_photo_engine.js')).href)) as EngineModule
  await mod.default({ module_or_path: readFileSync(join(dir, 'dream_photo_engine_bg.wasm')) })
  return mod
})()

let commandList: string | null = null

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function answer(job: PhotoJob): Promise<PhotoReply> {
  const mod = await ready
  if (job.kind === 'commands') {
    if (!commandList) {
      const engine = new mod.PhotoEngine()
      commandList = engine.commands()
      engine.free()
    }
    return { id: job.id, ok: true, commands: commandList }
  }
  const engine = new mod.PhotoEngine()
  try {
    try {
      engine.open(job.name, job.bytes)
    } catch (error) {
      return { id: job.id, ok: false, error: `couldn't open the image: ${message(error)}` }
    }
    const results: unknown[] = []
    for (const [index, op] of job.operations.entries()) {
      try {
        results.push(JSON.parse(engine.run(op.command, JSON.stringify(op.params ?? {}))))
      } catch (error) {
        return { id: job.id, ok: false, error: message(error), failedAt: index }
      }
    }
    return {
      id: job.id,
      ok: true,
      results,
      state: engine.inspect(),
      ...(job.save ? { png: engine.renderPng(0), document: engine.save('pcraft') } : {}),
    }
  } finally {
    engine.free()
  }
}

parentPort?.on('message', (job: PhotoJob) => {
  answer(job).then(
    (reply) => parentPort?.postMessage(reply),
    (error: unknown) => parentPort?.postMessage({ id: job.id, ok: false, error: message(error) }),
  )
})
