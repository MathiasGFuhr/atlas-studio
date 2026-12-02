/**
 * Visual Renaissance — Etapa 1 (auditoria). Configuração Vitest dedicada SÓ ao extrator de fixtures:
 *   npx vitest run --config scripts/visual-audit/vitest.audit.config.ts
 * Variáveis: AUDIT_DB_COPY (cópia do banco, nunca o original) e AUDIT_FIXTURE_OUT (JSON de saída).
 */
import path from 'node:path'
import { defineConfig } from 'vitest/config'

const root = path.resolve(__dirname, '../..')

export default defineConfig({
  root,
  test: {
    environment: 'node',
    include: ['scripts/visual-audit/**/*.extract.ts'],
    setupFiles: ['src/test/isolatedProfile.setup.ts'],
    testTimeout: 120_000,
  },
  resolve: { alias: { '@shared': path.resolve(root, 'src/shared') } },
})
