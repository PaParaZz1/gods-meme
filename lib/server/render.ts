import 'server-only'
import sharp, { type OverlayOptions } from 'sharp'
import path from 'node:path'
import type { Box } from './types'
import { AppError } from './types'

export function validateBoxes(boxes: Box[], width: number, height: number) {
  if (!boxes.length || boxes.some(([x1, y1, x2, y2]) => ![x1,y1,x2,y2].every(Number.isFinite) || x1 < 0 || y1 < 0 || x2 > width || y2 > height || x2 <= x1 || y2 <= y1)) {
    throw new AppError('The template has invalid text regions.', 422)
  }
}
const escape = (value: string) => value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[char]!)
export async function render(base: Buffer, boxes: Box[], texts: string[]) {
  const image = sharp(base, { limitInputPixels: 20000000 })
  const { width, height } = await image.metadata()
  if (!width || !height || texts.length !== boxes.length) throw new AppError('Invalid image or caption count.', 422)
  validateBoxes(boxes, width, height)
  const overlays: OverlayOptions[] = []
  for (let i = 0; i < boxes.length; i++) {
    const [x1, y1, x2, y2] = boxes[i]
    const pad = 3, boxWidth = Math.floor(x2 - x1 - pad * 2), boxHeight = Math.floor(y2 - y1 - pad * 2)
    if (boxWidth < 4 || boxHeight < 4) throw new AppError('A text region is too small.', 422)
    let rendered: Buffer | undefined
    // Pango measures and wraps the actual font; only accept a layout that fits both dimensions.
    for (let size = Math.min(72, Math.floor(boxHeight * 0.72)); size >= 4; size--) {
      const textImage = sharp({ text: {
        text: `<span foreground="white">${escape(texts[i])}</span>`,
        font: `DejaVu Sans Bold ${size}`, fontfile: path.join(process.cwd(), 'assets/fonts/DejaVuSans-Bold.ttf'),
        width: Math.max(1, boxWidth - 4), align: 'center', rgba: true, wrap: 'word-char',
      } })
      const result = await textImage.png().toBuffer({ resolveWithObject: true })
      if (result.info.height <= boxHeight - 4 && result.info.width <= boxWidth - 4) { rendered = result.data; break }
    }
    if (!rendered) throw new AppError('The caption is too long for this template. Please try again.', 422)
    const info = await sharp(rendered).metadata()
    // Expand the alpha mask into a black outline, then place the white caption above it.
    const alpha = await sharp(rendered).extend({ top: 2, bottom: 2, left: 2, right: 2, background: '#00000000' })
      .extractChannel(3).raw().toBuffer({ resolveWithObject: true })
    // Materialize alpha first. Sharp's morphology treats dark pixels as foreground;
    // eroding that foreground expands the white (opaque) part of the alpha mask.
    const outline = await sharp(alpha.data, { raw: { width: alpha.info.width, height: alpha.info.height, channels: 1 } })
      .erode(2).toColourspace('b-w').raw().toBuffer({ resolveWithObject: true })
    const black = await sharp({ create: { width: outline.info.width, height: outline.info.height, channels: 3, background: '#000000' } })
      .joinChannel(outline.data, { raw: { width: outline.info.width, height: outline.info.height, channels: 1 } }).png().toBuffer()
    const left = Math.floor(x1 + (x2 - x1 - info.width!) / 2), top = Math.floor(y1 + (y2 - y1 - info.height!) / 2)
    overlays.push({ input: black, left: left - 2, top: top - 2 }, { input: rendered, left, top })
  }
  return image.composite(overlays).png().toBuffer()
}
export async function imageForModel(data: Buffer) {
  return sharp(data, { limitInputPixels: 20000000 }).flatten({ background: '#fff' }).resize({ width: 1500, height: 1500, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer()
}
