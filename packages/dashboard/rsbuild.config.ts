import { defineConfig } from '@rsbuild/core';
import { pluginReact } from '@rsbuild/plugin-react';

export default defineConfig({
  plugins: [pluginReact()],
  source: {
    entry: { index: './src/main.tsx' },
  },
  server: {
    port: 5173,
    proxy: {
      // Local dev: the Go API runs on :8080 (FLOTA_BASE_URL default).
      '/api': {
        target: 'http://localhost:8080',
        changeOrigin: true,
      },
    },
  },
  html: {
    title: 'FLOTA',
    // Custom template: the inline theme-init script must run before the
    // bundle so the first frame is painted in the right theme.
    template: './html.template',
  },
});
