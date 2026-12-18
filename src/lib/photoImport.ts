// A layered file (PSD, .pcraft, Krita, GIMP...) dropped, pasted or imported onto the canvas becomes an
// editable image: the image engine opens it, the flattened render is uploaded as the picture the frame
// shows, and the document itself as a `.pcraft` asset the image editor reopens with every layer
// (shared/photoDocument.ts).
import { PHOTO_DOCUMENT_MIME } from '../../shared/photoDocument'
import { PhotoSession } from './photoEngine'

/** What a layered file became: its size and the two uploaded assets. */
export type LayeredImage = {
  width: number
  height: number
  /** `/a/` URL of the flattened PNG the frame shows */
  picture: string
  /** `/a/` URL of the `.pcraft` document the editor opens */
  document: string
  warnings: string[]
}

/** Opens `file` in the image engine and stores it through `upload`, which returns an asset's URL. */
export async function readLayeredImage(file: File, upload: (blob: Blob) => Promise<string>): Promise<LayeredImage> {
  const session = await PhotoSession.create()
  try {
    const opened = session.open(file.name, new Uint8Array(await file.arrayBuffer()))
    const png = session.renderPng(0)
    const bundle = session.save('pcraft')
    const [picture, document] = await Promise.all([
      upload(new Blob([png as BlobPart], { type: 'image/png' })),
      upload(new Blob([bundle as BlobPart], { type: PHOTO_DOCUMENT_MIME })),
    ])
    return { width: opened.width, height: opened.height, picture, document, warnings: opened.warnings }
  } finally {
    session.dispose()
  }
}
