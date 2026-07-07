import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, __dirname, ''), ...process.env };
  const backendUrl = env.VITE_BACKEND_URL || 'http://127.0.0.1:8082';

  return {
    plugins: [react(), tailwindcss()],
    optimizeDeps: {
      entries: ['index.html'],
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '../../packages/frontend/src'),
        '@botzvn/frontend': path.resolve(__dirname, '../../packages/frontend/src'),
      },
    },
    server: {
      port: 5173,
      strictPort: true,
      proxy: {
        '/api-docs': {
          target: backendUrl,
          changeOrigin: true,
        },
        '/api': {
          target: backendUrl,
          changeOrigin: true,
          ws: true,
        },
        '/open-api': {
          target: backendUrl,
          changeOrigin: true,
        },
        '/vendor': {
          target: backendUrl,
          changeOrigin: true,
        },
      },
    },
  };
});
