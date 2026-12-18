// The image editor: PhotoCraft's engine (src/lib/imageEditor.ts) opened on one image layer of a frame,
// over the whole canvas page. Brush, eraser and move work on the active layer; the Layers panel lists the
// document front first, as the canvas's own does; Adjustments run on the active layer. Save uploads the
// flattened picture and the `.pcraft` document and points the layer at both as one undo step on the canvas
// (`setLayerAttributes`). Nothing reaches the canvas before Save.
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { DOOP_ATTR } from '../../shared/doopAttrs'
import { PHOTO_DOCUMENT_MIME } from '../../shared/photoDocument'
import { api } from '../lib/api'
import { useT } from '../lib/i18n'
import { ImageEditorModel, type BrushSettings, type EditorLayer, type EditorState } from '../lib/imageEditor'
import { setLayerAttributes } from '../lib/layerEdits'
import { elementAttribute } from '../lib/layers'
import { isTypingTarget } from '../lib/keys'
import { useStore } from '../lib/store'
import { cn } from '../lib/utils'
import { Button } from './ui/button'
import { IconButton } from './ui/icon-button'
import {
  BrushIcon,
  CopyIcon,
  EraserIcon,
  EyeClosedIcon,
  EyeIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  MoveIcon,
  PlusIcon,
  RedoIcon,
  TrashIcon,
  UndoIcon,
} from './ui/icons'
import { Input } from './ui/input'
import { Pressable } from './ui/pressable'
import { ColorSwatch } from './ui/property-field'
import { Slider } from './ui/slider'
import { Toolbar, ToolbarControl } from './ui/toolbar'

type Tool = 'move' | 'brush' | 'eraser'

/** the preview's longest side: enough for a sharp view, small enough to render on every step */
const PREVIEW_SIDE = 2048
const MAX_BRUSH = 400

