import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { sceneSchema, sceneToSvg, templateFromSearch } from '../scripts/experiment-b.mjs'

const drawing = () => ({
  title: 'A controlled drawing', explanation: 'Text is data.', background: '#ffffff',
  elements: [{ tag: 'text', attrs: { x: 40, y: 100, 'font-size': 30, fill: 'black' }, text: '<script> & "text"' }],
})

test('untrusted scene text remains literal text in a real rendered PNG', async () => {
  const svg = sceneToSvg(drawing())
  assert.ok(svg.includes('&lt;script&gt; &amp; &quot;text&quot;'))
  assert.ok(!svg.includes('<script>'))
  const png = await sharp(Buffer.from(svg)).png().toBuffer()
  const meta = await sharp(png).metadata()
  assert.equal(meta.format, 'png')
  assert.equal(meta.width, 900)
  assert.equal(meta.height, 700)
  const { channels } = await sharp(png).stats()
  assert.ok(channels[0].min < 100, 'text must actually render')
})

test('scene validation rejects executable markup, remote references, CSS and excessive resources', () => {
  for (const attack of [
    { tag: 'script', attrs: {}, text: 'alert(1)' },
    { tag: 'image', attrs: { href: 'http://127.0.0.1/private' } },
    { tag: 'rect', attrs: { x: 0, y: 0, width: 100, height: 100, fill: 'url(https://example.com)' } },
    { tag: 'rect', attrs: { x: 0, y: 0, width: 100, height: 100, onclick: 'alert(1)' } },
    { tag: 'path', attrs: { d: 'M0 0 "><script>' } },
    { tag: 'circle', attrs: { cx: 100, cy: 100, r: 9999999 } },
  ]) {
    const scene = drawing(); scene.elements.push(attack)
    assert.equal(sceneSchema.safeParse(scene).success, false)
  }
  const huge = drawing(); huge.elements = Array.from({ length: 181 }, () => huge.elements[0])
  assert.equal(sceneSchema.safeParse(huge).success, false)
})

test('geometry is required and a template cannot be downloaded without actual search provenance', async () => {
  const invalid = drawing(); invalid.elements.push({ tag: 'rect', attrs: { x: 1, y: 1 } })
  assert.equal(sceneSchema.safeParse(invalid).success, false)
  await assert.rejects(templateFromSearch({ calls: [] }, /template/, 'db'), /actual search results/)
  const svg = sceneToSvg(drawing(), true)
  assert.ok(!svg.includes('<rect width="900"'), 'an image overlay must preserve its source background')
})

test('harmless text nesting and decimal numeric strings normalize without weakening the attribute allowlist', () => {
  const scene = drawing()
  scene.elements = [{ tag: 'text', attrs: { x: '40', y: '100.5', 'font-size': '30', fill: 'black', text: '<literal>' } }]
  const parsed = sceneSchema.parse(scene)
  assert.equal(parsed.elements[0].text, '<literal>')
  assert.equal(parsed.elements[0].attrs.y, 100.5)
  assert.ok(sceneToSvg(scene).includes('&lt;literal&gt;'))
  scene.elements[0].attrs.onclick = 'alert(1)'
  assert.equal(sceneSchema.safeParse(scene).success, false)
  delete scene.elements[0].attrs.onclick
  scene.elements[0].attrs.x = '1e9999'
  assert.equal(sceneSchema.safeParse(scene).success, false)
})
