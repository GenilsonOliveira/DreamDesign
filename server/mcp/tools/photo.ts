import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { env } from '../../env.ts'
import * as assets from '../../assets.ts'
import { runCanvasWrite } from '../../canvasWrites.ts'
import { uploadCap } from '../../entitlements.ts'
import { photoCommands, runPhotoEdit, type PhotoOperation } from '../../photoEngine.ts'
import { store } from '../../store.ts'
import { MAX_LAYER_SELECTOR_CHARS } from '../../../shared/elementId.ts'
import { keyed } from '../../../shared/schemaFields.ts'
import { PHOTO_DOCUMENT_EXT, PHOTO_DOCUMENT_MIME } from '../../../shared/photoDocument.ts'
import { findPhotoLayer, setPhotoLayer, type PhotoLayer, type PhotoLayerRef } from '../../../shared/photoLayer.ts'
import type { Frame } from '../../../shared/types.ts'
import { err, text } from '../responses.ts'
import { agentName, type ToolContext } from '../context.ts'

/**
 * PhotoCraft's engine for agents (server/photoEngine.ts): photo_commands searches its command registry,
 * photo_inspect opens an image layer and lists its document's layers, photo_edit runs commands on it and
 * points the layer at the result. An image layer is an `<img>` in a frame (shared/photoLayer.ts); its
 * document is the `.pcraft` its `data-doop-photo` names, or its picture when it has none yet, which then
 * becomes one. The browser's image editor (src/components/ImageEditor.tsx) saves the same way.
 */

const MAX_OPERATIONS = 50
const MAX_COMMAND_RESULTS = 60

const layerRef = {
  frame_id: z.string().describe('The frame holding the image layer'),
  element_id: z
    .string()
    .optional()
    .describe('The <img> layer’s data-doop-id, as get_frame shows it. Pass this or selector.'),
  selector: z
    .string()
    .max(MAX_LAYER_SELECTOR_CHARS)
    .optional()
    .describe('A CSS selector for the <img> layer when it has no data-doop-id; the first match is used'),
}

function refOf(input: { element_id?: string | undefined; selector?: string | undefined }): PhotoLayerRef | string {
  if (!input.element_id === !input.selector) return 'pass exactly one of element_id or selector'
  return input.element_id ? { elementId: input.element_id } : { selector: input.selector! }
}

