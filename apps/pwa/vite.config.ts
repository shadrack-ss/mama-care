import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  server: { proxy: { '/api': { target: 'http://localhost:3000', rewrite: (p) => p.replace(/^\/api/, '') } } },
  plugins: [
    react(),
    VitePWA({
      // The app prompts for reload; an update never interrupts a data-entry screen (SDD 9.2).
      registerType: 'prompt',
      manifest: {
        name: 'Mama Care',
        short_name: 'Mama Care',
        description: 'Offline-first maternal and newborn care coordination',
        theme_color: '#b83280',
        background_color: '#ffffff',
        display: 'standalone',
        start_url: '/',
        icons: [],
      },
      workbox: { globPatterns: ['**/*.{js,css,html,svg,png,woff2}'] },
    }),
  ],
});
