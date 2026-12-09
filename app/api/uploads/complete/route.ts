import { NextResponse } from 'next/server'
import { head, del } from '@vercel/blob'
import { z } from 'zod'
import { session, registerUploadedImage } from '@/lib/server/service'
import { failure } from '@/lib/server/api'
import { AppError } from '@/lib/server/types'
import { consume } from '@/lib/server/store'

export const runtime = 'nodejs'
export const maxDuration = 60
export async function POST(request: Request) {
  try {
    const { id } = await session()
    await consume(`upload-complete:${id}`, 30, 3600)
    const { url } = z.object({ url: z.string().url().max(1000) }).parse(await request.json())
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:' || !/^[a-z0-9-]+\.public\.blob\.vercel-storage\.com$/.test(parsed.hostname) || parsed.port || parsed.username || parsed.password || !parsed.pathname.startsWith(`/uploads/${id}/`)) throw new AppError('Invalid upload URL.')
    // head uses this deployment's Blob credentials; never fetch an arbitrary user URL.
    const info = await head(url)
    if (!info.pathname.startsWith(`uploads/${id}/`) || info.size > 10 * 1024 * 1024) throw new AppError('Choose an image smaller than 10 MB.')
    const response = await fetch(url, { signal: AbortSignal.timeout(20000), redirect: 'error' })
    if (!response.ok) throw new AppError('The uploaded image could not be read.', 502)
    const image = await registerUploadedImage(id, Buffer.from(await response.arrayBuffer()))
    await del(url)
    return NextResponse.json({ success: true, image })
  } catch (error) { return failure(error) }
}