async function fetchBytes(url: string): Promise<Uint8Array> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${res.status}`)
  return new Uint8Array(await res.arrayBuffer())
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** The layer tree front first, flattened with each row's depth. */
function rowsOf(layers: EditorLayer[], depth = 0): { layer: EditorLayer; depth: number }[] {
  return layers.flatMap((layer) => [{ layer, depth }, ...rowsOf(layer.children ?? [], depth + 1)])
}

export function ImageEditor({
  frameId,
  selector,
  onClose,
}: {
  frameId: string
  selector: string
  onClose: () => void
}) {
  const t = useT()
  const model = useRef<ImageEditorModel | null>(null)
  /* the layer's markup when the editor opened: Save refuses if it changed meanwhile */
  const opened = useRef<{ src: string; photo: string | null } | null>(null)
  const [doc, setDoc] = useState<EditorState | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [status, setStatus] = useState<'opening' | 'ready' | 'saving'>('opening')
  const [error, setError] = useState<string | null>(null)
  const [dirty, setDirty] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [tool, setTool] = useState<Tool>('brush')
  const [brush, setBrush] = useState<BrushSettings>({ size: 24, color: '#111111', opacity: 1, hardness: 0.8 })

  const refresh = useCallback(() => {
    const m = model.current
    if (!m) return
    setDoc(m.state())
    const url = URL.createObjectURL(new Blob([m.render(PREVIEW_SIDE) as BlobPart], { type: 'image/png' }))
    setPreview((old) => {
      if (old) URL.revokeObjectURL(old)
      return url
    })
  }, [])

  /* open the layer's document, or its picture, once */
  useEffect(() => {
    let cancelled = false
    const frame = useStore.getState().canvas?.frames.find((f) => f.id === frameId)
    const src = frame ? elementAttribute(frame.html, selector, 'src') : null
    const photo = frame && src ? elementAttribute(frame.html, selector, DOOP_ATTR.photo) : null
    opened.current = src ? { src, photo } : null
    const opening = src
      ? ImageEditorModel.open({ src, photo }, fetchBytes)
      : Promise.reject(new Error(t('stage.imgLayerGone')))
    opening.then(
      (m) => {
        if (cancelled) return m.dispose()
        model.current = m
        refresh()
        setStatus('ready')
      },
      (e: unknown) => !cancelled && setError(t('stage.imgOpenFailed', { reason: reasonOf(e) })),
    )
    return () => {
      cancelled = true
      model.current?.dispose()
      model.current = null
    }
  }, [frameId, selector, refresh, t])

  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview])

  /** Runs one engine operation, then redraws; a failing command is reported, never thrown. */
  const act = useCallback(
    (op: (m: ImageEditorModel) => unknown, changes = true) => {
      const m = model.current
      if (!m || status !== 'ready') return
      try {
        op(m)
        setError(null)
        if (changes) setDirty(true)
      } catch (e) {
        setError(t('stage.imgCommandFailed', { reason: reasonOf(e) }))
      }
      refresh()
    },
    [refresh, status, t],
  )

  const save = useCallback(async () => {
    const m = model.current
    const canvasId = useStore.getState().canvas?.id
    if (!m || !canvasId) return
    setStatus('saving')
    setError(null)
    try {
      const { png, document } = m.export()
      const [picture, photo] = await Promise.all([
        api.uploadAsset(canvasId, new Blob([png as BlobPart], { type: 'image/png' })),
        api.uploadAsset(canvasId, new Blob([document as BlobPart], { type: PHOTO_DOCUMENT_MIME })),
      ])
      const frame = useStore.getState().canvas?.frames.find((f) => f.id === frameId)
      const before = opened.current
      if (
        !frame ||
        !before ||
        elementAttribute(frame.html, selector, 'src') !== before.src ||
        elementAttribute(frame.html, selector, DOOP_ATTR.photo) !== before.photo
      )
        throw new Error(t('stage.imgLayerGone'))
      const saved = setLayerAttributes(frame, selector, {
        src: picture.url,
        srcset: null,
        sizes: null,
        [DOOP_ATTR.photo]: photo.url,
      })
      if (!saved) throw new Error(t('stage.imgLayerGone'))
      onClose()
    } catch (e) {
      setError(t('stage.imgSaveFailed', { reason: reasonOf(e) }))
      setStatus('ready')
    }
  }, [frameId, onClose, selector, t])

  const cancel = useCallback(() => {
    if (dirty && !confirming) setConfirming(true)
    else onClose()
  }, [confirming, dirty, onClose])

  /* the editor's own keys: tools, undo and redo */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return
      const mod = e.metaKey || e.ctrlKey
      const key = e.key.toLowerCase()
      if (mod && key === 'z') {
        e.preventDefault()
        act((m) => (e.shiftKey ? m.redo() : m.undo()))
      } else if (mod && key === 'y') {
        e.preventDefault()
        act((m) => m.redo())
      } else if (!mod && !e.altKey) {
        const picked = ({ v: 'move', b: 'brush', e: 'eraser' } as const)[key as 'v' | 'b' | 'e']
        if (picked) setTool(picked)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [act])

  const busy = status !== 'ready'
  return (
    <DialogPrimitive.Root open onOpenChange={(open) => !open && cancel()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className="fixed inset-0 z-[60] flex flex-col bg-canvas text-ink outline-none"
          onEscapeKeyDown={(e) => {
            e.preventDefault()
            cancel()
          }}
        >
          <header className="flex h-12 flex-none items-center gap-2 border-b border-line-soft bg-surface px-3">
            <DialogPrimitive.Title className="text-body font-medium">{t('stage.imgEditor')}</DialogPrimitive.Title>
            {doc && (
              <span className="font-mono text-caption text-ink-faint">
                {doc.width} × {doc.height}
              </span>
            )}
            <div className="ml-2 flex items-center gap-0.5">
              <IconButton
                aria-label={t('stage.imgUndo')}
                disabled={busy || !doc?.canUndo}
                onClick={() => act((m) => m.undo())}
              >
                <UndoIcon size="rail" />
              </IconButton>
              <IconButton
                aria-label={t('stage.imgRedo')}
                disabled={busy || !doc?.canRedo}
                onClick={() => act((m) => m.redo())}
              >
                <RedoIcon size="rail" />
              </IconButton>
            </div>
            <div className="flex-1" />
            {error && <span className="max-w-[40ch] truncate text-caption text-accent-ink">{error}</span>}
            {confirming ? (
              <>
                <span className="text-body text-ink-soft">{t('stage.imgDiscard')}</span>
                <Button size="sm" variant="danger" onClick={onClose}>
                  {t('stage.imgCancel')}
                </Button>
                <Button size="sm" onClick={() => setConfirming(false)}>
                  {t('stage.imgEditor')}
                </Button>
              </>
            ) : (
              <>
                <Button size="sm" variant="ghost" onClick={cancel} disabled={status === 'saving'}>
                  {t('stage.imgCancel')}
                </Button>
                <Button size="sm" variant="primary" onClick={() => void save()} disabled={busy}>
                  {status === 'saving' ? t('stage.imgSaving') : t('stage.imgSave')}
                </Button>
              </>
            )}
          </header>
          <div className="flex min-h-0 flex-1">
            <Toolbar orientation="vertical" aria-label={t('stage.imgTools')} className="m-3 self-start">
              {(
                [
                  ['move', MoveIcon, t('stage.imgToolMove')],
                  ['brush', BrushIcon, t('stage.imgToolBrush')],
                  ['eraser', EraserIcon, t('stage.imgToolEraser')],
                ] as const
              ).map(([id, Glyph, label]) => (
                <ToolbarControl
                  key={id}
                  label={label}
                  side="right"
                  aria-pressed={tool === id}
                  className={cn(tool === id && 'bg-paper-deep text-ink')}
                  onClick={() => setTool(id)}
                >
                  <Glyph size="rail" />
                </ToolbarControl>
              ))}
            </Toolbar>
            <main className="relative flex min-w-0 flex-1 items-center justify-center overflow-hidden p-6">
              {preview && doc ? (
                <Surface preview={preview} doc={doc} tool={tool} brush={brush} disabled={busy} act={act} />
              ) : (
                <span className="text-body text-ink-faint">{error ?? t('stage.imgOpening')}</span>
              )}
            </main>
            <aside className="flex w-80 flex-none flex-col gap-4 overflow-y-auto border-l border-line-soft bg-surface p-3">
              <BrushPanel brush={brush} onChange={setBrush} />
              <LayersPanel doc={doc} disabled={busy} act={act} />
              <AdjustmentsPanel disabled={busy} act={act} />
            </aside>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

type Act = (op: (m: ImageEditorModel) => unknown, changes?: boolean) => void

/** The document's preview, with the brush stroke drawn live over it and the move drag shown as an offset. */
function Surface({
  preview,
  doc,
  tool,
  brush,
  disabled,
  act,
}: {
  preview: string
  doc: EditorState
  tool: Tool
  brush: BrushSettings
  disabled: boolean
  act: Act
}) {
  const ink = useRef<HTMLCanvasElement>(null)
  const drag = useRef<{ points: [number, number][]; start: [number, number] } | null>(null)
  const [offset, setOffset] = useState<[number, number] | null>(null)

  const toDoc = (e: ReactPointerEvent<HTMLElement>): [number, number] => {
    const box = e.currentTarget.getBoundingClientRect()
    return [((e.clientX - box.left) / box.width) * doc.width, ((e.clientY - box.top) / box.height) * doc.height]
  }

  const paint = (from: [number, number], to: [number, number]) => {
    const ctx = ink.current?.getContext('2d')
    if (!ctx) return
    ctx.globalCompositeOperation = 'source-over'
    ctx.strokeStyle = tool === 'eraser' ? 'rgba(127,127,127,0.6)' : brush.color
    ctx.globalAlpha = tool === 'eraser' ? 1 : brush.opacity
    ctx.lineWidth = brush.size
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.beginPath()
    ctx.moveTo(...from)
    ctx.lineTo(...to)
    ctx.stroke()
  }

  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled || e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const at = toDoc(e)
    drag.current = { points: [at], start: at }
    if (tool !== 'move') paint(at, at)
  }

  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d) return
    const at = toDoc(e)
    if (tool === 'move') {
      setOffset([at[0] - d.start[0], at[1] - d.start[1]])
      return
    }
    const last = d.points[d.points.length - 1] ?? at
    if (Math.hypot(at[0] - last[0], at[1] - last[1]) < 1) return
    paint(last, at)
    d.points.push(at)
  }

  const onUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current
    drag.current = null
    if (!d) return
    if (tool === 'move') {
      const at = toDoc(e)
      setOffset(null)
      act((m) => m.translate(at[0] - d.start[0], at[1] - d.start[1]))
    } else {
      act((m) => m.stroke(d.points, brush, tool === 'eraser'))
      const canvas = ink.current
      canvas?.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height)
    }
  }

  return (
    <div
      className={cn(
        'relative max-h-full max-w-full bg-surface shadow-float',
        tool === 'move' ? 'cursor-move' : 'cursor-crosshair',
      )}
      style={{ aspectRatio: `${doc.width} / ${doc.height}`, width: `min(100%, ${doc.width}px)` }}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
    >
      <img
        src={preview}
        alt=""
        draggable={false}
        className="pointer-events-none block size-full select-none"
        style={
          offset
            ? { translate: `${(offset[0] / doc.width) * 100}% ${(offset[1] / doc.height) * 100}%`, opacity: 0.7 }
            : undefined
        }
      />
      <canvas
        ref={ink}
        width={doc.width}
        height={doc.height}
        className="pointer-events-none absolute inset-0 size-full"
      />
    </div>
  )
}

function PanelTitle({ children }: { children: string }) {
  return <h2 className="text-label font-medium text-ink-soft">{children}</h2>
}

function SliderRow({
  label,
  value,
  min,
  max,
  text,
  onChange,
}: {
  label: string
  value: number
  min: number
  max: number
  text: string
  onChange: (value: number) => void
}) {
  return (
    <label className="flex items-center justify-between gap-2 text-body text-ink-soft">
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <Slider
        label={label}
        valueText={text}
        className="w-28"
        value={(value - min) / (max - min)}
        onValueChange={(share) => onChange(Math.round(min + share * (max - min)))}
      />
      <span className="w-10 text-right font-mono text-caption text-ink-faint">{text}</span>
    </label>
  )
}

function BrushPanel({ brush, onChange }: { brush: BrushSettings; onChange: (brush: BrushSettings) => void }) {
  const t = useT()
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <PanelTitle>{t('stage.imgToolBrush')}</PanelTitle>
        <ColorSwatch
          label={t('stage.imgBrushColor')}
          value={brush.color}
          onCommit={(color) => onChange({ ...brush, color })}
        />
      </div>
      <SliderRow
        label={t('stage.imgBrushSize')}
        value={brush.size}
        min={1}
        max={MAX_BRUSH}
        text={`${brush.size}px`}
        onChange={(size) => onChange({ ...brush, size })}
      />
      <SliderRow
        label={t('stage.imgBrushOpacity')}
        value={Math.round(brush.opacity * 100)}
        min={1}
        max={100}
        text={`${Math.round(brush.opacity * 100)}%`}
        onChange={(opacity) => onChange({ ...brush, opacity: opacity / 100 })}
      />
    </section>
  )
}

function LayerRow({ layer, depth, disabled, act }: { layer: EditorLayer; depth: number; disabled: boolean; act: Act }) {
  const t = useT()
  const [naming, setNaming] = useState(false)
  return (
    <li
      className={cn(
        'flex items-center gap-1 rounded-row py-0.5 pr-1',
        layer.selected ? 'bg-paper-deep text-ink' : 'text-ink-soft',
      )}
      style={{ paddingLeft: 4 + depth * 12 }}
    >
      <IconButton
        size="sm"
        aria-label={layer.visible ? t('stage.imgLayerHide') : t('stage.imgLayerShow')}
        disabled={disabled}
        onClick={() => act((m) => m.toggleVisible(layer))}
      >
        {layer.visible ? <EyeIcon size="rail" /> : <EyeClosedIcon size="rail" />}
      </IconButton>
      {naming ? (
        <Input
          autoFocus
          inputSize="sm"
          aria-label={t('stage.imgLayerName')}
          defaultValue={layer.name}
          className="h-6 min-w-0 flex-1"
          onBlur={(e) => {
            setNaming(false)
            const name = e.currentTarget.value.trim()
            if (name && name !== layer.name) act((m) => m.rename(layer.id, name))
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
            if (e.key === 'Escape') {
              e.stopPropagation()
              setNaming(false)
            }
          }}
        />
      ) : (
        <Pressable
          className="min-w-0 flex-1 truncate text-left text-body"
          disabled={disabled}
          onClick={() => act((m) => m.selectLayer(layer.id), false)}
          onDoubleClick={() => setNaming(true)}
        >
          {layer.name}
        </Pressable>
      )}
      <span className="font-mono text-caption text-ink-faint">{Math.round(layer.opacity * 100)}%</span>
    </li>
  )
}

function LayersPanel({ doc, disabled, act }: { doc: EditorState | null; disabled: boolean; act: Act }) {
  const t = useT()
  const active = doc ? rowsOf(doc.layers).find((r) => r.layer.selected)?.layer : undefined
  return (
    <section className="flex flex-col gap-2">
      <PanelTitle>{t('stage.imgLayers')}</PanelTitle>
      <ul className="flex flex-col gap-px">
        {doc &&
          rowsOf(doc.layers).map(({ layer, depth }) => (
            <LayerRow key={layer.id} layer={layer} depth={depth} disabled={disabled} act={act} />
          ))}
      </ul>
      {active && (
        <SliderRow
          label={t('stage.imgLayerOpacity')}
          value={Math.round(active.opacity * 100)}
          min={0}
          max={100}
          text={`${Math.round(active.opacity * 100)}%`}
          onChange={(value) => act((m) => m.setOpacity(active.id, value / 100))}
        />
      )}
      <div className="flex items-center gap-0.5">
        {(
          [
            [t('stage.imgLayerAdd'), PlusIcon, (m: ImageEditorModel) => m.addLayer()],
            [t('stage.imgLayerDuplicate'), CopyIcon, (m: ImageEditorModel) => m.duplicateLayer()],
            [t('stage.imgLayerForward'), ArrowUpIcon, (m: ImageEditorModel) => m.arrange('front')],
            [t('stage.imgLayerBackward'), ArrowDownIcon, (m: ImageEditorModel) => m.arrange('back')],
            [t('stage.imgLayerDelete'), TrashIcon, (m: ImageEditorModel) => m.deleteLayer()],
          ] as const
        ).map(([label, Glyph, op]) => (
          <IconButton
            key={label}
            size="sm"
            aria-label={label}
            title={label}
            disabled={disabled}
            onClick={() => act(op)}
          >
            <Glyph size="rail" />
          </IconButton>
        ))}
      </div>
    </section>
  )
}

function AdjustmentsPanel({ disabled, act }: { disabled: boolean; act: Act }) {
  const t = useT()
  const [tone, setTone] = useState({ brightness: 0, contrast: 0 })
  const [color, setColor] = useState({ hue: 0, saturation: 0 })
  return (
    <section className="flex flex-col gap-2">
      <PanelTitle>{t('stage.imgAdjustments')}</PanelTitle>
      <SliderRow
        label={t('stage.imgBrightness')}
        value={tone.brightness}
        min={-150}
        max={150}
        text={`${tone.brightness}`}
        onChange={(brightness) => setTone({ ...tone, brightness })}
      />
      <SliderRow
        label={t('stage.imgContrast')}
        value={tone.contrast}
        min={-50}
        max={100}
        text={`${tone.contrast}`}
        onChange={(contrast) => setTone({ ...tone, contrast })}
      />
      <Button
        size="sm"
        disabled={disabled || (!tone.brightness && !tone.contrast)}
        onClick={() => {
          act((m) => m.adjust('image.adjustments.brightnessContrast', tone))
          setTone({ brightness: 0, contrast: 0 })
        }}
      >
        {t('stage.imgApply')}
      </Button>
      <SliderRow
        label={t('stage.imgHue')}
        value={color.hue}
        min={-180}
        max={180}
        text={`${color.hue}°`}
        onChange={(hue) => setColor({ ...color, hue })}
      />
      <SliderRow
        label={t('stage.imgSaturation')}
        value={color.saturation}
        min={-100}
        max={100}
        text={`${color.saturation}`}
        onChange={(saturation) => setColor({ ...color, saturation })}
      />
      <Button
        size="sm"
        disabled={disabled || (!color.hue && !color.saturation)}
        onClick={() => {
          act((m) => m.adjust('image.adjustments.hueSaturation', color))
          setColor({ hue: 0, saturation: 0 })
        }}
      >
        {t('stage.imgApply')}
      </Button>
      <div className="flex gap-1">
        <Button size="sm" disabled={disabled} onClick={() => act((m) => m.adjust('image.adjustments.invert'))}>
          {t('stage.imgInvert')}
        </Button>
        <Button size="sm" disabled={disabled} onClick={() => act((m) => m.adjust('image.adjustments.desaturate'))}>
          {t('stage.imgDesaturate')}
        </Button>
      </div>
    </section>
  )
}
