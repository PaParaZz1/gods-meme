import { smokeDeployment } from './smoke-deploy.mjs'
import { requireNode22, fail } from './lib/deployment.mjs'

async function main() {
  requireNode22()
  await smokeDeployment({ base: process.argv[2] || 'http://127.0.0.1:3000', output: '.data/live-smoke.png' })
}
main().catch(fail)
