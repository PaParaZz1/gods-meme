export type Box = [number, number, number, number] // x1, y1, x2, y2
export type Variant = 'origin' | 'drawn' | 'inpainting'
export interface Template {
  id: string
  filename: string
  width: number
  height: number
  labels: Record<string, unknown>
  boxes: Box[]
  originalTexts: string[]
  assets: Record<Variant, string>
}
export interface Catalog { version: 1; templates: Template[] }
export type Tags = Record<string, { content: string; degree?: string }[]>
export interface Profile {
  keywords: string[]
  tags: Tags
  question?: string
  answer?: string
  templateIds?: string[]
}
export interface Job {
  id: string
  userId: string
  status: 'pending' | 'running' | 'succeeded' | 'failed'
  createdAt: number
  template: Template
  input: Profile
  previousTexts?: string[]
  modification?: { kind: 'style' | 'add' | 'minus'; element?: string }
  texts?: string[]
  image?: string
  error?: string
}
export class AppError extends Error {
  constructor(message: string, public status = 400) { super(message) }
}
