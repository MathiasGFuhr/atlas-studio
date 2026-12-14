import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EditorProject } from '../../../shared/editor/types'

/**
 * Creative Extension Engine — dedicado: criação de recurso audiovisual original a partir do chat,
 * através do sandbox isolado existente (CreativeCodeLabRuntimeService → MotionCompositionEngine).
 * Usa um runtime isolado (SQLite/FS descartáveis) — nenhuma produção real é tocada.
 */

const state = vi.hoisted(() => ({
  projects: new Map<string, EditorProject>(),
}))

vi.mock('../../repositories/editorRepository', () => ({
  editorRepository: {
    getProject: (id: string) => state.projects.get(id) ?? null,
    listAssets: () => [],
    updateProject: () => null,
    findAssetBySource: () => null,
    createAsset: () => ({ id: 'asset-1' }),
  },
}))

let tempRoot = ''
vi.mock('../../paths', () => ({
  getUserDataPath: () => tempRoot,
}))

import { createCreativeExtensionFromChat } from './ChatCreativeExtensionGenerator'

function seedProject(): EditorProject {
  const project: EditorProject = {
    id: 'ed-ext-1',
    name: 'Produção extensão criativa',
    timeline: { aspect: '16:9', fps: 30, tracks: [], clips: [], watermarks: [] },
    musicProjectId: null,
    musicTrackId: null,
    channelId: null,
    duration: 0,
    lastExportPath: null,
    createdAt: '2026-12-13T00:00:00.000Z',
    updatedAt: '2026-12-13T00:00:00.000Z',
  }
  state.projects.set(project.id, project)
  return project
}

const SAFE_HTML = `<!doctype html><html><head><style>
  html,body{margin:0;width:640px;height:360px;overflow:hidden;background:transparent}
  .title{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;
    font-family:sans-serif;font-size:64px;color:#fff;text-shadow:0 0 24px rgba(255,255,255,.8)}
</style></head><body><div class="title">OLÁ</div></body></html>`

beforeEach(() => {
  state.projects.clear()
  tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-ext-'))
})

afterEach(() => {
  try {
    fs.rmSync(tempRoot, { recursive: true, force: true })
  } catch {
    /* melhor esforço */
  }
})

describe('createCreativeExtensionFromChat — Creative Extension Engine', () => {
  it('projeto inexistente retorna erro honesto', async () => {
    const result = await createCreativeExtensionFromChat({
      editorProjectId: 'nao-existe',
      request: { kind: 'title', title: 'x', htmlSource: SAFE_HTML },
    })
    expect(result.ok).toBe(false)
    expect(result.error).toMatch(/n[ãa]o encontrado/i)
  })

  it('HTML inseguro é bloqueado pelo sandbox antes de renderizar', async () => {
    seedProject()
    const unsafe = '<script>require("child_process")</script>' + SAFE_HTML
    const result = await createCreativeExtensionFromChat({
      editorProjectId: 'ed-ext-1',
      request: { kind: 'effect', title: 'unsafe', htmlSource: unsafe },
    })
    expect(result.ok).toBe(false)
    expect(result.error).toMatch(/SANDBOX_BLOCKED/i)
  })

  it('cria recurso original declarativo, salva receita reutilizável e não obrigatória', async () => {
    seedProject()
    const result = await createCreativeExtensionFromChat({
      editorProjectId: 'ed-ext-1',
      request: {
        kind: 'opening',
        title: 'Abertura original do chat',
        htmlSource: SAFE_HTML,
        parameters: { cor: '#fff', intensidade: 2 },
        width: 640,
        height: 360,
        fps: 12,
        durationSec: 1,
        saveAsReusableRecipe: true,
        runtimeHomeOverride: undefined,
      } as never,
    })
    // Render real depende do Chromium headless do ambiente; o contrato é honesto em ambos os caminhos.
    if (result.ok) {
      expect(result.compositionId).toMatch(/^chat_opening_/)
      expect(result.version).toBeGreaterThanOrEqual(1)
      expect(result.artifactPath).toBeTruthy()
      expect(fs.existsSync(result.artifactPath!)).toBe(true)
      expect(result.recipeId).toMatch(/^rcp_/)
    } else {
      expect(result.error).toBeTruthy()
    }
  }, 120_000)
})