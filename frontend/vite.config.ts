/// <reference types="vitest/config" />
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// The single project-root .env drives every service; only VITE_* values reach the browser.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '..', '');
  const backend = env.VITE_BACKEND_PROXY || `http://127.0.0.1:${env.PORT || 4000}`;
  return {
    envDir: '..',
    plugins: [react(), tailwindcss()],
    server: {
      port: 5173,
      host: true, // reachable from a phone on the same network (driver GPS mode)
      proxy: {
        '/api': { target: backend, changeOrigin: true },
        '/socket.io': { target: backend, ws: true, changeOrigin: true },
      },
    },
    preview: { port: 4173, proxy: { '/api': backend, '/socket.io': { target: backend, ws: true } } },
    build: {
      chunkSizeWarningLimit: 1200,
      rollupOptions: {
        output: {
          manualChunks(id: string) {
            if (id.includes('node_modules/recharts') || id.includes('node_modules/d3-')) return 'charts';
            if (id.includes('node_modules/leaflet') || id.includes('node_modules/react-leaflet')) return 'maps';
            if (id.includes('node_modules/@supabase')) return 'supabase';
          },
        },
      },
    },
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
      css: false,
    },
  };
});
