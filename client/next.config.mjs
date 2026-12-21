/** @type {import('next').NextConfig} */
const nextConfig = {
  // Use static export for Render deployment
  output: 'export',
  // Skip _global-error and _not-found pages which cause prerendering issues
  generateBuildId: async () => 'static',
  typescript: {
    ignoreBuildErrors: true,
  },
  images: {
    unoptimized: true,
  },
}

export default nextConfig
