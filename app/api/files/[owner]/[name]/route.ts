import { NextResponse } from 'next/server'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { session } from '@/lib/server/service'
import { failure } from '@/lib/server/api'
import { AppError } from '@/lib/server/types'

export const runtime = 'nodejs'
export async function GET(_request: Request, context: { params: Promise<{ owner: string; name: string }> }) {
  try {
    const { owner, name } = await context.params
    await session(owner)
    if (process.env.VERCEL || !/^[a-zA-Z0-9_-]+\.png$/.test(name)) throw new AppError('Image not found.', 404)
    const data = await readFile(path.join(process.cwd(), '.data/images', owner, name))
    return new NextResponse(new Uint8Array(data), { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' } })
  } catch (error) { return failure(error) }
}
