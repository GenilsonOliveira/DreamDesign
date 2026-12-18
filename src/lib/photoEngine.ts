// Dream Design's image engine: PhotoCraft's editing engine compiled to WebAssembly
// (photo-engine/, built into public/photo-engine/ by `bun run build:photo-engine`). Loaded on
// first use, once per page; JSON crosses the boundary as text and is parsed here.

/** What `open` reports about a document it opened. */
export type OpenedDocument = {
  index: number
  name: string
  width: number
  height: number
  layers: number
  warnings: string[]
}

/** One engine command as the registry lists it: `id`, its parameters and whether it can run now. */
export type PhotoCommand = { id: string; [field: string]: unknown }

/** The wasm-bindgen class, as `public/photo-engine/dream_photo_engine.d.ts` declares it. */
export type RawEngine = {
  open(name: string, bytes: Uint8Array): string
  commands(): string
  run(id: string, paramsJson: string): string
  inspect(): string
  documents(): string
  select(index: number): boolean
  undo(): boolean
  redo(): boolean
  renderPng(maxSide: number): Uint8Array
  save(format: string): Uint8Array
  free(): void
}

type EngineModule = {
  default: (init?: { module_or_path?: string }) => Promise<unknown>
  PhotoEngine: new () => RawEngine
}

const MODULE_URL = '/photo-engine/dream_photo_engine.js'

let loading: Promise<EngineModule> | null = null

function loadModule(): Promise<EngineModule> {
  loading ??= (async () => {
    // A full URL built at run time: Vite rewrites a literal import path (adding `?import` to a
    // public file, which it then refuses), so the engine is fetched as the plain module it is.
    const url = new URL(MODULE_URL, window.location.origin).href
    const mod = (await import(/* @vite-ignore */ url)) as EngineModule
    await mod.default()
    return mod
  })()
  return loading
}

/** An editing session over the engine: open images, run commands, undo, render and save. */
export class PhotoSession {
  private readonly raw: RawEngine

  private constructor(raw: RawEngine) {
    this.raw = raw
  }

  static async create(): Promise<PhotoSession> {
    const mod = await loadModule()
    return new PhotoSession(new mod.PhotoEngine())
  }

  /** A session over an engine instance loaded some other way (Node, in tests). */
  static wrap(raw: RawEngine): PhotoSession {
    return new PhotoSession(raw)
  }

  /** Opens an image or document from its bytes; `name`'s extension says what it is (png, psd, pcraft...). */
  open(name: string, bytes: Uint8Array): OpenedDocument {
    return JSON.parse(this.raw.open(name, bytes)) as OpenedDocument
  }

  commands(): PhotoCommand[] {
    return JSON.parse(this.raw.commands()) as PhotoCommand[]
  }

  /** Runs engine command `id` (for example `image.adjustments.invert`) on the active document. */
  run(id: string, params: Record<string, unknown> = {}): unknown {
    return JSON.parse(this.raw.run(id, JSON.stringify(params)))
  }

  /** The active document's structure, layers front first as Photoshop lists them. */
  inspect(): unknown {
    return JSON.parse(this.raw.inspect())
  }

  undo(): boolean {
    return this.raw.undo()
  }

  redo(): boolean {
    return this.raw.redo()
  }

  /** The active document flattened to PNG, its longer side at most `maxSide` (0: full size). */
  renderPng(maxSide = 0): Uint8Array {
    return this.raw.renderPng(maxSide)
  }

  /** `pcraft` keeps every layer and edit; `psd`, `png`, `jpg`, `webp` export. */
  save(format: string): Uint8Array {
    return this.raw.save(format)
  }

  dispose(): void {
    this.raw.free()
  }
}
