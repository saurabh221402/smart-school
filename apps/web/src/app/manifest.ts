import type { MetadataRoute } from 'next';

/** Installable PWA (PRD 4 #9, 10.5). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'smartSchool',
    short_name: 'smartSchool',
    description: 'Run your school from your phone',
    start_url: '/home',
    display: 'standalone',
    background_color: '#f8fafc',
    theme_color: '#4f46e5',
    icons: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
  };
}
