import path from 'path';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, __dirname, ''), ...process.env };
  const backendUrl = env.VITE_BACKEND_URL || 'http://127.0.0.1:8082';

  const configureProxy = (proxy: any) => {
    proxy.on('error', (_err: any, _req: any, res: any) => {
      if (res && 'writeHead' in res && !res.headersSent) {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            error: {
              code: 'BACKEND_OFFLINE',
              message: 'Cannot connect to backend API server. Service is offline or unreachable.',
              retryable: true,
            },
          }),
        );
      }
    });
  };

  return {
    optimizeDeps: {
      entries: ['index.html'],
    },
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '../../packages/frontend/src'),
        '@botzvn/frontend': path.resolve(__dirname, '../../packages/frontend/src'),
        '@botzvn/ui': path.resolve(__dirname, '../../packages/ui/src'),
      },
    },
    server: {
      host: true,
      port: Number(env.PORT || 6789),
      strictPort: true,
      proxy: {
        '/api': {
          changeOrigin: true,
          configure: configureProxy,
          target: backendUrl,
          ws: true,
        },
        '/api-docs': {
          changeOrigin: true,
          configure: configureProxy,
          target: backendUrl,
        },
        '/open-api': {
          changeOrigin: true,
          configure: configureProxy,
          target: backendUrl,
        },
        '/v1/browser': {
          changeOrigin: true,
          configure: configureProxy,
          target: backendUrl,
        },
        '/vendor': {
          changeOrigin: true,
          configure: configureProxy,
          target: backendUrl,
        },
      },
      watch: {
        ignored: [
          '**/__tests__/**',
          '**/tests/**',
          '**/*.test.*',
          '**/*.spec.*',
          '**/.test-artifacts/**',
          '**/.runtime-test-data/**',
        ],
      },
    },
  };
});
