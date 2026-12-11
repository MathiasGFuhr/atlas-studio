import { defineConfig } from 'vitest/config'
import path from 'node:path'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    setupFiles: ['src/test/isolatedProfile.setup.ts', 'src/test/automaticFlowMode.setup.ts'],
    // Testes de integração do lote (SQLite + filas + watchdog) levam 2–4 s isolados; com todos os workers em
    // paralelo numa máquina que também roda o Atlas/FlowPilot, o limite padrão de 5 s gerava falsos timeouts.
    testTimeout: 20_000,
  },
  resolve: {
    alias: {
      '@shared': path.resolve(__dirname, 'src/shared'),
    },
  },
})
