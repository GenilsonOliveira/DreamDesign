// An image layer as the agents' photo tools find and rewrite it (shared/photoLayer.ts): named by id or
// selector, and pointed at a new picture and document by rewriting its start tag alone.
import { describe, expect, it } from 'vitest'
import { DOOP_ATTR } from '../shared/doopAttrs'
import { findPhotoLayer, setPhotoLayer } from '../shared/photoLayer'

const html = `<!doctype html><html><head><style>img{width:10px}</style></head><body>
<p class="a">Text</p>
<img ${DOOP_ATTR.id}="hero-1" class="pic" srcset="/a/old@2x.png 2x" src="/a/old.png" ${DOOP_ATTR.photo}="/a/old.pcraft" alt="Hero">
<img src=/a/plain.png alt=Plain>
</body></html>`

describe('photo layer', () => {
  it('finds an image layer by id or selector, and says why another element is not one', () => {
    expect(findPhotoLayer(html, { elementId: 'hero-1' })).toEqual({ src: '/a/old.png', photo: '/a/old.pcraft' })
    expect(findPhotoLayer(html, { selector: 'img[alt=Plain]' })).toEqual({ src: '/a/plain.png', photo: null })
    expect(findPhotoLayer(html, { selector: 'p.a' })).toMatch(/<p>, not an <img>/)
    expect(findPhotoLayer(html, { selector: 'section' })).toMatch(/no element matches/)
    expect(findPhotoLayer(html, { selector: 'img[' })).toMatch(/no element matches/)
  })

  it('rewrites only the start tag, dropping srcset and keeping the other attributes', () => {
    const next = setPhotoLayer(html, { elementId: 'hero-1' }, { src: '/a/new.png', photo: '/a/new.pcraft' })
    expect(findPhotoLayer(next, { elementId: 'hero-1' })).toEqual({ src: '/a/new.png', photo: '/a/new.pcraft' })
    expect(next).not.toContain('srcset')
    expect(next).toContain('class="pic"')
    expect(next).toContain('alt="Hero"')
    const [before, after] = html.split(/<img data-doop-id[^>]*>/)
    expect(next.startsWith(before!)).toBe(true)
    expect(next.endsWith(after!)).toBe(true)

    const plain = setPhotoLayer(html, { selector: 'img[alt=Plain]' }, { src: '/a/b.png', photo: '/a/b.pcraft' })
    expect(findPhotoLayer(plain, { selector: 'img[alt=Plain]' })).toEqual({ src: '/a/b.png', photo: '/a/b.pcraft' })
    expect(() => setPhotoLayer(html, { selector: 'p' }, { src: 'x', photo: 'y' })).toThrow(/not an <img>/)
  })
})
