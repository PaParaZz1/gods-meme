import 'server-only'
import { Redis } from '@upstash/redis'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile, rename, unlink, open, stat } from 'node:fs/promises'
import path from 'node:path'
import { AppError } from './types'
import { redisConfig } from '../redis-config.mjs'

const ttl = 60 * 60 * 24
let redis: Redis | undefined
function remote() {
  const config = redisConfig()
  if (config) return redis ??= new Redis(config)
  if (process.env.VERCEL) throw new AppError('Redis storage is not configured. Set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN, or KV_REST_API_URL and KV_REST_API_TOKEN, for this Vercel environment and redeploy.', 503)
}
function filename(key: string) {
  return path.join(process.cwd(), '.data', 'state', createHash('sha256').update(key).digest('hex'))
}
export async function get<T>(key: string): Promise<T | null> {
  const client = remote()
  if (client) return client.get<T>(key)
  try {
    const entry = JSON.parse(await readFile(filename(key), 'utf8'))
    return entry.expires > Date.now() ? entry.value as T : null
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}
export async function set(key: string, value: unknown, seconds = ttl) {
  const client = remote()
  if (client) { await client.set(key, value, { ex: seconds }); return }
  const file = filename(key)
  await mkdir(path.dirname(file), { recursive: true })
  const temp = `${file}.${randomUUID()}`
  await writeFile(temp, JSON.stringify({ value, expires: Date.now() + seconds * 1000 }))
  await rename(temp, file)
}
export async function lock(key: string, seconds = 30): Promise<(() => Promise<void>) | null> {
  const client = remote(), token = randomUUID(), name = `lock:${key}`
  if (client) {
    if (!await client.set(name, token, { nx: true, ex: seconds })) return null
    return async () => {
      await client.eval('if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end', [name], [token])
    }
  }
  const file = `${filename(name)}.lock`
  await mkdir(path.dirname(file), { recursive: true })
  // Exclusive creation also works across Next.js development worker processes.
  try {
    const handle = await open(file, 'wx')
    await handle.writeFile(token); await handle.close()
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    const info = await stat(file).catch(() => null)
    if (info && Date.now() - info.mtimeMs > seconds * 1000) {
      await unlink(file).catch(() => {})
      return lock(key, seconds)
    }
    return null
  }
  return async () => {
    if (await readFile(file, 'utf8').catch(() => '') === token) await unlink(file).catch(() => {})
  }
}
export async function exclusive<T>(key: string, fn: () => Promise<T>, seconds = 30): Promise<T> {
  for (let attempt = 0; attempt < 30; attempt++) {
    const release = await lock(key, seconds)
    if (release) { try { return await fn() } finally { await release() } }
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  throw new AppError('Another request is being processed. Please try again.', 409)
}
export async function consume(key: string, maximum: number, seconds: number) {
  const client = remote()
  if (client) {
    const count = await client.eval<number[], number>('local n = redis.call("incr", KEYS[1]); if n == 1 then redis.call("expire", KEYS[1], ARGV[1]) end; return n', [key], [seconds])
    if (count > maximum) throw new AppError('Usage limit reached. Please try again later.', 429)
    return
  }
  await exclusive(`rate:${key}`, async () => {
    const entry = await get<{ n: number; until: number }>(key)
    const current = entry && entry.until > Date.now() ? entry : { n: 0, until: Date.now() + seconds * 1000 }
    if (current.n >= maximum) throw new AppError('Usage limit reached. Please try again later.', 429)
    await set(key, { ...current, n: current.n + 1 }, Math.max(1, Math.ceil((current.until - Date.now()) / 1000)))
  })
}
