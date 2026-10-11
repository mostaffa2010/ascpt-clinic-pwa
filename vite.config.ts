import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import path from 'path';
import fs from 'fs';

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'auto',
      manifest: {
        name: 'ASCPT 2.0 Clinic Management',
        short_name: 'ASCPT 2.0',
        description: 'Alexandria Specialized Center for Physical Therapy Management System',
        theme_color: '#0284c7',
        background_color: '#f8fafc',
        display: 'standalone',
        dir: 'rtl',
        lang: 'ar',
        icons: [
          {
            src: '/icons/icon-192x192.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: '/icons/icon-512x512.png',
            sizes: '512x512',
            type: 'image/png',
          },
        ],
      },
      workbox: {
        // Only cache local static application assets; never cache Firestore or external API responses
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        navigateFallback: '/index.html',
      },
    }),
    {
      name: 'spa-html-entry-rewriter',
      configureServer(server) {
        server.middlewares.use((req, _res, next) => {
          if (
            req.url === '/' ||
            req.url === '/index.html' ||
            (req.url &&
              !req.url.includes('.') &&
              !req.url.startsWith('/api/') &&
              !req.url.startsWith('/@') &&
              !req.url.startsWith('/src/') &&
              !req.url.startsWith('/node_modules/'))
          ) {
            req.url = '/app.html';
          }
          next();
        });
      },
      closeBundle() {
        // Guarantee dist/index.html exists for static edge preview servers
        const appHtmlPath = path.resolve(__dirname, 'dist/app.html');
        const indexHtmlPath = path.resolve(__dirname, 'dist/index.html');
        if (fs.existsSync(appHtmlPath)) {
          fs.copyFileSync(appHtmlPath, indexHtmlPath);
        }
      },
    },
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  build: {
    outDir: 'dist',
    rollupOptions: {
      input: {
        app: path.resolve(__dirname, 'app.html'),
      },
    },
  },
});
