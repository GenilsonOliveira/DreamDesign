import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'

/**
 * PhotoCraft's engine on the server, for the agents' photo_* tools (server/mcp/tools/photo.ts). The
 * WebAssembly build (`bun run build:photo-engine`, into `public/photo-engine/`; `dist/photo-engine/` after a
 * client build) runs in one worker thread (server/photoWorker.ts), started on first use; jobs queue and run
 * one at a time. A server without the build answers every job with ENGINE_MISSING. A job past JOB_MS is
 * given up on: the worker is ended (the next job starts a fresh one) and the job fails.
 */

const ENGINE_MISSING =
  'the image engine is not built on this server: run `bun run build:photo-engine` (needs Rust) and restart'

const JOB_MS = 120_000

/** One command for the engine: an id from photo_commands and its parameters. */
export type PhotoOperation = { command: string; params?: Record<string, unknown> }

export type PhotoJob =
  | { id: number; kind: 'commands' }
  | { id: number; kind: 'edit'; name: string; bytes: Uint8Array; operations: PhotoOperation[]; save: boolean }

export type PhotoReply =
  | {
      id: number
      ok: true
      commands?: string
      results?: unknown[]
      /** the engine's `inspect()` JSON */
      state?: string
      png?: Uint8Array
      document?: Uint8Array
    }
  | { id: number; ok: false; error: string; failedAt?: number }

/** Where the engine's build is, or null when this server has none. */
function engineDir(): string | null {
  const root = join(import.meta.dirname, '..')
  for (const dir of [join(root, 'public', 'photo-engine'), join(root, 'dist', 'photo-engine')])
    if (existsSync(join(dir, 'dream_photo_engine_bg.wasm'))) return dir
  return null
}

let worker: Worker | null = null
let nextId = 1
let queue: Promise<unknown> = Promise.resolve()

function startWorker(dir: string): Worker {
  const started = new Worker(new URL('./photoWorker.ts', import.meta.url), { workerData: { dir } })
  started.unref()
  started.on('exit', () => {
    if (worker === started) worker = null
  })
  return started
}

type JobInput = PhotoJob extends infer J ? (J extends PhotoJob ? Omit<J, 'id'> : never) : never

function send(job: JobInput): Promise<PhotoReply> {
  const dir = engineDir()
  if (!dir) return Promise.reject(new Error(ENGINE_MISSING))
  const run = () =>
    new Promise<PhotoReply>((resolve, reject) => {
      const w = (worker ??= startWorker(dir))
      const id = nextId++
      const done = () => {
        clearTimeout(timer)
        w.off('message', onMessage)
        w.off('error', onError)
      }
      const onMessage = (reply: PhotoReply) => {
        if (reply.id !== id) return
        done()
        resolve(reply)
      }
      const onError = (error: Error) => {
        done()
        worker = null
        reject(error)
      }
      const timer = setTimeout(() => {
        done()
        void w.terminate()
        worker = null
        reject(new Error(`the image engine took longer than ${JOB_MS / 1000}s and was stopped`))
      }, JOB_MS)
      w.on('message', onMessage)
      w.on('error', onError)
      w.postMessage({ ...job, id } as PhotoJob)
    })
  const result = queue.then(run, run)
  queue = result.catch(() => undefined)
  return result
}

export interface PhotoCommandInfo {
  id: string
  label?: string
  menu?: string
  params?: string
  enabled?: boolean
}

let commandCache: PhotoCommandInfo[] | null = null

/** Every engine command, as the registry lists it with a document open. */
export async function photoCommands(): Promise<PhotoCommandInfo[]> {
  if (commandCache) return commandCache
  const reply = await send({ kind: 'commands' })
  if (!reply.ok) throw new Error(reply.error)
  commandCache = JSON.parse(reply.commands ?? '[]') as PhotoCommandInfo[]
  return commandCache
}

export type PhotoEditResult =
  | { ok: true; results: unknown[]; state: Record<string, unknown>; png?: Uint8Array; document?: Uint8Array }
  | { ok: false; error: string; failedAt?: number }

/** Opens `bytes` (its kind told by `name`'s extension), runs the operations in order and, with `save`,
 *  returns the flattened PNG and the `.pcraft`. A failing operation stops the run (`failedAt`). */
export async function runPhotoEdit(
  name: string,
  bytes: Uint8Array,
  operations: PhotoOperation[],
  save: boolean,
): Promise<PhotoEditResult> {
  const reply = await send({ kind: 'edit', name, bytes, operations, save })
  if (!reply.ok)
    return { ok: false, error: reply.error, ...(reply.failedAt !== undefined ? { failedAt: reply.failedAt } : {}) }
  return {
    ok: true,
    results: reply.results ?? [],
    state: JSON.parse(reply.state ?? '{}') as Record<string, unknown>,
    ...(reply.png ? { png: reply.png } : {}),
    ...(reply.document ? { document: reply.document } : {}),
  }
}
