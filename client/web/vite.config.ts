import { defineConfig } from 'vitest/config'
import { createDevMockPlugin } from './dev/mockPlugin.ts'

export default defineConfig({
  // Relative asset URLs keep dist/index.html portable inside Go embed.FS / WebView2.
  base: './',
  plugins: [createDevMockPlugin()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}', 'dev/**/*.test.ts'],
    restoreMocks: true,
    clearMocks: true,
  },
})