/** The bytes and engine file name of a layer's document: its `.pcraft`, else its picture. */
async function documentOf(layer: PhotoLayer): Promise<{ name: string; bytes: Uint8Array }> {
  const url = layer.photo ?? layer.src
  if (url.startsWith('data:')) throw new Error('the image is an inline data: URI; upload it with upload_asset first')
  const own = /\/a\/([\w-]+)\.(\w+)(?:[?#].*)?$/.exec(url)
  if (own) {
    const asset = await assets.getAsset(own[1]!)
    if (asset) return { name: `document.${asset.meta.ext}`, bytes: new Uint8Array(asset.buf) }
  }
  const absolute = new URL(url, env.BETTER_AUTH_URL).href
  const ext = /\.(\w+)(?:[?#].*)?$/.exec(new URL(absolute).pathname)?.[1] ?? 'png'
  return { name: `document.${ext}`, bytes: new Uint8Array(await assets.fetchRemote(absolute)) }
}

type RawLayer = {
  id: number
  name: string
  kind: string
  visible: boolean
  opacity: number
  blend?: string
  bounds?: number[] | null
  selected?: boolean
  children?: RawLayer[]
}

function layerSummary(layer: RawLayer): Record<string, unknown> {
  return {
    id: layer.id,
    name: layer.name,
    kind: layer.kind,
    visible: layer.visible,
    opacity: layer.opacity,
    ...(layer.blend ? { blend: layer.blend } : {}),
    ...(layer.bounds ? { bounds: layer.bounds } : {}),
    ...(layer.selected ? { selected: true } : {}),
    ...(layer.children ? { children: layer.children.map(layerSummary) } : {}),
  }
}

/** The document as an agent reads it: size, the layer tree front first, the active layer and the history. */
function documentSummary(state: Record<string, unknown>) {
  return {
    width: state.width,
    height: state.height,
    mode: state.mode,
    layers: ((state.layers as RawLayer[] | undefined) ?? []).map(layerSummary),
    active_layer: state.activeLayer ?? null,
    has_selection: state.hasSelection ?? false,
    history: state.history ?? [],
  }
}

export function registerPhotoTools(server: McpServer, ctx: ToolContext): void {
  const { ownerId, actorFrom, frameFor, noFrame, withFeedback } = ctx

  /** The frame's image layer, read with its frame loaded. */
  const readLayer = async (frame: Frame, ref: PhotoLayerRef) =>
    store.withFrames(frame.canvasId, [frame.id], async () => {
      const live = store.getFrame(frame.id)
      return live ? findPhotoLayer(live.html, ref) : 'the frame is gone'
    })

  server.registerTool(
    'photo_commands',
    {
      title: 'Find image-editing commands',
      description: `Search the commands of Dream Design's image engine (PhotoCraft, modelled on Photoshop: about 1,100 commands for layers, adjustments, filters, selections, painting, transforms and type) to use with photo_edit. Matches the query against each command's id, label and menu; returns at most ${MAX_COMMAND_RESULTS}, each with its parameters as the engine documents them. Ids read like menus: layer.new.layer, image.adjustments.hueSaturation, filter.blur.gaussianBlur, select.rect, paint.stroke, edit.transform.flipHorizontal.`,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      inputSchema: {
        query: z.string().min(1).describe('Words to match, e.g. "blur", "hue saturation", "new layer", "select"'),
        agent_name: agentName,
      },
    },
    async ({ query }) => {
      try {
        const words = query.toLowerCase().split(/\s+/).filter(Boolean)
        const found = (await photoCommands()).filter((c) => {
          const hay = `${c.id} ${c.label ?? ''} ${c.menu ?? ''}`.toLowerCase()
          return words.every((word) => hay.includes(word))
        })
        return text({
          ok: true,
          total: found.length,
          commands: found.slice(0, MAX_COMMAND_RESULTS).map((c) => ({
            id: c.id,
            ...(c.label ? { label: c.label } : {}),
            ...(c.params ? { params: c.params } : {}),
          })),
          ...(found.length > MAX_COMMAND_RESULTS ? { note: 'more matches: narrow the query' } : {}),
        })
      } catch (e) {
        return err(e instanceof Error ? e.message : 'the image engine failed')
      }
    },
  )

  server.registerTool(
    'photo_inspect',
    {
      title: 'Inspect an image layer’s document',
      description:
        'Open an image layer (an <img> in a frame) in the image engine and read its document: size, color mode, the layers front first (id, name, kind, visibility, opacity, blend, bounds; groups with their children) and the active layer. A layer imported from a PSD or another layered file keeps its layers; a plain picture opens as one layer. Use the layer ids with photo_edit (layer.select { "layer": id }).',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      inputSchema: { ...layerRef, agent_name: agentName },
    },
    async (input) => {
      const ref = refOf(input)
      if (typeof ref === 'string') return err(ref)
      const f = await frameFor(input.frame_id, 'view')
      if (!f) return noFrame(input.frame_id)
      try {
        const layer = await readLayer(f, ref)
        if (typeof layer === 'string') return err(layer)
        const { name, bytes } = await documentOf(layer)
        const opened = await runPhotoEdit(name, bytes, [], false)
        if (!opened.ok) return err(opened.error)
        return text({
          ok: true,
          src: layer.src,
          document_url: layer.photo,
          document: documentSummary(opened.state),
        })
      } catch (e) {
        return err(e instanceof Error ? e.message : 'the image engine failed')
      }
    },
  )

  server.registerTool(
    'photo_edit',
    {
      title: 'Edit an image layer with the image engine',
      description: `Run image-engine commands, in order, on an image layer (an <img> in a frame), as one edit: paint, adjust, filter, add or rearrange layers, transform. Each operation is { command, params } with a command id from photo_commands and its parameters as documented there; commands act on the active layer (choose it with layer.select { "layer": id } from photo_inspect) and on the selection when there is one. If any operation fails nothing is saved, and the error names it. On success the flattened picture and the layered document (.pcraft) are stored and the layer's src and data-doop-photo point at them, so the canvas shows the result and later edits keep every layer. At most ${MAX_OPERATIONS} operations a call. Examples: { "command": "image.adjustments.hueSaturation", "params": { "hue": 30 } }; { "command": "layer.new.layer", "params": { "name": "Glow" } }; { "command": "paint.stroke", "params": { "points": [[10,10],[200,120]], "size": 12, "color": "#ff3366" } }.`,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
      inputSchema: {
        ...layerRef,
        operations: z
          .array(
            z.object({
              command: z.string().min(1).describe('A command id from photo_commands'),
              params: keyed(z.unknown()).optional().describe('The command’s parameters'),
            }),
          )
          .min(1)
          .max(MAX_OPERATIONS)
          .describe('Run in order; the first failure stops the edit and nothing is saved'),
        agent_name: agentName,
      },
    },
    async (input) => {
      const ref = refOf(input)
      if (typeof ref === 'string') return err(ref)
      const f = await frameFor(input.frame_id, 'edit')
      if (!f) return noFrame(input.frame_id)
      try {
        const layer = await readLayer(f, ref)
        if (typeof layer === 'string') return err(layer)
        const { name, bytes } = await documentOf(layer)
        const edited = await runPhotoEdit(name, bytes, input.operations as PhotoOperation[], true)
        if (!edited.ok) {
          const at = edited.failedAt
          return err(
            at === undefined
              ? edited.error
              : `operation ${at} (${input.operations[at]?.command}) failed: ${edited.error}. Nothing was saved.`,
          )
        }
        const cap = uploadCap({ canvasId: f.canvasId, userId: ownerId })
        const png = Buffer.from(edited.png!)
        const doc = Buffer.from(edited.document!)
        for (const file of [png, doc]) if (file.length > cap.bytes) return err(cap.message(file.length))
        const meta = { canvasId: f.canvasId, ownerId, uploadedBy: input.agent_name }
        const [picture, document] = await Promise.all([
          assets.storeAsset(png, { mime: 'image/png', ext: 'png' }, meta),
          assets.storeAsset(doc, { mime: PHOTO_DOCUMENT_MIME, ext: PHOTO_DOCUMENT_EXT }, meta),
        ])
        const next = {
          src: `${env.BETTER_AUTH_URL}/a/${picture.id}.${picture.ext}`,
          photo: `${env.BETTER_AUTH_URL}/a/${document.id}.${document.ext}`,
        }
        /* written against the frame as it is now, and only while the layer still shows what was edited */
        const html = await store.withFrames(f.canvasId, [f.id], async () => {
          const live = store.getFrame(f.id)
          if (!live) return null
          const now = findPhotoLayer(live.html, ref)
          if (typeof now === 'string' || now.src !== layer.src || now.photo !== layer.photo) return null
          return setPhotoLayer(live.html, ref, next)
        })
        if (!html) return err('the image layer changed while it was being edited; nothing was written, try again')
        const written = await runCanvasWrite(f.canvasId, {
          type: 'write-frame',
          frameId: f.id,
          patch: { html },
          actor: actorFrom(input.agent_name),
          inline: 'mcp',
        })
        if (!written) return noFrame(input.frame_id)
        if ('inline' in written) return err(written.inline)
        return await withFeedback(
          text({
            ok: true,
            src: next.src,
            document_url: next.photo,
            results: edited.results,
            document: documentSummary(edited.state),
            note: 'The layer now shows the edited picture; check it with get_frame_screenshot.',
          }),
          f.canvasId,
          actorFrom(input.agent_name),
        )
      } catch (e) {
        return err(e instanceof Error ? e.message : 'the image engine failed')
      }
    },
  )
}
