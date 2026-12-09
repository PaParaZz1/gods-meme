import { access } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { Redis } from '@upstash/redis'
import { list } from '@vercel/blob'
import { redisConfig } from '../lib/redis-config.mjs'
import { requireNode22, readCatalog, assetTasks, publicUrl, isMain, fail } from './lib/deployment.mjs'

export async function checkDeployment({ beforePublish = false, online = false, catalogPath, env = process.env, log = console.log, connections } = {}) {
  let failures = 0
  function result(passed, label) { if (!passed) failures++; log(`[${passed ? 'OK' : 'FAIL'}] ${label}`) }
  const required = ['DEEPSEEK_API_KEY', 'BLOB_READ_WRITE_TOKEN']
  for (const name of required) result(Boolean(env[name]?.trim()), `${name} ${env[name]?.trim() ? 'is set' : 'is missing'}`)
  const redis = redisConfig(env)
  result(Boolean(redis), 'Redis REST credentials: set UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN, or KV_REST_API_URL + KV_REST_API_TOKEN')
  const base = env.OPENAI_BASE_URL || 'https://api.deepseek.com'
  result(publicUrl(base), 'Model endpoint is an HTTPS URL without embedded credentials')
  result(!redis || publicUrl(redis.url), 'Redis REST URL uses HTTPS')
  const limit = Number(env.DAILY_MODEL_CALL_LIMIT || 100)
  result(Number.isInteger(limit) && limit > 0, 'Daily model-operation limit is a positive integer (per session)')
  try {
    const { catalog } = await readCatalog(catalogPath)
    const tasks = assetTasks(catalog), local = tasks.filter(task => !publicUrl(task.source))
    log(`[INFO] ${catalog.templates.length} templates, ${tasks.length} assets, ${local.length} local references`)
    result(beforePublish || !local.length, beforePublish ? 'Pre-publication mode allows local image references' : 'All template variants are published HTTPS URLs')
    if (local.length && beforePublish) {
      let readable = false
      if (env.MEME_DATA_DIR) { try { await access(env.MEME_DATA_DIR); readable = true } catch {} }
      result(readable, 'MEME_DATA_DIR is accessible; data:publish --dry-run checks every source file')
    }
  } catch { result(false, 'Catalog is readable and valid; inspect data/templates.json') }
  for (const file of ['assets/fonts/DejaVuSans-Bold.ttf', 'prompts/legacy/generate_qa.txt', 'prompts/legacy/generate_meme.txt', 'prompts/question-requirements.txt', 'prompts/meme-requirements.txt']) {
    try { await access(file); result(true, `${file} is present`) } catch { result(false, `${file} is missing`) }
  }
  if (online) {
    const probes = connections ?? {
      Blob: async () => { await list({ token: env.BLOB_READ_WRITE_TOKEN, limit: 1, abortSignal: AbortSignal.timeout(20000) }) },
      Redis: async () => {
        const client = new Redis({ ...redis, signal: () => AbortSignal.timeout(20000) })
        if (await client.ping() !== 'PONG') throw new Error('Unexpected Redis response')
      },
      DeepSeek: async () => {
        const url = new URL(`${base.replace(/\/$/, '')}/models`)
        const response = await fetch(url, { headers: { Authorization: `Bearer ${env.DEEPSEEK_API_KEY}` }, redirect: 'error', signal: AbortSignal.timeout(20000) })
        if (!response.ok) throw new Error('Model list request failed')
        const models = await response.json()
        if (!models.data?.some(item => item.id === (env.OPENAI_MODEL || 'deepseek-flash'))) throw new Error('Configured model is unavailable')
      },
    }
    // Missing or malformed configuration must not send credentials to an unintended endpoint.
    if (!failures) {
      for (const [name, probe] of Object.entries(probes)) {
        try { await probe(); result(true, `${name} read-only connectivity check`) }
        catch { result(false, `${name} connectivity failed; check credentials, service region, and network access`) }
      }
    } else log('[INFO] Online probes skipped until offline checks pass.')
  }
  log(`${failures ? 'NOT READY' : 'READY'}: ${failures} failed checks. ${beforePublish ? 'Next: pnpm data:publish --dry-run.' : 'Next: pnpm data:verify, then Preview deployment.'}`)
  return failures
}

async function main() {
  const { values } = parseArgs({ options: { 'before-publish': { type: 'boolean' }, online: { type: 'boolean' }, catalog: { type: 'string' }, help: { type: 'boolean' } } })
  if (values.help) { console.log('Usage: pnpm deploy:check [--before-publish] [--online] [--catalog FILE]\nDefault: offline configuration/catalog checks. --online adds read-only Blob listing, Redis PING, and model availability checks; no model generation or uploads.'); return }
  requireNode22()
  if (await checkDeployment({ beforePublish: values['before-publish'], online: values.online, catalogPath: values.catalog })) process.exitCode = 1
}
if (isMain(import.meta.url)) main().catch(fail)
