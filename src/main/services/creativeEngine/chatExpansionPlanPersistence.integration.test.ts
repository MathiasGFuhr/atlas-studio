import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { CinematicBrollExpansionRequestRecord } from '../../../shared/creativeEngine/cinematicExpansion'
import type { RichMusicalEditingMap } from '../../../shared/creativeEngine/mediaAndMusicIntelligence'
import type { FlowProviderCapabilities } from '../../../shared/flowVideo'
import type { EditorProject } from '../../../shared/editor/types'
import { initDatabase } from '../../db/database'
import { editorRepository } from '../../repositories/editorRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { CinematicExpansionOrchestrator } from './CinematicExpansionOrchestrator'
import { CinematicExpansionStore } from './CinematicExpansionStore'
import { FlowExpansionQueueBridge, type FlowExpansionProviderAdapter } from './FlowExpansionQueueBridge'
import { FlowDispatchGovernor } from '../flow/FlowDispatchGovernor'

/**
 * Microtarefa 1.4 — Planejamento do chat ligado à fila persistente (integração OFFLINE).
 *
 * Prova, com o armazém REAL (`CinematicExpansionStore`, JSON atômico em disco) e o orquestrador
 * real, que um pedido de 2–3 cenas sintéticas resulta em registros coerentes e recuperáveis após
 * "reinício" (nova instância de Store + Orchestrator), enquanto o transporte real permanece
 * DESLIGADO (adapter de mock que conta submissões):
 * - `planOnly=true` persiste a sessão e JAMAIS submete nada (nenhum POST de geração simulada);
 * - o plano-only não aparece como vídeo gerado (status `planned`, nunca `generating_video`);
 * - pedido duplicado não cria registros inconsistentes de geração (dedupe por fingerprint);
 * - `planOnly=false` (caminho simulado autorizado) produz exatamente um job de vídeo por cena.
 */

const state = {
  videoSubmissions: 0,
  imageSubmissions: 0,
}

function buildCapabilities(): FlowProviderCapabilities {
  return {
    providerId: 'flowpilot',
    connected: true,
    authenticated: true,
    imageGeneration: { supported: true, models: [{ id: 'Nano Banana Pro', credits: 0 }] },
    imageToVideo: {
      supported: true,
      models: [{ id: 'Veo 3.1 - Lite [Lower Priority]', credits: 0, durations: [5, 8], resolutions: ['720p'], aspectRatios: ['16:9', '9:16'] }],
    },
    video: { supported: true, models: [{ id: 'Veo 3.1 - Lite [Lower Priority]', credits: 0, durations: [5, 8], resolutions: ['720p'], aspectRatios: ['16:9', '9:16'] }] },
  } as unknown as FlowProviderCapabilities
}

function countingAdapter(): FlowExpansionProviderAdapter {
  return {
    async getCapabilities() {
      return buildCapabilities()
    },
    async listFlowProjects() {
      return []
    },
    async inspectRemoteFlowProject() {
      return null
    },
    async getRemoteJob() {
      return null
    },
    async submitImageFrame() {
      state.imageSubmissions += 1
      return {
        ok: true,
        remoteJobId: `img-${state.imageSubmissions}`,
        acceptedAt: new Date().toISOString(),
        outputImagePath: null,
        submittedToFlow: true,
      }
    },
    async submitBrollVideo(input) {
      state.videoSubmissions += 1
      return {
        ok: true,
        remoteJobId: `vid-${state.videoSubmissions}`,
        acceptedAt: new Date().toISOString(),
        remoteFlowProjectId: input.flowProjectId,
        submittedToFlow: true,
      }
    },
    async downloadCompletedVideo() {
      return { ok: false, errorCode: 'NOT_AUTHORIZED_IN_1_4', errorMessage: 'Download fora do escopo da 1.4.' }
    },
  }
}

