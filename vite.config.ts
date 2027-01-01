import { defineConfig, loadEnv } from 'vite';
import { resolve } from 'node:path';

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), 'VITE_'), ...process.env };
  let gatewayOrigin = '';
  if (env.VITE_GATEWAY_URL) {
    const url = new URL(env.VITE_GATEWAY_URL);
    if (url.username || url.password || url.pathname !== '/' || url.search || url.hash || !['https:', 'http:'].includes(url.protocol)) throw new Error('Invalid public gateway URL');
    if (url.protocol === 'http:' && !['127.0.0.1', 'localhost'].includes(url.hostname)) throw new Error('Public gateways must use HTTPS');
    gatewayOrigin = mode === 'production' && url.protocol === 'http:' ? '' : url.origin;
  }
  return {
  root: 'apps/web',
  base: env.VITE_BASE_PATH || './',
  envDir: process.cwd(),
  publicDir: 'public',
  optimizeDeps: { include: ['three', 'fflate'] },
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
  build: { outDir: resolve('dist/web'), emptyOutDir: true, target: 'es2022' },
  define: { __BUILD_ID__: JSON.stringify(process.env.UGN_BUILD_ID || 'local'), 'import.meta.env.VITE_GATEWAY_URL': JSON.stringify(gatewayOrigin) },
  plugins: [{ name: 'ugn-gateway-policy', transformIndexHtml(html) { return html.replace("connect-src 'self' https: http://127.0.0.1:8080 http://localhost:8080", `connect-src 'self' ${gatewayOrigin} https://www.googletagmanager.com https://www.google-analytics.com https://region1.google-analytics.com https://analytics.google.com https://region1.analytics.google.com`).replace("form-action 'none'", `form-action 'self' ${gatewayOrigin}`); } }],
  };
});
