/**
 * Prévia só do renderer no navegador, com a API simulada (mocks/mockApi.ts): sem Electron, sem perfil real,
 * sem banco. Usada para revisar a abertura e a Sala de Estreia em vários tamanhos de janela.
 *
 *   npx vite --config scripts/cinematic/preview/vite.web-preview.config.ts
 */
import path from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const root = path.resolve(__dirname, '../../..')

/** Só na prévia: remove a CSP do HTML para o script inline do Vite (React Refresh) rodar. O app real não muda. */
const stripCspForPreview = (): Plugin => ({
  name: 'atlas-preview-strip-csp',
  transformIndexHtml: (html) => html.replace(/<meta\s+http-equiv="Content-Security-Policy"[\s\S]*?\/>/i, ''),
})

export default defineConfig({
  root,
  plugins: [stripCspForPreview(), react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(root, 'src/renderer'),
      '@shared': path.resolve(root, 'src/shared'),
      '@mocks': path.resolve(root, 'mocks'),
    },
  },
  server: { port: 5191, host: '127.0.0.1', strictPort: true, open: false },
  optimizeDeps: { entries: ['index.html'] },
})
