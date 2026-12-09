import { NextResponse } from 'next/server'
import { session, ownedTemplate, imageAsset } from '@/lib/server/service'
import { failure } from '@/lib/server/api'
import { z } from 'zod'
import sharp from 'sharp'

export const runtime = 'nodejs'
export async function GET(_request: Request, context: { params: Promise<{ id: string; variant: string }> }) {
  try {
    const { id, variant } = await context.params
    const kind = z.enum(['origin', 'drawn', 'inpainting']).parse(variant)
    const owner = await session()
    const item = await ownedTemplate(id, owner.id)
    const data = await imageAsset(item, kind)
    const metadata = await sharp(data).metadata()
    return new NextResponse(new Uint8Array(data), { headers: { 'Content-Type': metadata.format === 'png' ? 'image/png' : 'image/jpeg', 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' } })
  } catch (error) { return failure(error) }
}
