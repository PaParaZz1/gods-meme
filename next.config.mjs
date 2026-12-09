/** @type {import('next').NextConfig} */
const nextConfig = {
  images: { unoptimized: true },
  turbopack: { root: process.cwd() },
  outputFileTracingRoot: process.cwd(),
  serverExternalPackages: ['sharp'],
  outputFileTracingIncludes: {
    '/api/**': ['./data/templates.json', './assets/fonts/**/*', './prompts/**/*.txt'],
  },
}

export default nextConfig