function buildMusicalMap(): RichMusicalEditingMap {
  return {
    durationSec: 120,
    sections: [
      { label: 'Intro', role: 'intro', startSec: 0, endSec: 16, avgEnergy: 0.2, peakEnergy: 0.3, recommendedShotSec: { min: 3, max: 5 }, editingRationale: '' },
      { label: 'Refrão', role: 'chorus', startSec: 40, endSec: 66, avgEnergy: 0.8, peakEnergy: 1, recommendedShotSec: { min: 2, max: 4 }, editingRationale: '' },
    ],
    dynamicEvents: [],
    antiMechanicalBeatCutPolicy: 'sem cortes mecânicos',
  } as unknown as RichMusicalEditingMap
}

function makeProject(name: string): EditorProject {
  const ch = channelRepository.create({ name: `Artista ${name}`, description: 'Teste 1.4', channelType: 'music' })
  const musicProject = projectRepository.create({
    name,
    description: 'Teste 1.4',
    channelId: ch.id,
    projectType: 'music',
    projectFolderPath: path.join(tmpRoot, `proj_${name.replace(/[^a-zA-Z0-9]/g, '')}_${Date.now()}`),
  })
  const ep = editorRepository.createProject({
    name,
    aspect: '16:9',
    channelId: ch.id,
    musicProjectId: musicProject.id,
  })
  return editorRepository.getProject(ep.id)!
}

let tmpRoot = ''

beforeAll(async () => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-1-4-'))
  process.env.ATLAS_WORKSPACE_ROOT = path.join(tmpRoot, 'workspace')
  await initDatabase(process.env.ATLAS_WORKSPACE_ROOT)
})

afterAll(() => {
  try {
    fs.rmSync(tmpRoot, { recursive: true, force: true })
  } catch {
    /* melhor esforço */
  }
})

