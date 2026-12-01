import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: './',
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['fonts/*.woff2'],
      manifest: {
        name: 'گنجینهٔ شعر پارسی',
        short_name: 'شعر پارسی',
        description: 'تالار مطالعهٔ ویراسته و آفلاین شعر فارسی با عروض، مشاعره و تفأل حافظ',
        lang: 'fa',
        dir: 'rtl',
        display: 'standalone',
        background_color: '#d9d2c2',
        theme_color: '#d9d2c2',
        start_url: './',
        scope: './',
      },
      workbox: {
        // Precache app shell & self-hosted fonts only; corpus JSON shards are cached on demand
        globPatterns: ['**/*.{js,css,html,woff2}'],
        runtimeCaching: [
          {
            urlPattern: /\/data\/(manifest|themes|glossary_core)\.json$/i,
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'poetry-core-metadata',
              expiration: {
                maxEntries: 10,
                maxAgeSeconds: 60 * 60 * 24 * 30,
              },
            },
          },
          {
            urlPattern: /\/data\/(poets|moshaereh|search)\/.+\.json$/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'poetry-visited-corpus',
              expiration: {
                maxEntries: 250,
                maxAgeSeconds: 60 * 60 * 24 * 60,
              },
            },
          },
        ],
      },
    }),
  ],
});
