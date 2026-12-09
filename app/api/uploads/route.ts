import { NextResponse } from 'next/server'
import { handleUpload, type HandleUploadBody } from '@vercel/blob/client'
import { session, registerUploadedImage } from '@/lib/server/service'
import { consume } from '@/lib/server/store'
import { failure } from '@/lib/server/api'
import { AppError } from '@/lib/server/types'

export const runtime = 'nodejs'
export const maxDuration = 60
export async function POST(request: Request) {
  try {
    if (request.headers.get('content-type')?.includes('multipart/form-data')) {
      if (process.env.VERCEL || process.env.BLOB_READ_WRITE_TOKEN) throw new AppError('Use direct image upload.')
      const { id } = await session()
      await consume(`upload:${id}`, 30, 3600)
      const form = await request.formData(), file = form.get('file')
      if (!(file instanceof File) || !file.size || file.size > 10 * 1024 * 1024) throw new AppError('Choose an image smaller than 10 MB.')
      const image = await registerUploadedImage(id, Buffer.from(await file.arrayBuffer()))
      return NextResponse.json({ success: true, image })
    }
    const body = await request.json() as HandleUploadBody
    const result = await handleUpload({
      request, body,
      onBeforeGenerateToken: async pathname => {
        const { id } = await session()
        if (!pathname.startsWith(`uploads/${id}/`) || !/^uploads\/[a-f0-9-]{36}\/[a-f0-9-]{36}\.(jpg|png|webp|gif)$/.test(pathname)) throw new AppError('Invalid upload path.')
        await consume(`upload:${id}`, 30, 3600)
        return { allowedContentTypes: ['image/jpeg','image/png','image/webp','image/gif'], maximumSizeInBytes: 10 * 1024 * 1024, addRandomSuffix: true, tokenPayload: JSON.stringify({ owner: id }) }
      },
      onUploadCompleted: async () => {},
    })
    return NextResponse.json(result)
  } catch (error) { return failure(error) }
}
export async function GET() {
  try {
    await session()
    return NextResponse.json({ direct: Boolean(process.env.BLOB_READ_WRITE_TOKEN || process.env.VERCEL) })
  } catch (error) { return failure(error) }
}
