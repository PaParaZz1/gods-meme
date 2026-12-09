import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.ts',
  timeout: 120000,
  workers: 1,
  use: { baseURL: 'http://127.0.0.1:3100' },
  webServer: [
    { command: 'node tests/mock-api.mjs', url: 'http://127.0.0.1:3099', reuseExistingServer: false },
    { command: 'pnpm exec next dev --webpack -p 3100', url: 'http://127.0.0.1:3100/api/health', timeout: 120000, reuseExistingServer: false,
      env: { OPENAI_BASE_URL: 'http://127.0.0.1:3099', DEEPSEEK_API_KEY: 'test-key', MEME_DATA_DIR: process.env.MEME_DATA_DIR || '/mnt/ws-jfs/mnt/posttrain/i-niuyazhe/model/Eimages', BLOB_READ_WRITE_TOKEN: '', UPSTASH_REDIS_REST_URL: '', UPSTASH_REDIS_REST_TOKEN: '' } },
  ],
})
