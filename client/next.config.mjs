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
    : { output: 'export' }),
  typescript: {
    ignoreBuildErrors: true,
  },
  images: {
    unoptimized: true,
  },
  experimental: {
    // Disable global-error prerendering for static export
    globalNotFound: false,
  },
}

export default nextConfig
