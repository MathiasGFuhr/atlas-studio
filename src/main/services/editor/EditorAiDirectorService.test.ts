import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createEmptyClaudeStatus } from '../../../shared/agents/claude'
import { buildEditorAiDirectorPrompt } from '../../../shared/editor/aiDirector'
import { EDITOR_DEFAULT_CLIP_ANIMATION, type EditorAsset, type EditorProject } from '../../../shared/editor/types'

const state = vi.hoisted(() => ({
  projects: new Map<string, EditorProject>(),
  assets: new Map<string, EditorAsset[]>(),
  updateCalls: [] as Array<{ id: string; timeline: EditorProject['timeline'] }>,
}))

vi.mock('../../repositories/editorRepository', () => ({
  editorRepository: {
    getProject: (id: string) => state.projects.get(id) ?? null,
    listAssets: (projectId: string) => state.assets.get(projectId) ?? [],
    updateProject: (id: string, patch: { timeline?: EditorProject['timeline'] }) => {
      const current = state.projects.get(id)
      if (!current) return null
      const next: EditorProject = {
        ...current,
        timeline: patch.timeline ?? current.timeline,
      }
      state.projects.set(id, next)
      if (patch.timeline) state.updateCalls.push({ id, timeline: patch.timeline })
      return next
    },
  },
}))

vi.mock('../../repositories/aiStudioRepository', () => ({
  aiStudioRepository: {
    listAllRuns: () => [],
    listStoryboardScenes: () => [],
  },
}))

vi.mock('../../repositories/settingsRepository', () => ({
  settingsRepository: {
    get: () => ({
      codexModel: 'gpt-5-codex',
      defaultCodexModel: 'gpt-5-codex',
      defaultAntigravityModel: 'gemini-3-pro',
      defaultClaudeModel: 'opus',
    }),
  },
}))

import {
  EditorAiDirectorService,
  upgradeProjectFrameImagesToVideos,
} from './EditorAiDirectorService'

