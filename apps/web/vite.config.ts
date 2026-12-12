import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  resolve: { alias: { '@': path.resolve(__dirname, './src') } },
  server: {
    host: '0.0.0.0',
    port: 5173,
    proxy: { '/api': { target: 'http://localhost:3000', rewrite: (p) => p.replace(/^\/api/, '') } },
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      // The app prompts for reload; an update never interrupts a data-entry screen (SDD 9.2).
      registerType: 'prompt',
      manifest: {
        name: 'Mama Care',
        short_name: 'Mama Care',
        description: 'Offline-first maternal and newborn care coordination',
        theme_color: '#fde8ef',
        background_color: '#ffffff',
        display: 'standalone',
        start_url: '/',
        icons: [{ src: '/favicon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
      },
      workbox: { globPatterns: ['**/*.{js,css,html,svg,png,woff2}'], navigateFallbackDenylist: [/^\/api/] },
    }),
  ],
});
