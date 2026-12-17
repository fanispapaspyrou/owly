import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig(({ command, isPreview }) => {
  const judgePhoto = command === 'serve' && !isPreview && process.env.VITE_PLAINPAPER_JUDGE_PHOTO === '1';
  const proxyPort = Number(process.env.PLAINPAPER_PROXY_PORT ?? 8787);
  const localProxy = { target: `http://127.0.0.1:${proxyPort}`, changeOrigin: false };
  return {
    plugins: [react(), tailwindcss(), {
      name: 'plainpaper-judge-loopback',
      configResolved(config) {
        if (judgePhoto && config.server.host !== '127.0.0.1') {
          throw new Error('Judge photo intake requires a dev server bound to 127.0.0.1.');
        }
      },
    }],
    define: { __JUDGE_PHOTO_ENABLED__: JSON.stringify(judgePhoto) },
    server: {
      port: 5188,
      ...(judgePhoto ? { host: '127.0.0.1' } : {}),
      // Live reading: forward /api to the local key-holding proxy
      // (`node scripts/live-server.ts`). The key never reaches the browser.
      proxy: {
        '/api/health': localProxy,
        '/api/extract': localProxy,
        '/api/translate-card': localProxy,
        ...(judgePhoto ? { '/api/photo': localProxy, '/api/case/read': localProxy } : {}),
      },
    },
  };
});