function seedEditorProject(): EditorProject {
  const project: EditorProject = {
    id: 'ed-proj-1',
    name: 'Noite de Natal',
    timeline: {
      aspect: '16:9',
      fps: 30,
      tracks: [
        { id: 't-vocal', kind: 'video', name: 'Cantor', muted: false, locked: false, hidden: false },
        { id: 't-broll', kind: 'video', name: 'B-Roll', muted: false, locked: false, hidden: false },
        { id: 't-audio', kind: 'audio', name: 'Música Master', muted: false, locked: true, hidden: false },
      ],
      clips: [
        {
          id: 'c-v01',
          trackId: 't-vocal',
          assetId: 'a-img-v01',
          role: 'media',
          start: 0,
          inPoint: 0,
          outPoint: 6,
          sourceDuration: null,
          volume: 0,
          muted: true,
          locked: false,
          fadeIn: 0,
          fadeOut: 0,
          scale: 1,
          opacity: 1,
          fit: 'contain',
          effects: [],
          effectId: null,
          text: null,
          transitionOut: null,
          animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
        },
        {
          id: 'c-b01',
          trackId: 't-broll',
          assetId: 'a-img-b01',
          role: 'media',
          start: 6,
          inPoint: 0,
          outPoint: 5,
          sourceDuration: null,
          volume: 0,
          muted: true,
          locked: false,
          fadeIn: 0,
          fadeOut: 0,
          scale: 1,
          opacity: 1,
          fit: 'contain',
          effects: [],
          effectId: null,
          text: null,
          transitionOut: null,
          animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
        },
      ],
      watermarks: [],
    },
    musicProjectId: null,
    musicTrackId: null,
    channelId: null,
    duration: 11,
    lastExportPath: null,
    createdAt: '2026-12-02T20:00:00.000Z',
    updatedAt: '2026-12-02T20:00:00.000Z',
  }

  const assets: EditorAsset[] = [
    {
      id: 'a-img-v01',
      projectId: 'ed-proj-1',
      name: 'V01 (Frame Real v1)',
      kind: 'image',
      sourcePath: 'C:/proj/V01_frame.png',
      proxyPath: null,
      proxyStatus: 'none',
      thumbsPath: null,
      thumbsCount: 0,
      thumbsTileWidth: 0,
      waveformPath: null,
      duration: 6,
      width: 1280,
      height: 720,
      fps: 24,
      hasAudio: false,
      origin: 'file',
      createdAt: '2026-12-02T20:00:00.000Z',
      available: true,
    },
    {
      id: 'a-img-b01',
      projectId: 'ed-proj-1',
      name: 'B01 (Frame Real v1)',
      kind: 'image',
      sourcePath: 'C:/proj/B01_frame.png',
      proxyPath: null,
      proxyStatus: 'none',
      thumbsPath: null,
      thumbsCount: 0,
      thumbsTileWidth: 0,
      waveformPath: null,
      duration: 5,
      width: 1280,
      height: 720,
      fps: 24,
      hasAudio: false,
      origin: 'file',
      createdAt: '2026-12-02T20:00:00.000Z',
      available: true,
    },
    {
      id: 'a-vid-v01',
      projectId: 'ed-proj-1',
      name: 'V01 (Performance v1)',
      kind: 'video',
      sourcePath: 'C:/proj/V01_perf.mp4',
      proxyPath: null,
      proxyStatus: 'none',
      thumbsPath: null,
      thumbsCount: 0,
      thumbsTileWidth: 0,
      waveformPath: null,
      duration: 10,
      width: 1280,
      height: 720,
      fps: 24,
      hasAudio: true,
      origin: 'lipsync',
      createdAt: '2026-12-02T20:05:00.000Z',
      available: true,
    },
    {
      id: 'a-vid-b01',
      projectId: 'ed-proj-1',
      name: 'B01 (broll_video v1)',
      kind: 'video',
      sourcePath: 'C:/proj/B01_broll.mp4',
      proxyPath: null,
      proxyStatus: 'none',
      thumbsPath: null,
      thumbsCount: 0,
      thumbsTileWidth: 0,
      waveformPath: null,
      duration: 8,
      width: 1280,
      height: 720,
      fps: 24,
      hasAudio: false,
      origin: 'file',
      createdAt: '2026-12-02T20:05:00.000Z',
      available: true,
    },
  ]

  state.projects.set(project.id, project)
  state.assets.set(project.id, assets)
  return project
}

