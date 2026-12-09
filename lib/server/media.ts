import 'server-only'
import { put } from '@vercel/blob'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { AppError } from './types'

export async function saveImage(owner: string, name: string, data: Buffer) {
  if (process.env.BLOB_READ_WRITE_TOKEN) {
    const result = await put(`memes/${owner}/${name}.png`, data, { access: 'public', contentType: 'image/png', addRandomSuffix: true })
    return result.url
  }
  if (process.env.VERCEL) throw new AppError('Blob storage is not configured.', 503)
  const folder = path.join(process.cwd(), '.data', 'images', owner)
  await mkdir(folder, { recursive: true })
  await writeFile(path.join(folder, `${name}.png`), data)
  return `/api/files/${owner}/${name}.png`
}
