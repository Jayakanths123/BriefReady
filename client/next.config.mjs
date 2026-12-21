/** @type {import('next').NextConfig} */
const nextConfig = {
  // Use regular Next.js build (not static export) for Render
  // The server will serve the .next directory
  typescript: {
    ignoreBuildErrors: true,
  },
  images: {
    unoptimized: true,
  },
  async rewrites() {
    return [
      {
        source: '/api/:path*',
        destination: 'http://localhost:4000/api/:path*',
      },
    ]
  },
}

export default nextConfig
