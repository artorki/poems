import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: './',
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: [
        'favicon.svg',
        'favicon-32x32.png',
        'apple-touch-icon.png',
        'pwa-192x192.png',
        'pwa-512x512.png',
        'pwa-maskable-512x512.png',
      ],
      manifest: {
        name: 'ایوان',
        short_name: 'ایوان',
        description: 'تالار مطالعه و ابزار پژوهش در میراث ۲۸۰ سخنور در ادبیات فارسی',
        lang: 'fa',
        dir: 'rtl',
        display: 'standalone',
        background_color: '#d9d2c2',
        theme_color: '#d9d2c2',
        start_url: './',
        scope: './',
        icons: [
          {
            src: 'pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: 'pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: 'pwa-maskable-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        skipWaiting: true,
        clientsClaim: true,
        cleanupOutdatedCaches: true,
        // Precache only hashed JS/CSS bundles and self-hosted fonts; HTML navigations use NetworkFirst
        globPatterns: ['**/*.{js,css,woff2,ttf}'],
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
            urlPattern: /\/data\/(manifest|themes|glossary_core|enrichment_registry|enrichment_poems)\.json$/i,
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
                maxEntries: 2500,
                maxAgeSeconds: 60 * 60 * 24 * 60,
              },
            },
          },
        ],
      },
    }),
  ],
});
