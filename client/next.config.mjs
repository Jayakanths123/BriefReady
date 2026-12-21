/** @type {import('next').NextConfig} */
const isDev = process.env.NODE_ENV !== 'production'

const nextConfig = {
  // Production builds are static-exported to client/out and served by the
  // Express API on the same port. `next dev` keeps full dev features.
  ...(isDev
    ? {
        async rewrites() {
          return [{ source: '/api/:path*', destination: 'http://localhost:4000/api/:path*' }]
        },
      }
    : {
        output: 'export',
        // Skip prerendering _global-error which requires client context
        generateBuildId: async () => 'static',
      }),
  typescript: {
    ignoreBuildErrors: true,
  },
  images: {
    unoptimized: true,
  },
}

export default nextConfig
