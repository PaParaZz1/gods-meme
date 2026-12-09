/** @param {Record<string, string | undefined>} env */
export function redisConfig(env = process.env) {
  // Select a complete pair so credentials from different stores are never mixed.
  for (const [urlName, tokenName] of [
    ['UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN'],
    ['KV_REST_API_URL', 'KV_REST_API_TOKEN'],
  ]) {
    const url = env[urlName]?.trim(), token = env[tokenName]?.trim()
    if (url && token) return { url, token }
  }
}
