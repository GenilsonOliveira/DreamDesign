/**
 * Dream Design's editable images: an image layer whose pixels come from a PhotoCraft document. The
 * layer is a plain `<img>` showing the document flattened to PNG, so export, prototypes and agents
 * see a picture; `DOOP_ATTR.photo` on it holds the `/a/` URL of the document itself, a `.pcraft`
 * bundle (a ZIP) keeping every layer, mask and adjustment, which the image editor opens.
 */

/** The media type a `.pcraft` bundle is uploaded and served as. */
export const PHOTO_DOCUMENT_MIME = 'application/vnd.dream-design.pcraft'

/** The extension of a stored `.pcraft` bundle. */
export const PHOTO_DOCUMENT_EXT = 'pcraft'

/** Layered files the image engine opens: dropped or pasted, each becomes an editable image. */
const LAYERED_EXTENSIONS = ['psd', 'psb', 'pcraft', 'kra', 'ora', 'xcf', 'pdn', 'afphoto'] as const

/** Is this file name a layered document the image engine opens? */
export function isLayeredImageName(name: string): boolean {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase()
  return !!ext && (LAYERED_EXTENSIONS as readonly string[]).includes(ext)
}

/** `accept` for a file picker that takes layered documents. */
export const LAYERED_IMAGE_ACCEPT = LAYERED_EXTENSIONS.map((ext) => `.${ext}`).join(',')

/** Do these bytes start like a `.pcraft` bundle (a ZIP archive)? */
export function looksLikePhotoDocument(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04
}
