import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: './',
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'گنجینهٔ ادب پارسی',
        short_name: 'ادب پارسی',
        description: 'تالار مطالعهٔ ویراسته و آفلاین ادب پارسی با عروض، مشاعره و تفأل حافظ',
        lang: 'fa',
        dir: 'rtl',
        display: 'standalone',
        background_color: '#d9d2c2',
        theme_color: '#d9d2c2',
        start_url: './',
        scope: './',
      },
      workbox: {
        skipWaiting: true,
        clientsClaim: true,
        cleanupOutdatedCaches: true,
        // Precache only hashed JS/CSS bundles and self-hosted fonts; HTML navigations use NetworkFirst
        globPatterns: ['**/*.{js,css,woff2}'],
        navigateFallback: null,
        runtimeCaching: [
          {
            urlPattern: ({ request }) => request.mode === 'navigate',
            handler: 'NetworkFirst',
            options: {
              cacheName: 'poetry-html-navigation',
              networkTimeoutSeconds: 4,
              expiration: {
                maxEntries: 5,
                maxAgeSeconds: 60 * 60 * 24 * 7,
              },
            },
          },
          {
            urlPattern: /\/data\/(manifest|themes|glossary_core|enrichment_registry)\.json$/i,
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
