import { z } from 'zod'

const escape = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c])
const color = z.string().regex(/^(#[\da-f]{3,8}|none|transparent|white|black)$/i)
const number = z.number().finite().min(-1800).max(3600)
const attributes = z.object({
  x: number.optional(), y: number.optional(), width: number.nonnegative().optional(), height: number.nonnegative().optional(),
  cx: number.optional(), cy: number.optional(), r: number.nonnegative().optional(), rx: number.nonnegative().optional(), ry: number.nonnegative().optional(),
  x1: number.optional(), y1: number.optional(), x2: number.optional(), y2: number.optional(),
  d: z.string().max(12000).regex(/^[MmLlHhVvCcSsQqTtAaZz\d\s.,+eE-]+$/).optional(),
  fill: color.optional(), stroke: color.optional(), 'stroke-width': z.number().min(0).max(40).optional(),
  'stroke-linecap': z.enum(['round', 'butt', 'square']).optional(), 'stroke-linejoin': z.enum(['round', 'miter', 'bevel']).optional(),
  'font-size': z.number().min(12).max(100).optional(), 'font-weight': z.enum(['400', '600', '700', '900']).optional(),
  'text-anchor': z.enum(['start', 'middle', 'end']).optional(), opacity: z.number().min(0).max(1).optional(),
}).strict()
const sceneObjectSchema = z.object({
  title: z.string().min(1).max(100), explanation: z.string().min(1).max(500),
  background: color,
  elements: z.array(z.object({ tag: z.enum(['rect', 'circle', 'ellipse', 'line', 'path', 'text']), attrs: attributes, text: z.string().max(120).optional() }).strict()).min(1).max(180),
}).strict().superRefine((scene, ctx) => {
  const required = { rect: ['x', 'y', 'width', 'height'], circle: ['cx', 'cy', 'r'], ellipse: ['cx', 'cy', 'rx', 'ry'], line: ['x1', 'y1', 'x2', 'y2'], path: ['d'], text: ['x', 'y', 'font-size'] }
  scene.elements.forEach((e, i) => {
    if (required[e.tag].some(k => e.attrs[k] === undefined) || (e.tag === 'text' && !e.text?.trim())) ctx.addIssue({ code: 'custom', path: ['elements', i], message: 'Missing required shape geometry or text' })
    if (e.tag === 'text' && /[\r\n]/.test(e.text)) ctx.addIssue({ code: 'custom', path: ['elements', i, 'text'], message: 'Use separate text elements for separate lines' })
  })
})

// Canonicalize two harmless model formatting variations before applying the strict allowlist.
// Unknown attributes, executable tags, URLs and invalid geometry still fail validation.
export const sceneSchema = z.preprocess(value => {
  if (!value || typeof value !== 'object' || !Array.isArray(value.elements)) return value
  const numeric = new Set(['x','y','width','height','cx','cy','r','rx','ry','x1','y1','x2','y2','stroke-width','font-size','opacity'])
  return { ...value, elements: value.elements.map(element => {
    if (!element || typeof element !== 'object' || !element.attrs || typeof element.attrs !== 'object') return element
    const attrs = { ...element.attrs }
    let text = element.text
    if (element.tag === 'text' && typeof attrs.text === 'string' && (text === undefined || text === attrs.text)) {
      text = attrs.text
      delete attrs.text
    }
    for (const key of numeric) if (typeof attrs[key] === 'string' && /^-?\d+(?:\.\d+)?$/.test(attrs[key])) attrs[key] = Number(attrs[key])
    return { ...element, attrs, ...(text === undefined ? {} : { text }) }
  }) }
}, sceneObjectSchema)

export function sceneToSvg(input, transparent = false) {
  const scene = sceneSchema.parse(input)
  const elements = scene.elements.map(e => `<${e.tag} ${Object.entries(e.attrs).map(([k, v]) => `${k}="${escape(v)}"`).join(' ')}${e.tag === 'text' ? ' font-family="DejaVu Sans"' : ''}>${e.tag === 'text' ? escape(e.text) : ''}</${e.tag}>`).join('\n')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="700" viewBox="0 0 900 700">${transparent ? '' : `<rect width="900" height="700" fill="${escape(scene.background)}"/>`}\n${elements}</svg>`
}
