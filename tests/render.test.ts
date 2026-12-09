import { test } from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { readFile } from 'node:fs/promises'
import { render, validateBoxes } from '../lib/server/render'

test('captions have a visible black outline against a colored background', async () => {
  const base = await sharp({ create: { width: 400, height: 200, channels: 3, background: '#557799' } }).png().toBuffer()
  const image = await render(base, [[10,10,390,110]], ['When coffee disappears'])
  const { data, info } = await sharp(image).raw().toBuffer({ resolveWithObject: true })
  let black = 0, white = 0
  for (let i = 0; i < data.length; i += info.channels) {
    if (data[i] < 20 && data[i+1] < 20 && data[i+2] < 20) black++
    if (data[i] > 240 && data[i+1] > 240 && data[i+2] > 240) white++
  }
  assert.ok(black > 100, 'The alpha outline must extend beyond the white text')
  assert.ok(white > 100)
})

test('text rendering changes only the specified regions on the clean inpainting image', async () => {
  const data = JSON.parse(await readFile('data/templates.json','utf8'))
  const item = data.templates.find((item: { id: string }) => item.id === '0')
  const root = process.env.MEME_DATA_DIR || '/mnt/ws-jfs/mnt/posttrain/i-niuyazhe/model/Eimages'
  const source = item.assets.inpainting.startsWith('https://') ? `Eimages_inpainting/${item.filename}` : item.assets.inpainting
  const base = await readFile(`${root}/${source}`)
  const result = await render(base, item.boxes, item.boxes.map(() => 'When Monday arrives & coffee disappears'))
  const before = await sharp(base).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const after = await sharp(result).removeAlpha().raw().toBuffer()
  let changed = 0
  for (let y = 0; y < item.height; y++) for (let x = 0; x < item.width; x++) {
    const offset = (y * item.width + x) * 3
    const differs = before.data.subarray(offset,offset+3).compare(after.subarray(offset,offset+3)) !== 0
    if (differs) {
      changed++
      assert.ok(item.boxes.some(([x1,y1,x2,y2]: number[]) => x >= x1 && x < x2 && y >= y1 && y < y2), `Pixel outside text region changed at ${x},${y}`)
    }
  }
  assert.ok(changed > 100)
})
test('invalid or out-of-bounds regions cannot enter composition', () => {
  assert.throws(() => validateBoxes([[0,0,110,10]],100,100))
  assert.throws(() => validateBoxes([[20,20,10,30]],100,100))
  assert.throws(() => validateBoxes([[0,0,NaN,20]],100,100))
})
