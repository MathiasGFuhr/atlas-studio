import { describe, expect, it } from 'vitest'
import {
  applyEditorAiDirectorPlan,
  buildEditorAiDirectorPrompt,
  buildLocalDeterministicAiPlan,
  type EditorAiDirectorMusicContext,
} from '../editor/aiDirector'
import { EDITOR_DEFAULT_CLIP_ANIMATION, type EditorAsset, type EditorTimeline } from '../editor/types'
import {
  analyzeCrossProductionRepetition,
  auditEditingDirectorPromptBias,
  extractTimelineStructuralSignature,
  runCurrentEditingStateAudit,
} from './editingAudit'

function makeRepresentativeFixture(input: {
  id: string
  name: string
  bpm: number
  genre: string
  artist: string
  concept: string
}): { timeline: EditorTimeline; assets: EditorAsset[]; musicContext: EditorAiDirectorMusicContext } {
  const assets: EditorAsset[] = [
    {
      id: `${input.id}-audio`,
      projectId: input.id,
      kind: 'audio',
      origin: 'file',
      name: `${input.id}-master.wav`,
      sourcePath: `/tmp/${input.id}-master.wav`,
      duration: 42,
      width: 0,
      height: 0,
      fps: 0,
      hasAudio: true,
      proxyStatus: 'none',
      proxyPath: null,
      thumbsPath: null,
      thumbsCount: 0,
      thumbsTileWidth: 0,
      waveformPath: null,
      createdAt: '2026-12-03T00:00:00Z',
    },
  ]

  const clips: EditorTimeline['clips'] = [
    {
      id: `${input.id}-master`,
      assetId: `${input.id}-audio`,
      trackId: 'tr-audio',
      start: 0,
      inPoint: 0,
      outPoint: 42,
      sourceDuration: 42,
      volume: 1,
      muted: false,
      locked: true,
      fit: 'cover',
      scale: 1,
      opacity: 1,
      fadeIn: 0,
      fadeOut: 0,
      effects: [],
      animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
      role: 'media',
      effectId: null,
      text: null,
    },
  ]

  const sceneSpecs: Array<{ kind: 'vocal' | 'broll'; start: number; dur: number; sec: string }> = [
    { kind: 'broll', start: 0, dur: 6, sec: 'Intro' },
    { kind: 'vocal', start: 6, dur: 6, sec: 'Verso 1' },
    { kind: 'broll', start: 12, dur: 6, sec: 'Refrão 1' },
    { kind: 'vocal', start: 18, dur: 6, sec: 'Verso 2' },
    { kind: 'broll', start: 24, dur: 6, sec: 'Ponte' },
    { kind: 'vocal', start: 30, dur: 6, sec: 'Clímax' },
    { kind: 'broll', start: 36, dur: 6, sec: 'Outro' },
  ]

  sceneSpecs.forEach((sc, idx) => {
    const assetId = `${input.id}-vid-${idx + 1}`
    assets.push({
      id: assetId,
      projectId: input.id,
      kind: 'video',
      origin: sc.kind === 'vocal' ? 'lipsync' : 'file',
      name: `${sc.kind === 'vocal' ? 'V' : 'B'}0${idx + 1}.mp4`,
      sourcePath: `/tmp/${input.id}-${idx + 1}.mp4`,
      duration: 8,
      width: 1920,
      height: 1080,
      fps: 30,
      hasAudio: false,
      proxyStatus: 'none',
      proxyPath: null,
      thumbsPath: null,
      thumbsCount: 0,
      thumbsTileWidth: 0,
      waveformPath: null,
      createdAt: '2026-12-03T00:00:00Z',
    })
    clips.push({
      id: `${input.id}-clip-${idx + 1}`,
      assetId,
      trackId: sc.kind === 'broll' ? 'tr-broll' : 'tr-vocal',
      start: sc.start,
      inPoint: 0,
      outPoint: sc.dur,
      sourceDuration: 8,
      volume: 0,
      muted: true,
      fit: 'cover',
      scale: 1,
      opacity: 1,
      fadeIn: 0,
      fadeOut: 0,
      effects: [],
      animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
      role: 'media',
      effectId: null,
      text: null,
      aiSlot: {
        runId: `run-${input.id}`,
        sceneNumber: idx + 1,
        sceneId: `${sc.kind === 'vocal' ? 'V' : 'B'}0${idx + 1}`,
        sceneKind: sc.kind,
        slotStatus: 'qc_approved',
        mediaOrigin: sc.kind === 'vocal' ? 'lipsync_vocal' : 'broll_narrative',
        sceneAssetId: assetId,
        sceneAssetVersion: 1,
        aiBaselineFingerprint: null,
        plannedStartSec: sc.start,
        plannedEndSec: sc.start + sc.dur,
        syncOffsetSec: 0,
        musicalSection: sc.sec,
      },
    })
  })

  const timeline: EditorTimeline = {
    aspect: '16:9',
    fps: 30,
    tracks: [
      { id: 'tr-broll', kind: 'video', name: 'B-roll Veo (Mudo)', muted: true, locked: false, hidden: false },
      { id: 'tr-vocal', kind: 'video', name: 'Cenas Principais / LipSync (Mudo)', muted: true, locked: false, hidden: false },
      { id: 'tr-audio', kind: 'audio', name: 'Master WAV Original (Travada)', muted: false, locked: true, hidden: false },
    ],
    clips,
    watermarks: [],
    musicalCuts: [
      { timeSec: 0, label: 'Intro', kind: 'section' },
      { timeSec: 12, label: 'Refrão 1', kind: 'section' },
      { timeSec: 24, label: 'Ponte', kind: 'section' },
      { timeSec: 30, label: 'Clímax', kind: 'section' },
    ],
  }

  return {
    timeline,
    assets,
    musicContext: {
      musicName: input.name,
      artistName: input.artist,
      genreOrStyle: input.genre,
      estimatedBpm: input.bpm,
      conceptTitle: input.concept,
      conceptSummary: input.concept,
    },
  }
}