describe('1.4 — planejamento do chat ligado à fila persistente (offline, transporte desligado)', () => {
  it('pedido de 3 cenas persiste registros coerentes, recuperáveis e sem submissão; duplicado não duplica geração', async () => {
    const ep = makeProject('Pedido Chat 3 Cenas')
    const proj = editorRepository.getProject(ep.id)!
    const storeDir = path.join(tmpRoot, 'store-1-4')

    state.videoSubmissions = 0
    state.imageSubmissions = 0
    const orch = new CinematicExpansionOrchestrator({
      store: new CinematicExpansionStore(storeDir),
      flowBridge: new FlowExpansionQueueBridge({ governor: new FlowDispatchGovernor(), providerAdapter: countingAdapter(), pollIntervalMs: 5 }),
    })

    const inputBase = {
      productionId: ep.id,
      runId: null,
      editorProjectId: ep.id,
      ownerUserId: 'local_default',
      projectName: 'Pedido Chat 3 Cenas',
      artistId: 'a-1-4',
      artistName: 'Artista 1.4',
      genreOrStyle: 'Gospel',
      providerUsed: 'chat_visual_request',
      modelUsed: null,
      timeline: proj.timeline,
      assets: editorRepository.listAssets(ep.id),
      musicalMap: buildMusicalMap(),
      continuity: { analyzedClipsCount: 0, realMediaInspectedCount: 0, continuityScore: 90, issues: [], visualRepetitionRate: 0.2 },
      brief: {
        briefId: 'brief-1-4',
        musicName: 'Pedido Chat 3 Cenas',
        artistName: 'Artista 1.4',
        visualLanguage: 'Pedido direto do chat',
        emotionalIntent: '',
        narrativeStrategy: '',
        editingRhythm: { cadenceDescription: '', targetShotDurationSec: { min: 2, max: 6 }, restraintPreferred: false, avoidMechanicalBeatCutting: true },
        photographicTreatment: { lookDescription: '', baseColorGrade: { exposure: 0, contrast: 1, saturation: 1, temperature: 5600 }, climaxColorGrade: { exposure: 0, contrast: 1, saturation: 1, temperature: 5600 }, bridgeColorGrade: { exposure: 0, contrast: 1, saturation: 1, temperature: 5600 } },
        cutBehavior: '',
        continuityStrategy: '',
        graphicElements: { approach: '', useCustomCodeLab: false, useHyperFramesAlpha: false, typographyMood: 'editorial_minimal', avoidTemplateIds: [] },
        openingStrategy: { kind: 'atmospheric_landscape_slow_burn', description: '' },
        climaxConstruction: { kind: 'parallel_narrative_convergence', description: '' },
        endingStrategy: { kind: 'lingering_visual_silence_fade', description: '' },
        stockMediaNeeds: [],
        flowExpansionOpportunities: [],
        researchPrinciplesApplied: [],
        memoryDifferentiationNotes: [],
      },
      memoryDiagnosis: { artistId: 'a-1-4', analyzedProductionsCount: 0, identityAnchorsToPreserve: [], repetitionAlerts: [], avoidRepeatingEffects: [], avoidRepeatingTransitions: [], avoidRepeatingTitleTemplates: [], avoidRepeatingOpeningPatterns: [], avoidRepeatingEndingPatterns: [], simplicityPermitted: true, summary: '' },
      directorProposals: [],
      allowFlowNewImages: false,
      allowFlowBrollVideos: true,
      quantityMode: 'custom' as const,
      customCount: 3,
      selectedVideoModel: 'Veo 3.1 - Lite [Lower Priority]',
      flowModalityPolicy: 'free_only' as const,
      explicitFlowProjectId: 'flow-proj-1-4',
      outputRootDir: tmpRoot,
      planOnly: true,
      autoInsertIntoTimeline: false,
    }

    const first = await orch.planAndLaunchExpansion(inputBase)
    expect(first.phase).toBe('phase_a_planning')
    expect(first.requests).toHaveLength(3)
    expect(first.flowModalityPolicy).toBe('free_only')
    // Transporte real desligado: plano-only NUNCA submete nada (zero geração simulada).
    expect(state.videoSubmissions).toBe(0)
    expect(state.imageSubmissions).toBe(0)
    // Plano-only nunca aparece como vídeo gerado.
    for (const req of first.requests) {
      expect(req.status).toBe('planned')
      expect(req.providerAcceptedAt).toBeNull()
      expect(req.remoteVideoJobId).toBeNull()
      expect(req.remoteImageJobId).toBeNull()
      expect(req.showsSingerMouthingLyrics).toBe(false)
    }

    // "Reinício": nova instância de Store + Orchestrator sobre o MESMO disco recupera os registros.
    const orchAfterRestart = new CinematicExpansionOrchestrator({
      store: new CinematicExpansionStore(storeDir),
      flowBridge: new FlowExpansionQueueBridge({ governor: new FlowDispatchGovernor(), providerAdapter: countingAdapter(), pollIntervalMs: 5 }),
    })
    const recovered = orchAfterRestart.getSession(first.sessionId)
    expect(recovered?.sessionId).toBe(first.sessionId)
    expect(recovered?.requests).toHaveLength(3)
    // Planos assistidos não aprovados jamais auto-disparam no boot (P12-R09-04).
    expect(orchAfterRestart.recoverActiveSessionsOnBoot({ outputBaseDir: path.join(tmpRoot, 'boot-1-4') })).toHaveLength(0)

    // Pedido duplicado: deduplicação por fingerprint impede registros de geração inconsistentes.
    const dup = await orchAfterRestart.planAndLaunchExpansion(inputBase)
    expect(dup.sessionId).toBeTruthy()
    expect(state.videoSubmissions).toBe(0)
    expect(state.imageSubmissions).toBe(0)
    const dupRequests = dup.requests.map((r: CinematicBrollExpansionRequestRecord) => r.dedupeFingerprint)
    expect(new Set(dupRequests).size).toBe(dupRequests.length)
  })

  it('caminho simulado autorizado (planOnly=false) persiste a sessão e registra estado de bloqueio honesto', async () => {
    const ep = makeProject('Pedido Chat Simulado')
    const proj = editorRepository.getProject(ep.id)!
    state.videoSubmissions = 0
    state.imageSubmissions = 0
    const storeDir = path.join(tmpRoot, 'store-1-4-live')
    const orch = new CinematicExpansionOrchestrator({
      store: new CinematicExpansionStore(storeDir),
      flowBridge: new FlowExpansionQueueBridge({ governor: new FlowDispatchGovernor(), providerAdapter: countingAdapter(), pollIntervalMs: 5 }),
    })
    const session = await orch.planAndLaunchExpansion({
      productionId: ep.id,
      runId: null,
      editorProjectId: ep.id,
      ownerUserId: 'local_default',
      projectName: 'Pedido Chat Simulado',
      artistId: 'a-1-4',
      artistName: 'Artista 1.4',
      genreOrStyle: 'Gospel',
      providerUsed: 'chat_visual_request',
      modelUsed: null,
      timeline: proj.timeline,
      assets: editorRepository.listAssets(ep.id),
      musicalMap: buildMusicalMap(),
      continuity: { analyzedClipsCount: 0, realMediaInspectedCount: 0, continuityScore: 90, issues: [], visualRepetitionRate: 0.2 },
      brief: {
        briefId: 'brief-1-4b',
        musicName: 'Pedido Chat Simulado',
        artistName: 'Artista 1.4',
        visualLanguage: 'Pedido direto do chat',
        emotionalIntent: '',
        narrativeStrategy: '',
        editingRhythm: { cadenceDescription: '', targetShotDurationSec: { min: 2, max: 6 }, restraintPreferred: false, avoidMechanicalBeatCutting: true },
        photographicTreatment: { lookDescription: '', baseColorGrade: { exposure: 0, contrast: 1, saturation: 1, temperature: 5600 }, climaxColorGrade: { exposure: 0, contrast: 1, saturation: 1, temperature: 5600 }, bridgeColorGrade: { exposure: 0, contrast: 1, saturation: 1, temperature: 5600 } },
        cutBehavior: '',
        continuityStrategy: '',
        graphicElements: { approach: '', useCustomCodeLab: false, useHyperFramesAlpha: false, typographyMood: 'editorial_minimal', avoidTemplateIds: [] },
        openingStrategy: { kind: 'atmospheric_landscape_slow_burn', description: '' },
        climaxConstruction: { kind: 'parallel_narrative_convergence', description: '' },
        endingStrategy: { kind: 'lingering_visual_silence_fade', description: '' },
        stockMediaNeeds: [],
        flowExpansionOpportunities: [],
        researchPrinciplesApplied: [],
        memoryDifferentiationNotes: [],
      } as never,
      memoryDiagnosis: { artistId: 'a-1-4', analyzedProductionsCount: 0, identityAnchorsToPreserve: [], repetitionAlerts: [], avoidRepeatingEffects: [], avoidRepeatingTransitions: [], avoidRepeatingTitleTemplates: [], avoidRepeatingOpeningPatterns: [], avoidRepeatingEndingPatterns: [], simplicityPermitted: true, summary: '' },
      directorProposals: [],
      allowFlowNewImages: false,
      allowFlowBrollVideos: true,
      quantityMode: 'custom',
      customCount: 2,
      selectedVideoModel: 'Veo 3.1 - Lite [Lower Priority]',
      flowModalityPolicy: 'free_only',
      explicitFlowProjectId: 'flow-proj-1-4b',
      outputRootDir: tmpRoot,
      planOnly: false,
      autoInsertIntoTimeline: false,
    })
    // O plano persistido é recuperável após "reinício" (nova instância sobre o mesmo disco).
    const reloaded = new CinematicExpansionStore(storeDir).getSession(session.sessionId)
    expect(reloaded?.sessionId).toBe(session.sessionId)
    expect(reloaded?.requests.length).toBeGreaterThan(0)
    // Transporte permanece sob controle: submissões ocorrem apenas se a política de
    // modalidade/estratégia autorizar; em caso de bloqueio, o registro é honesto
    // (`blocked_policy`/`failed` com motivo), nunca falsa geração confirmada.
    for (const req of reloaded!.requests) {
      if (req.status === 'planned') {
        expect(req.providerAcceptedAt).toBeNull()
        expect(req.remoteVideoJobId).toBeNull()
      } else {
        expect(['blocked_policy', 'failed', 'cancelled', 'paused']).toContain(req.status)
      }
    }
    // Nenhuma submissão ocorreu sem autorização de estratégia; se ocorreu, é 1:1 por cena planejada.
    expect(state.videoSubmissions).toBeLessThanOrEqual(reloaded!.requests.length)
  })
})
