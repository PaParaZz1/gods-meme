import { handleAction } from '@/lib/server/api'

export const runtime = 'nodejs'
export const maxDuration = 300
export async function POST(request: Request) {
  return handleAction('process_keywords', request)
}
