import { parse, type DefaultTreeAdapterTypes as Tree } from 'parse5'
import { DOOP_ATTR } from './doopAttrs.ts'
import { elementIdSelector } from './elementId.ts'
import { elementIs } from './parse5Select.ts'

/**
 * An image layer of a frame as the PhotoCraft tools see it (server/mcp/tools/photo.ts): an `<img>` named
 * by its `data-doop-id` or a CSS selector, its picture (`src`) and its editable document (`DOOP_ATTR.photo`,
 * shared/photoDocument.ts). Pointing it at a new picture and document rewrites its start tag only, by
 * source offset, so nothing else in the frame is re-serialized.
 */

/** How a tool names the layer. */
export type PhotoLayerRef = { elementId: string } | { selector: string }

export interface PhotoLayer {
  src: string
  /** the `.pcraft` document's URL, when the layer has one */
  photo: string | null
}

type Element = Tree.Element

function* elements(node: Tree.ParentNode): Generator<Element> {
  for (const child of node.childNodes) {
    if (!('tagName' in child)) continue
    yield child
    if (child.tagName === 'template' && 'content' in child) yield* elements(child.content as Tree.ParentNode)
    yield* elements(child)
  }
}

function attr(el: Element, name: string): string | null {
  return el.attrs.find((a) => a.name === name)?.value ?? null
}

/** The first element the reference names, or why there is none. */
function locate(html: string, ref: PhotoLayerRef): Element | string {
  const selector = 'elementId' in ref ? elementIdSelector(ref.elementId) : ref.selector
  const doc = parse(html, { sourceCodeLocationInfo: true })
  let found: Element | undefined
  /* a selector css-select cannot read matches nothing (elementIs) */
  for (const el of elements(doc)) {
    if (elementIs(el, selector)) {
      found = el
      break
    }
  }
  if (!found) return `no element matches ${selector} in this frame`
  if (found.tagName !== 'img') return `${selector} is a <${found.tagName}>, not an <img> image layer`
  if (!attr(found, 'src')) return `${selector} has no src`
  return found
}

/** The image layer a reference names, or a sentence saying why it is not one. */
export function findPhotoLayer(html: string, ref: PhotoLayerRef): PhotoLayer | string {
  const el = locate(html, ref)
  if (typeof el === 'string') return el
  return { src: attr(el, 'src')!, photo: attr(el, DOOP_ATTR.photo) }
}

const escapeAttr = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;')

/** The frame's HTML with the layer showing `src` and carrying `photo` as its document (its `srcset` and
 *  `sizes` dropped, which would show the old picture). Throws, saying why, when the layer is not there. */
export function setPhotoLayer(html: string, ref: PhotoLayerRef, next: { src: string; photo: string }): string {
  const el = locate(html, ref)
  if (typeof el === 'string') throw new Error(el)
  const tag = el.sourceCodeLocation?.startTag
  if (!tag) throw new Error('the image layer has no markup of its own to rewrite')
  const replaced = ['src', 'srcset', 'sizes', DOOP_ATTR.photo]
  const cuts = replaced
    .map((name) => el.sourceCodeLocation?.attrs?.[name])
    .filter((at): at is NonNullable<typeof at> => !!at)
    .sort((a, b) => b.startOffset - a.startOffset)
  let open = html.slice(tag.startOffset, tag.endOffset)
  for (const cut of cuts) {
    const from = cut.startOffset - tag.startOffset
    open = open.slice(0, from).replace(/\s+$/, '') + open.slice(cut.endOffset - tag.startOffset)
  }
  const at = 1 + el.tagName.length
  open = `${open.slice(0, at)} src="${escapeAttr(next.src)}" ${DOOP_ATTR.photo}="${escapeAttr(next.photo)}"${open.slice(at)}`
  return html.slice(0, tag.startOffset) + open + html.slice(tag.endOffset)
}
