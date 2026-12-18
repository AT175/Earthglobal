import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { Buffer } from 'buffer';

export default defineConfig({
  resolve: {
    dedupe: ['styled-components', 'react', 'react-dom', 'react-router-dom', 'i18next', 'react-i18next'],
    alias: {
      buffer: 'buffer',
    },
  },
  define: {
    'process.env': {},
    global: 'globalThis',
  },
  optimizeDeps: {
    include: ['buffer'],
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.png', 'apple-touch-icon.png'],
      manifest: {
        name: 'EarthGlobal — Land Monitoring',
        short_name: 'EarthGlobal',
        description: 'Remote land monitoring & protection powered by satellite imagery and field agents.',
        theme_color: '#080f24',
        background_color: '#080f24',
        display: 'standalone',
        orientation: 'portrait',
        scope: '/',
        start_url: '/',
        categories: ['productivity', 'utilities', 'business'],
        icons: [
          {
            src: 'pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: 'pwa-256x256.png',
            sizes: '256x256',
            type: 'image/png',
          },
          {
            src: 'pwa-384x384.png',
            sizes: '384x384',
            type: 'image/png',
          },
          {
            src: 'pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
          },
          {
            src: 'pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api/, /^\/socket\.io/],
        runtimeCaching: [
          {
            // EarthGlobal API — always prefer network, short fallback cache
            urlPattern: /^https:\/\/api\.earthglobal\.(sims-gh\.com|onrender\.com)\/.*$/i,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'api-cache',
              networkTimeoutSeconds: 10,
              expiration: { maxEntries: 50, maxAgeSeconds: 60 },
            },
          },
          {
            // Auth endpoints — never cache
            urlPattern: /\/(auth|login|token)\//i,
            handler: 'NetworkOnly',
          },
          {
            // Basemap tiles — cache aggressively (they rarely change)
            urlPattern: /^https:\/\/(server\.arcgisonline\.com|.*\.arcgisonline\.com|.*\.tile\.openstreetmap\.org|basemaps\.cartocdn\.com|.*\.cartocdn\.com)\//i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'basemap-tiles',
              expiration: { maxEntries: 500, maxAgeSeconds: 86400 * 7 },
            },
          },
          {
            // Satellite / night-light imagery — cache with weekly expiry
            urlPattern: /^https:\/\/(gibs\.earthdata\.nasa\.gov|.*\.earthdata\.nasa\.gov|.*\.googleapis\.com\/vt\/|maps\.googleapis\.com|khms\d*\.googleapis\.com)\//i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'imagery-tiles',
              expiration: { maxEntries: 500, maxAgeSeconds: 86400 * 7 },
            },
          },
          {
            // Everything else cross-origin — network first, brief cache
            urlPattern: /^https:\/\//i,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'cross-origin',
              networkTimeoutSeconds: 5,
              expiration: { maxEntries: 100, maxAgeSeconds: 300 },
            },
          },
        ],
      },
      devOptions: {
        enabled: true,
        type: 'module',
      },
    }),
  ],
  server: {
    port: 5173,
  },
  build: {
    target: 'esnext',
    minify: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('socket.io-client') || id.includes('engine.io-client') || id.includes('socket.io-parser')) {
              return 'realtime';
            }
            if (id.includes('leaflet') || id.includes('react-leaflet')) {
              return 'maps';
            }
            if (id.includes('recharts') || id.includes('d3-') || id.includes('victory-vendor')) {
              return 'charts';
            }
            if (id.includes('@react-google-maps/api')) {
              return 'maps';
            }
            if (id.includes('framer-motion')) {
              return 'motion';
            }
            if (id.includes('react-router') || id.includes('react-dom') || id.includes('/react/') || id.includes('styled-components') || id.includes('i18next') || id.includes('react-i18next')) {
              return 'vendor';
            }
          }
        },
      },
    },
  },
});
