/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

const BASE = '/bevchain-ops/'

export default defineConfig({
  base: BASE,
  build: { chunkSizeWarningLimit: 900 },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'auto',
      scope: BASE,
      filename: 'sw.js',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png', '.nojekyll', 'data/stops.json'],
      manifest: {
        id: BASE,
        name: 'BevChain Ops',
        short_name: 'BevChain Ops',
        description:
          'BevChain Ops (Alpha/Beta) — SEQ master delivery list, GPS geofence auto-arrival, CHEP pallet tracking, delivery windows, HR fatigue management, and metro keg runs.',
        start_url: BASE,
        scope: BASE,
        display: 'standalone',
        lang: 'en-AU',
        orientation: 'portrait',
        background_color: '#0f1410',
        theme_color: '#0f1410',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: 'favicon.svg', sizes: 'any', type: 'image/svg+xml' },
        ],
      },
      workbox: {
        cacheId: 'bevchain-ops-v4',
        globPatterns: ['**/*.{js,css,html,svg,png,ico,webmanifest,json}'],
        navigateFallback: 'index.html',
        navigateFallbackAllowlist: [/^\/bevchain-ops\//],
        cleanupOutdatedCaches: true,
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/server\.arcgisonline\.com\/.*/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'bcops-esri-tiles',
              expiration: { maxEntries: 600, maxAgeSeconds: 60 * 60 * 24 * 30 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            urlPattern: /^https:\/\/([abc]\.)?tile\.openstreetmap\.org\/.*/,
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'bcops-osm-tiles',
              expiration: { maxEntries: 800, maxAgeSeconds: 60 * 60 * 24 * 14 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
    }),
  ],
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
})
