import { defineConfig } from 'vite';

// 5173 is used by another app on this machine; 5391 is held by an older dev server.
export default defineConfig({
  server: { host: '127.0.0.1', port: 5392, strictPort: true },
  preview: { host: '127.0.0.1', port: 5393, strictPort: true },
});
