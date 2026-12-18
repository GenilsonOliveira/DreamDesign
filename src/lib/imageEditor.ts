// The image editor's model: one PhotoCraft session (src/lib/photoEngine.ts) over an image layer's
// document, with the few operations the editor's tools and panels need, each one engine command
// (and one undo step). The React side (src/components/ImageEditor.tsx) only draws what `state()` says.
import { PhotoSession } from './photoEngine'

/** One row of the editor's Layers panel; `children` front first, as the engine and Photoshop list them. */
export type EditorLayer = {
  id: number
  name: string
  kind: string
  visible: boolean
  /** 0..1 */
  opacity: number
  selected: boolean
  children?: EditorLayer[]
}

/** Everything the editor draws, read after each operation. */
export type EditorState = {
  width: number
  height: number
  layers: EditorLayer[]
  activeLayer: number | null
  history: string[]
  canUndo: boolean
  canRedo: boolean
}

/** The brush and eraser's settings, in document pixels. */
export type BrushSettings = { size: number; color: string; opacity: number; hardness: number }

type RawLayer = {
  id: number
  name: string
  kind: string
  visible: boolean
  opacity: number
  selected: boolean
  children?: RawLayer[]
}

type RawDocument = {
  width: number
  height: number
  layers: RawLayer[]
  activeLayer: number | null
  history: string[]
  canUndo: boolean
  canRedo: boolean
}

function toLayer(raw: RawLayer): EditorLayer {
  return {
    id: raw.id,
    name: raw.name,
    kind: raw.kind,
    visible: raw.visible,
    opacity: raw.opacity,
    selected: raw.selected,
    ...(raw.children ? { children: raw.children.map(toLayer) } : {}),
  }
}

/** The file name the engine opens `url` as: its last path segment, which carries the extension. */
function fileNameOf(url: string): string {
  const path = new URL(url, window.location.origin).pathname
  return decodeURIComponent(path.slice(path.lastIndexOf('/') + 1)) || 'image.png'
}

/** The bytes the editor hands to the engine. */
export type ImageSource = {
  /** the layer's `src`, opened when it has no document yet */
  src: string
  /** the layer's `.pcraft` document (`DOOP_ATTR.photo`), opened when present */
  photo?: string | null
}

export class ImageEditorModel {
  private readonly session: PhotoSession

  private constructor(session: PhotoSession) {
    this.session = session
  }

  /** Opens an image layer: its document when it has one, else its picture, which becomes one. */
  static async open(source: ImageSource, fetchBytes: (url: string) => Promise<Uint8Array>): Promise<ImageEditorModel> {
    const url = source.photo || source.src
    const bytes = await fetchBytes(url)
    const session = await PhotoSession.create()
    try {
      session.open(fileNameOf(url), bytes)
    } catch (error) {
      session.dispose()
      throw error
    }
    return new ImageEditorModel(session)
  }

  /** Wraps a session already holding a document (tests). */
  static of(session: PhotoSession): ImageEditorModel {
    return new ImageEditorModel(session)
  }

  state(): EditorState {
    const doc = this.session.inspect() as RawDocument
    return {
      width: doc.width,
      height: doc.height,
      layers: doc.layers.map(toLayer),
      activeLayer: doc.activeLayer ?? null,
      history: doc.history ?? [],
      canUndo: doc.canUndo,
      canRedo: doc.canRedo,
    }
  }

  /** The document flattened, at most `maxSide` px on its longer side (0: full size). */
  render(maxSide = 0): Uint8Array {
    return this.session.renderPng(maxSide)
  }

  selectLayer(id: number): void {
    this.session.run('layer.select', { layer: id })
  }

  /** Shows a hidden layer, hides a shown one. */
  toggleVisible(layer: EditorLayer): void {
    this.session.run(layer.visible ? 'layer.hideLayers' : 'layer.showLayers', { layer: layer.id })
  }

  /** `opacity` 0..1, as the Layers panel shows it. */
  setOpacity(id: number, opacity: number): void {
    this.session.run('layer.layerStyle.blendingOptions', {
      layer: id,
      opacity: Math.round(Math.min(1, Math.max(0, opacity)) * 100),
    })
  }

  rename(id: number, name: string): void {
    this.session.run('layer.renameLayer', { layer: id, name })
  }

  addLayer(): void {
    this.session.run('layer.new.layer')
  }

  duplicateLayer(): void {
    this.session.run('layer.duplicate')
  }

  deleteLayer(): void {
    this.session.run('layer.delete')
  }

  /** Moves the active layer one step toward the front (up the list) or the back. */
  arrange(toward: 'front' | 'back'): void {
    this.session.run(toward === 'front' ? 'layer.arrange.bringForward' : 'layer.arrange.sendBackward')
  }

  /** One brush or eraser stroke through `points` (document px) on the active layer. */
  stroke(points: [number, number][], brush: BrushSettings, erase = false): void {
    if (!points.length) return
    this.session.run('paint.stroke', {
      points: points.length === 1 ? [points[0], points[0]] : points,
      size: brush.size,
      opacity: brush.opacity,
      hardness: brush.hardness,
      color: brush.color,
      erase,
    })
  }

  /** Moves the active layer's pixels by whole document px. */
  translate(dx: number, dy: number): void {
    const x = Math.round(dx)
    const y = Math.round(dy)
    if (x || y) this.session.run('layer.translate', { dx: x, dy: y })
  }

  /** Runs an image adjustment (`image.adjustments.*`) on the active layer. */
  adjust(command: string, params: Record<string, unknown> = {}): void {
    this.session.run(command, params)
  }

  undo(): boolean {
    return this.session.undo()
  }

  redo(): boolean {
    return this.session.redo()
  }

  /** The flattened picture and the `.pcraft` document, to store back on the layer. */
  export(): { png: Uint8Array; document: Uint8Array } {
    return { png: this.session.renderPng(0), document: this.session.save('pcraft') }
  }

  dispose(): void {
    this.session.dispose()
  }
}
