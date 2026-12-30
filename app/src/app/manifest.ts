import type { MetadataRoute } from 'next';

// Opens without a login (middleware.ts), so it names nothing of the environment.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'NFM Dashboard',
    short_name: 'NFM',
    id: '/',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#FFFFFF',
    theme_color: '#FFFFFF',
    // Drawn by scripts/make-icons.mjs.
    icons: [
      { src: '/icons/192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
