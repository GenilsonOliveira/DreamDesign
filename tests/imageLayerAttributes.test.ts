// @vitest-environment happy-dom
// The image editor's way back to the canvas: an image layer is recognised as one, and Save points it at the
// new picture and document by rewriting its attributes (src/lib/layers.ts).
import { describe, expect, it } from 'vitest'
import { DOOP_ATTR } from '../shared/doopAttrs'
import { elementAttribute, isImageLayer, setElementAttributes } from '../src/lib/layers'

const html = `<!doctype html><html><head></head><body><div><img ${DOOP_ATTR.drawing}="image" ${DOOP_ATTR.photo}="/a/old.pcraft" src="/a/old.png" srcset="/a/old@2x.png 2x" alt="Photo"><img src="/a/plain.png"><p>Text</p></div></body></html>`

describe('image layer attributes', () => {
  it('tells a drawn image layer from other elements', () => {
    expect(isImageLayer(html, 'body > div > img:nth-of-type(1)')).toBe(true)
    expect(isImageLayer(html, 'body > div > img:nth-of-type(2)')).toBe(false)
    expect(isImageLayer(html, 'body > div > p')).toBe(false)
    expect(isImageLayer(html, 'body > section')).toBe(false)
  })

  it('reads and rewrites attributes, removing the ones set to null', () => {
    const selector = 'body > div > img:nth-of-type(1)'
    expect(elementAttribute(html, selector, DOOP_ATTR.photo)).toBe('/a/old.pcraft')
    const next = setElementAttributes(html, selector, {
      src: '/a/new.png',
      srcset: null,
      [DOOP_ATTR.photo]: '/a/new.pcraft',
    })
    expect(next).not.toBeNull()
    expect(elementAttribute(next!, selector, 'src')).toBe('/a/new.png')
    expect(elementAttribute(next!, selector, 'srcset')).toBeNull()
    expect(elementAttribute(next!, selector, DOOP_ATTR.photo)).toBe('/a/new.pcraft')
    expect(elementAttribute(next!, selector, 'alt')).toBe('Photo')
    expect(setElementAttributes(html, 'body > section', { src: 'x' })).toBeNull()
  })
})
