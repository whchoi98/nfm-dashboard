/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  // A browser must ask for the worker each time, or an old one would stay after a release.
  headers: async () => [
    { source: '/sw.js', headers: [{ key: 'Cache-Control', value: 'no-cache' }] },
  ],
};

export default nextConfig;