describe('EditorAiDirectorService + troca automática ao abrir projeto', () => {
  beforeEach(() => {
    state.projects.clear()
    state.assets.clear()
    state.updateCalls.length = 0
    seedEditorProject()
  })

  it('upgradeProjectFrameImagesToVideos troca imagens provisórias por vídeos e persiste no projeto', () => {
    const res = upgradeProjectFrameImagesToVideos('ed-proj-1', { persist: true })
    expect(res).not.toBeNull()
    expect(res!.upgradedCount).toBe(2)
    expect(state.updateCalls).toHaveLength(1)
    const saved = state.projects.get('ed-proj-1')!
    expect(saved.timeline.clips.find((c) => c.id === 'c-v01')!.assetId).toBe('a-vid-v01')
    expect(saved.timeline.clips.find((c) => c.id === 'c-b01')!.assetId).toBe('a-vid-b01')
  })

  it('bloqueia troca silenciosa quando Claude escolhido está offline (mesmo com Codex e Antigravity conectados)', async () => {
    const claudeOffline = { ...createEmptyClaudeStatus('auto'), connected: false, authState: 'not_authenticated' as const, message: 'Claude sem login' }
    const codexPrompt = vi.fn()
    const agyPrompt = vi.fn()

    const service = new EditorAiDirectorService({
      claudeService: {
        getStatus: () => claudeOffline,
        healthCheck: vi.fn(async () => claudeOffline),
        runAuthorizedPrompt: vi.fn(),
      },
      codexService: {
        getStatus: () => ({ connected: true, authenticated: true, authState: 'connected', message: 'Pronto', lastCheckedAt: '' }),
        runChatPrompt: codexPrompt,
      },
      antigravityService: {
        getStatus: () => ({ connected: true, authenticated: true, authState: 'connected', version: '1.0', runtimePath: 'agy', message: 'Pronto', lastCheckedAt: '' }),
        runMediaStructuredPrompt: agyPrompt,
      },
    })

    const res = await service.run({
      projectId: 'ed-proj-1',
      provider: 'claude',
      autonomyMode: 'autonomous_direction',
      preset: 'auto_polish',
      instruction: 'Editar',
    })

    expect(res.ok).toBe(false)
    expect(res.silentSwitchBlocked).toBe(true)
    expect(res.providerUsed).toBeNull()
    expect(codexPrompt).not.toHaveBeenCalled()
    expect(agyPrompt).not.toHaveBeenCalled()
  })

  it('executa edição com Claude explicitamente autorizado, preserva nota não-financeira de Claude Pro e aplica plano', async () => {
    const claudeOnline = {
      ...createEmptyClaudeStatus('auto'),
      connected: true,
      authenticated: true,
      authState: 'connected' as const,
      activeModality: 'claude_cli' as const,
    }
    const runAuthorizedPrompt = vi.fn(async () => ({
      text: JSON.stringify({
        summary: 'Imagens substituídas e estética cinematográfica aplicada pelo Claude.',
        editorialNotes: ['Fades suaves no B-roll B01.'],
        operations: [
          { type: 'upgrade_images_to_videos', reason: 'Usar vídeos reais.' },
          { type: 'set_global_effect', effectId: 'cinematic', reason: 'Visual cinema.' },
          { type: 'set_fades', clipId: 'c-b01', fadeIn: 0.35, fadeOut: 0.35, reason: 'Entrada suave.' },
        ],
      }),
      modality: 'claude_cli' as const,
      requestedModel: 'opus',
      canonicalModel: 'claude-opus-5-5',
      costNote: 'Execução via Claude Pro (estimativa equivalente de API US$ 0,04 — incluída na assinatura, não representa cobrança extra).',
    }))

    const service = new EditorAiDirectorService({
      claudeService: {
        getStatus: () => claudeOnline,
        healthCheck: vi.fn(async () => claudeOnline),
        runAuthorizedPrompt,
      },
    })

    const res = await service.run({
      projectId: 'ed-proj-1',
      provider: 'claude',
      autonomyMode: 'autonomous_direction',
      preset: 'auto_polish',
      instruction: 'Deixar cinematográfico',
      model: 'opus',
      applyImmediately: true,
    })

    expect(runAuthorizedPrompt).toHaveBeenCalledWith(
      expect.objectContaining({
        explicitUserAuthorization: true,
        model: 'opus',
      }),
    )
    expect(res.ok).toBe(true)
    expect(res.providerUsed).toBe('claude')
    expect(res.canonicalModel).toBe('claude-opus-5-5')
    expect(res.costNote).toContain('incluída na assinatura')
    expect(res.upgradedImagesCount).toBe(2)
    expect(res.appliedToProject).toBe(true)
    expect(res.nextTimeline!.clips.find((c) => c.id === 'c-v01')!.assetId).toBe('a-vid-v01')
    expect(res.nextTimeline!.clips.find((c) => c.id === 'c-b01')!.fadeIn).toBe(0.35)
    expect(res.nextTimeline!.clips.some((c) => c.role === 'effect' && c.effectId === 'cinematic')).toBe(true)
  })

  it('suporta Codex e Antigravity em modo assistido (retorna preview sem gravar no banco antes de confirmar)', async () => {
    const service = new EditorAiDirectorService({
      codexService: {
        getStatus: () => ({ connected: true, authenticated: true, authState: 'connected', message: 'Pronto', lastCheckedAt: '' }),
        runChatPrompt: vi.fn(async () =>
          '```json\n{"summary":"Plano Codex","editorialNotes":[],"operations":[{"type":"set_transition","clipId":"c-v01","transitionId":"dissolve","duration":0.45,"reason":"Dissolve suave"}]}\n```',
        ),
      },
      antigravityService: {
        getStatus: () => ({ connected: true, authenticated: true, authState: 'connected', version: '1.0', runtimePath: 'agy', message: 'Pronto', lastCheckedAt: '' }),
        runMediaStructuredPrompt: vi.fn(async () => ({
          summary: 'Plano Antigravity',
          editorialNotes: ['Ritmo ágil'],
          operations: [
            { type: 'set_clip_animation', clipId: 'c-b01', kind: 'in', animationId: 'in-fade', reason: 'Fade-in limpo' },
          ],
        })),
      },
    })

    const codexRes = await service.run({
      projectId: 'ed-proj-1',
      provider: 'codex',
      autonomyMode: 'assisted',
      preset: 'cinematic_rhythm',
      instruction: 'Ajustar transições',
      applyImmediately: false,
    })
    expect(codexRes.ok).toBe(true)
    expect(codexRes.providerUsed).toBe('codex')
    expect(codexRes.appliedToProject).toBe(false)
    expect(state.updateCalls).toHaveLength(0)
    expect(codexRes.upgradedImagesCount).toBe(2) // garante upgrade mesmo quando o plano omitiu explicitamente!
    expect(codexRes.nextTimeline!.clips.find((c) => c.id === 'c-v01')!.transitionOut?.id).toBe('dissolve')

    const agyRes = await service.run({
      projectId: 'ed-proj-1',
      provider: 'antigravity',
      autonomyMode: 'assisted',
      preset: 'dynamic_music_video',
      instruction: 'Animação leve',
      applyImmediately: false,
    })
    expect(agyRes.ok).toBe(true)
    expect(agyRes.providerUsed).toBe('antigravity')
    expect(agyRes.appliedToProject).toBe(false)
    expect(agyRes.nextTimeline!.clips.find((c) => c.id === 'c-b01')!.animation.inId).toBe('in-fade')
  })

  it('sanitiza segredos/emails em mensagens de erro do provedor', async () => {
    const claudeOnline = {
      ...createEmptyClaudeStatus('auto'),
      connected: true,
      authenticated: true,
      authState: 'connected' as const,
      activeModality: 'claude_cli' as const,
    }
    const service = new EditorAiDirectorService({
      claudeService: {
        getStatus: () => claudeOnline,
        healthCheck: vi.fn(async () => claudeOnline),
        runAuthorizedPrompt: vi.fn(async () => {
          throw new Error('Falha com chave sk-ant-api03-SECRET123456 para usuario@exemplo.com')
        }),
      },
    })

    const res = await service.run({
      projectId: 'ed-proj-1',
      provider: 'claude',
      autonomyMode: 'autonomous_direction',
      preset: 'auto_polish',
      instruction: 'Testar erro',
    })

    expect(res.ok).toBe(false)
    expect(res.error).not.toContain('sk-ant-api03')
    expect(res.error).not.toContain('usuario@exemplo.com')
    expect(res.error).toContain('[REDACTED]')
  })

  it('aguarda healthCheck quando Codex ou Antigravity estão em initializing e executa sem depender do Claude', async () => {
    const claudeOffline = { ...createEmptyClaudeStatus('auto'), connected: false, authState: 'not_authenticated' as const, message: 'Claude offline' }
    let codexReady = false
    let agyReady = false

    const codexHealthCheck = vi.fn(async () => {
      codexReady = true
      return { connected: true, authenticated: true, authState: 'connected' as const, message: 'Codex conectado', lastCheckedAt: '' }
    })
    const agyHealthCheck = vi.fn(async () => {
      agyReady = true
      return { connected: true, authenticated: true, authState: 'connected' as const, version: '1.0', runtimePath: 'agy', message: 'Antigravity conectado', lastCheckedAt: '' }
    })
    const codexRunChatPrompt = vi.fn(async () =>
      JSON.stringify({
        summary: 'Ajuste autônomo via Codex',
        editorialNotes: ['Fades aplicados'],
        operations: [{ type: 'set_fades', clipId: 'c-b01', fadeIn: 0.4, fadeOut: 0.4, reason: 'Suavizar B-roll' }],
      }),
    )
    const agyRunStructured = vi.fn(async () => ({
      summary: 'Ajuste autônomo via Antigravity',
      editorialNotes: ['Transição aplicada'],
      operations: [{ type: 'set_transition', clipId: 'c-v01', transitionId: 'fade', duration: 0.5, reason: 'Corte musical' }],
    }))

    const service = new EditorAiDirectorService({
      claudeService: {
        getStatus: () => claudeOffline,
        healthCheck: vi.fn(async () => claudeOffline),
        runAuthorizedPrompt: vi.fn(),
      },
      codexService: {
        getStatus: () =>
          codexReady
            ? { connected: true, authenticated: true, authState: 'connected', message: 'Codex conectado', lastCheckedAt: '' }
            : { connected: false, authenticated: false, authState: 'initializing', message: 'Verificando Codex...', lastCheckedAt: '' },
        healthCheck: codexHealthCheck,
        runChatPrompt: codexRunChatPrompt,
      },
      antigravityService: {
        getStatus: () =>
          agyReady
            ? { connected: true, authenticated: true, authState: 'connected', version: '1.0', runtimePath: 'agy', message: 'Antigravity conectado', lastCheckedAt: '' }
            : { connected: false, authenticated: false, authState: 'initializing', version: null, runtimePath: null, message: 'Verificando Antigravity...', lastCheckedAt: '' },
        healthCheck: agyHealthCheck,
        runMediaStructuredPrompt: agyRunStructured,
      },
    })

    const codexRes = await service.run({
      projectId: 'ed-proj-1',
      provider: 'codex',
      autonomyMode: 'autonomous_direction',
      preset: 'cinematic_rhythm',
      instruction: 'Aplicar fades',
    })
    expect(codexHealthCheck).toHaveBeenCalledTimes(1)
    expect(codexRunChatPrompt).toHaveBeenCalledWith(
      expect.any(String),
      undefined,
      undefined,
      { model: null },
    )
    expect(codexRes.ok).toBe(true)
    expect(codexRes.providerUsed).toBe('codex')
    expect(codexRes.modelUsed).toBe('gpt-5-codex')
    expect(codexRes.appliedToProject).toBe(true)
    expect(codexRes.nextTimeline!.clips.find((c) => c.id === 'c-b01')!.fadeIn).toBe(0.4)

    const agyRes = await service.run({
      projectId: 'ed-proj-1',
      provider: 'antigravity',
      autonomyMode: 'autonomous_direction',
      preset: 'dynamic_music_video',
      instruction: 'Adicionar transição musical',
    })
    expect(agyHealthCheck).toHaveBeenCalledTimes(1)
    expect(agyRunStructured).toHaveBeenCalledWith(
      expect.objectContaining({
        model: null,
        timeoutMs: 180_000,
        printTimeout: '3m',
      }),
    )
    expect(agyRes.ok).toBe(true)
    expect(agyRes.providerUsed).toBe('antigravity')
    expect(agyRes.modelUsed).toBe('gemini-3-pro')
    expect(agyRes.appliedToProject).toBe(true)
    expect(agyRes.nextTimeline!.clips.find((c) => c.id === 'c-v01')!.transitionOut?.id).toBe('fade')
    expect(state.updateCalls).toHaveLength(2)
  })

  it('bloqueia troca silenciosa quando Antigravity ou Codex escolhido está offline (mesmo com Claude conectado)', async () => {
    const claudeOnline = {
      ...createEmptyClaudeStatus('auto'),
      connected: true,
      authenticated: true,
      authState: 'connected' as const,
      activeModality: 'claude_cli' as const,
    }
    const claudePrompt = vi.fn()

    const service = new EditorAiDirectorService({
      claudeService: {
        getStatus: () => claudeOnline,
        healthCheck: vi.fn(async () => claudeOnline),
        runAuthorizedPrompt: claudePrompt,
      },
      codexService: {
        getStatus: () => ({ connected: false, authenticated: false, authState: 'not_authenticated', message: 'Codex desconectado', lastCheckedAt: '' }),
        runChatPrompt: vi.fn(),
      },
      antigravityService: {
        getStatus: () => ({ connected: false, authenticated: false, authState: 'not_authenticated', version: null, runtimePath: null, message: 'Antigravity desconectado', lastCheckedAt: '' }),
        runMediaStructuredPrompt: vi.fn(),
      },
    })

    const agyBlocked = await service.run({
      projectId: 'ed-proj-1',
      provider: 'antigravity',
      autonomyMode: 'assisted',
      preset: 'auto_polish',
      instruction: 'Editar',
    })
    expect(agyBlocked.ok).toBe(false)
    expect(agyBlocked.silentSwitchBlocked).toBe(true)
    expect(agyBlocked.providerUsed).toBeNull()

    const codexBlocked = await service.run({
      projectId: 'ed-proj-1',
      provider: 'codex',
      autonomyMode: 'assisted',
      preset: 'auto_polish',
      instruction: 'Editar',
    })
    expect(codexBlocked.ok).toBe(false)
    expect(codexBlocked.silentSwitchBlocked).toBe(true)
    expect(codexBlocked.providerUsed).toBeNull()
    expect(claudePrompt).not.toHaveBeenCalled()
  })

  it('buildEditorAiDirectorPrompt gera JSON compacto para timelines longas (60 clipes) sem estourar CLI no Windows', () => {
    const base = state.projects.get('ed-proj-1')!
    const assets: EditorAsset[] = []
    const clips = Array.from({ length: 60 }, (_, index) => {
      const id = `clip-${String(index + 1).padStart(2, '0')}`
      const assetId = `asset-${index + 1}`
      assets.push({
        id: assetId,
        projectId: base.id,
        name: `C${String(index + 1).padStart(2, '0')} (broll_video v1)`,
        kind: 'video',
        sourcePath: `C:/proj/${id}.mp4`,
        proxyPath: null,
        proxyStatus: 'none',
        thumbsPath: null,
        thumbsCount: 0,
        thumbsTileWidth: 0,
        waveformPath: null,
        duration: 4,
        width: 1280,
        height: 720,
        fps: 24,
        hasAudio: false,
        origin: 'file',
        createdAt: '2026-12-02T20:00:00.000Z',
        available: true,
      })
      return {
        id,
        trackId: 't-broll',
        assetId,
        role: 'media' as const,
        start: index * 4,
        inPoint: 0,
        outPoint: 4,
        sourceDuration: 4,
        volume: 0,
        muted: true,
        locked: false,
        fadeIn: 0,
        fadeOut: 0,
        scale: 1,
        opacity: 1,
        fit: 'contain' as const,
        effects: [],
        effectId: null,
        text: null,
        transitionOut: null,
        animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
      }
    })

    const prompt = buildEditorAiDirectorPrompt({
      projectName: 'Clipe Completo 60 Cenas',
      timeline: { ...base.timeline, clips },
      assets,
      preset: 'auto_polish',
      instruction: 'Polir montagem musical',
      autonomyMode: 'assisted',
    })

    expect(prompt.length).toBeLessThan(18_000)
    expect(prompt).toContain('"clipId":"clip-01"')
    expect(prompt).toContain('"clipId":"clip-60"')
    expect(prompt).not.toContain('"locked":false')
    expect(prompt).not.toContain('"effects":[]')
  })
})
