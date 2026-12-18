import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { VitePWA } from 'vite-plugin-pwa'
import { fileURLToPath, URL } from 'node:url'

// `--mode ios` builds the bundle that ships inside the iOS app (see
// `npm run build:ios`). It's loaded from the app itself, so it gets no service
// worker: there is nothing to install or cache.
export default defineConfig(({ mode }) => ({
  base: '/',
  plugins: [
    vue(),
    mode !== 'ios' && VitePWA({
      registerType: 'autoUpdate',
      base: '/',
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        navigateFallback: null,
      },
      manifest: {
        name: 'LC Basketball Playbook',
        short_name: 'LC Playbook',
        description: 'Lawrence County Warriors basketball playbook and stats tracker',
        theme_color: '#cc0000',
        background_color: '#000000',
        display: 'standalone',
        orientation: 'any',
        start_url: '/',
        scope: '/',
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
        ],
      },
    }),
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: { 
    host: '0.0.0.0',
    port: 5173
  },
}))