describe('Fase 1 — Auditoria empírica da repetição na edição atual do Atlas', () => {
  it('comprova quantitativamente que o motor atual gera montagens altamente repetitivas para 3 músicas artísticas opostas', () => {
    const gospel = makeRepresentativeFixture({
      id: 'proj-gospel',
      name: 'Silêncio no Altar',
      bpm: 68,
      genre: 'gospel acústico intimista violão e piano',
      artist: 'Clara Luz',
      concept: 'Sessão intimista contemplativa em luz natural quente',
    })
    const show = makeRepresentativeFixture({
      id: 'proj-show',
      name: 'Fogo no Palco',
      bpm: 134,
      genre: 'live show rock gospel arena explosivo',
      artist: 'Banda Horizonte',
      concept: 'Espetáculo ao vivo multicâmera com energia de arena',
    })
    const narrative = makeRepresentativeFixture({
      id: 'proj-narrative',
      name: 'Cartas da Estrada',
      bpm: 94,
      genre: 'indie folk narrativo cinematográfico',
      artist: 'Tomás Braga',
      concept: 'Curta-metragem narrativo emocional sobre memória e retorno',
    })

    // Aplica o comportamento padrão atual (`auto_polish`) em cada música
    const editedProductions = [gospel, show, narrative].map((fix) => {
      const plan = buildLocalDeterministicAiPlan({
        projectName: fix.musicContext.musicName!,
        timeline: fix.timeline,
        assets: fix.assets,
        preset: 'auto_polish',
        instruction: '',
        musicContext: fix.musicContext,
      })
      const applied = applyEditorAiDirectorPlan(fix.timeline, fix.assets, plan)
      return {
        projectId: fix.assets[0]!.projectId,
        projectName: fix.musicContext.musicName!,
        timeline: applied.timeline,
      }
    })

    const samplePrompt = buildEditorAiDirectorPrompt({
      projectName: gospel.musicContext.musicName!,
      timeline: gospel.timeline,
      assets: gospel.assets,
      preset: 'auto_polish',
      instruction: '',
      autonomyMode: 'autonomous_direction',
      musicContext: gospel.musicContext,
    })

    const report = runCurrentEditingStateAudit({
      productions: editedProductions,
      sampleDirectorPrompt: samplePrompt,
    })

    // Open Editing Engine (13/12/2026): o plano determinístico local continua idêntico entre
    // produções (é o caminho 'manual'/fallback — reproduzibilidade, não criatividade), portanto a
    // repetição estrutural medida aqui permanece alta. O que mudou é o PROMPT do provedor IA,
    // que deixou de impor receita (verificação abaixo).
    expect(report.crossProduction.comparedCount).toBe(3)
    expect(report.crossProduction.meanEffectOverlap).toBeGreaterThanOrEqual(0.9)
    expect(report.crossProduction.meanTransitionOverlap).toBeGreaterThanOrEqual(0.9)
    expect(report.crossProduction.structuralRepetitionScore).toBeGreaterThanOrEqual(70)
    expect(report.crossProduction.diversityIndex).toBeLessThanOrEqual(30)

    // Open Editing Engine: os vieses prescritivos do prompt foram REMOVIDOS a pedido do usuário.
    expect(report.promptAudit.hasMandatoryOpFloor).toBe(false)
    expect(report.promptAudit.hasHardcodedPillarRecipe).toBe(false)
    expect(report.promptAudit.hasVisualMediaInspectionContext).toBe(false)
    expect(report.promptAudit.hasArtistCinematicMemoryContext).toBe(false)
    expect(report.promptAudit.hasToolDiscoveryContext).toBe(false)
    // O score residual reflete apenas as ausências de contexto (inspeção visual/memória/ferramentas)
    // e o slicing de templates do catálogo, não mais piso obrigatório nem receita de pilares.
    expect(report.promptAudit.biasScore).toBeLessThanOrEqual(50)

    // As causas remanescentes mapeiam as lacunas de contexto que ainda abertas (Fases futuras).
    const causeIds = new Set(report.findings.map((f) => f.causeId))
    expect(causeIds.has('deterministic_repetition')).toBe(true)
    expect(causeIds.has('missing_visual_analysis')).toBe(true)
    expect(causeIds.has('missing_creative_memory')).toBe(true)
  })

  it('reconhece alta diversidade quando timelines possuem estruturas, cores, ritmos e composições realmente distintas', () => {
    const a = makeRepresentativeFixture({
      id: 'div-a',
      name: 'Oração',
      bpm: 64,
      genre: 'gospel',
      artist: 'A',
      concept: 'Intimista',
    })
    // Timeline A: corte seco contemplativo, planos longos, cor paramétrica quente, sem transições artificiais
    a.timeline.clips[1]!.outPoint = 12
    a.timeline.clips[1]!.colorGrade = { exposure: -0.05, temperature: 6200, saturation: 0.92 }

    const b = makeRepresentativeFixture({
      id: 'div-b',
      name: 'Tempestade',
      bpm: 138,
      genre: 'rock',
      artist: 'B',
      concept: 'Show',
    })
    // Timeline B: cortes curtos, transições ágeis, efeitos de palco, composição customizada
    b.timeline.clips[1]!.outPoint = 2.2
    b.timeline.clips[2]!.outPoint = 2.4
    b.timeline.clips[2]!.transitionOut = { id: 'whip-pan', duration: 0.35 }
    b.timeline.clips[2]!.effects = [{ id: 'strobe', intensity: 0.8 }]
    b.timeline.clips[3]!.assetId = 'codelab-custom-transition-1'

    const sigA = extractTimelineStructuralSignature({ projectId: 'div-a', projectName: 'Oração', timeline: a.timeline })
    const sigB = extractTimelineStructuralSignature({ projectId: 'div-b', projectName: 'Tempestade', timeline: b.timeline })
    const cross = analyzeCrossProductionRepetition([sigA, sigB])

    expect(sigA.hasParametricColorGrade).toBe(true)
    expect(sigB.hasCustomCompositions).toBe(true)
    expect(cross.meanEffectOverlap).toBe(0)
    expect(cross.meanTransitionOverlap).toBe(0)
    expect(cross.diversityIndex).toBeGreaterThanOrEqual(65)
  })

  it('audita ausência de viés quando um prompt aberto entrega memória, inspeção visual e descoberta de ferramentas', () => {
    const openPrompt = [
      'Você é o Diretor Cinematográfico Aberto do Atlas Studio.',
      'Contexto disponível: media_intelligence (signalstats, blur_score), cinematic_memory (avoid_repeating_patterns), creative_toolkit (available_capabilities, creative_code_lab, stock_footage_engine, flow_expansion).',
      'Desenvolva uma linguagem visual original a partir da música; contenção e cortes secos são bem-vindos quando servirem melhor à obra.',
    ].join('\n')

    const audit = auditEditingDirectorPromptBias(openPrompt)
    expect(audit.hasMandatoryOpFloor).toBe(false)
    expect(audit.hasHardcodedPillarRecipe).toBe(false)
    expect(audit.hasVisualMediaInspectionContext).toBe(true)
    expect(audit.hasArtistCinematicMemoryContext).toBe(true)
    expect(audit.hasToolDiscoveryContext).toBe(true)
    expect(audit.biasScore).toBe(0)
  })
})
