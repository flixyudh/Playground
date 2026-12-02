import { defineConfig } from 'vitest/config';

export default defineConfig({
  // esbuild's automatic JSX transform replaces a vite plugin — the RSBuild
  // react plugin's plugin type does not fit vitest's PluginOption.
  esbuild: { jsx: 'automatic' },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./test.setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
  },
});
