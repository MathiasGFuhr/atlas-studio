import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  MAX_FLOW_EXPANSION_VIDEO_PROMPT_CHARS,
  compactFlowPromptToLimit,
  deriveMusicGroundedExpansionOpportunities,
  summarizeGenreForPrompt,
  summarizePaletteForPrompt,
  validateAndEnrichExpansionPrompt,
} from '../../../shared/creativeEngine/cinematicExpansion'
import {
  MAX_VEO3_SUBMITTED_PROMPT_CHARS,
  applyGlobalVeo3RealismPolicy,
  detectJustifiedNaturalPhenomena,
  enforceVeo3PromptBudget,
} from '../../../shared/aiStudio/photographicRealismPolicy'
import { transformFlowPilotModuleSource } from '../aiStudio/flowPilotSelectorCompatHooks'
import { extractFlowProjectIdFromDto } from '../flow/video/FlowPilotHttpProvider'
import { classifyFlowError } from '../flow/flowErrorTaxonomy'

describe('Regressão — Prompts de Expansão Flow, Realismo e Liveness FlowPilot', () => {
  it('compacta gênero Suno longo e paleta PT-BR gigante evitando explosão (>3.000 chars) e vazamento de tatuagem em cenas sem cantor', () => {
    const hugeGenre =
      'Gospel, upbeat 112 BPM swing with bouncy upright bass and swinging piano; prominent sleigh bells and jingle bells throughout, glockenspiel, celesta, tubular bells, bright brass, handclaps, tambourine, light Brazilian percussion, snowy cinematic strings in the bridge, key change in the final chorus; energetic soulful male rich tenor with baritone warmth, all-male call-and-response choir; polished studio production · ai_decides'
    const hugePortuguesePalette =
      'Concreto cru aparente fosco em cinza-cimento médio com marcas sutis de fôrma arquitetônica · Madeira escura envelhecida (cumaru/imbuia fosca) nas pérgolas, pórtico do sino e patamar da banda · Latão escovado fosco e bronze envelhecido nas grandes estrelas geométricas vazadas e no sino suspenso · Vidro âmbar e filamento de tungstênio quente (3000K) nas cortinas de luzes natalinas contemporâneas · Chiaroscuro Arquitetônico Noturno em contraste quente/frio: luz prática e chave em âmbar quente (2800K–3000K) proveniente das cortinas de lâmpadas filamento, das estrelas vazadas de latão e de recortes laterais suaves que modelam o rosto de Daniel e as texturas de madeira e concreto, contraposta ao preenchimento ambiente noturno azul-ardósia (5600K) do céu aberto e ao bokeh distante das janelas iluminadas da cidade.'
    const artistRules = [
      'Preserve official visual identity of artist "Daniel de Jesus"',
      'Never mirror tattoo (Tatuagem permanente de cruz preta discreta no lado anatômico esquerdo do pescoço (NUNCA espelhar o quadro e manter gola afastada quando o pescoço estiver visível). at Lado esquerdo do pescoço left)',
    ]

    expect(summarizeGenreForPrompt(hugeGenre).length).toBeLessThanOrEqual(90)
    expect(summarizeGenreForPrompt(hugeGenre)).not.toMatch(/snowy cinematic strings/i)
    expect(summarizePaletteForPrompt(hugePortuguesePalette).length).toBeLessThanOrEqual(180)

    const opportunities = deriveMusicGroundedExpansionOpportunities({
      targetCount: 9,
      projectName: 'Festa no Céu · AI Studio Revisão',
      artistName: 'Daniel de Jesus',
      genreOrStyle: hugeGenre,
      lyricsSummary:
        '[Intro - Sleigh Bells, Glockenspiel, Tubular Bells, Male Voice Whispering]\nSão os sinos anunciando a noite de paz\nHoje tem festa no Céu e luz nas janelas da cidade',
      conceptSummary:
        'Realismo noturno de verão brasileiro. Nada de neve, renas, partículas digitais ou brilho decorativo.',
      visualPalette: hugePortuguesePalette,
      stageMapSummary: 'Pérgola de madeira escura ao centro com sino de bronze à esquerda e banda em semicírculo.',
      timeline: {
        version: 1,
        fps: 24,
        width: 1920,
        height: 1080,
        tracks: [],
        clips: [],
      },
      musicalMap: {
        durationSec: 180,
        bpm: 112,
        sections: [
          { label: 'Introdução', role: 'intro', startSec: 0, endSec: 20, energy: 0.3 },
          { label: 'Verso 1', role: 'verse', startSec: 20, endSec: 55, energy: 0.55 },
          { label: 'Refrão 1', role: 'chorus', startSec: 55, endSec: 95, energy: 0.9 },
          { label: 'Ponte', role: 'bridge', startSec: 95, endSec: 130, energy: 0.6 },
          { label: 'Clímax', role: 'climax', startSec: 130, endSec: 165, energy: 0.95 },
          { label: 'Encerramento', role: 'outro', startSec: 165, endSec: 180, energy: 0.25 },
        ],
        beatsSec: [],
        peaksSec: [],
        lyricsPhrases: [],
      },
      continuity: {
        analyzedAt: new Date().toISOString(),
        totalVideoClips: 0,
        inspectedCount: 0,
        averageLuma: 120,
        averageSharpness: 80,
        issues: [],
      },
      brief: {
        directionTitle: 'Noite Brasileira',
        visualLanguage: 'Realismo noturno de verão brasileiro. Nada de neve, renas ou partículas digitais.',
        narrativeStrategy: 'Contraste quente/frio entre céu azul-ardósia e luz prática âmbar.',
        emotionalIntent: 'Acolhida e esperança.',
        openingStrategy: { style: 'atmospheric_establishing', description: 'Abertura limpa' },
        climaxConstruction: { style: 'parallel_narrative_convergence', description: 'Convergência' },
        endingStrategy: { style: 'quiet_resolution', description: 'Fechamento sereno' },
        photographicTreatment: {
          lookName: 'Narrative 35mm Filmic',
          lookDescription: '35mm anamorphic warm amber vs slate-blue twilight',
          baseColorGrade: null,
        },
        graphicElements: {
          typographyMood: 'editorial_minimal',
          useCustomCodeLab: false,
          useHyperFramesAlpha: false,
        },
      },
      memoryDiagnosis: {
        artistId: 'ch-daniel',
        priorProductionsCount: 2,
        repeatedOpeningPatterns: [],
        repeatedEndingPatterns: [],
        avoidRepeatingOpeningPatterns: [],
        avoidRepeatingEndingPatterns: [],
        recommendedNoveltyFocus: [],
      },
    })

    expect(opportunities.length).toBeGreaterThanOrEqual(6)

    for (const opp of opportunities) {
      const checked = validateAndEnrichExpansionPrompt({
        videoPrompt: opp.videoPrompt,
        imagePrompt: opp.imagePrompt,
        category: opp.category,
        visualPalette: hugePortuguesePalette,
        artistRules,
        stageMapSummary: 'Pérgola central com sino suspenso à esquerda.',
        preserveStageMap: opp.preserveStageMap,
        requiresIdentityContinuity: Boolean(opp.requiresIdentityContinuity),
        generationStrategy: opp.requiresIdentityContinuity ? 'image_to_video_existing_ref' : 'text_to_video',
      })

      expect(checked.valid).toBe(true)
      expect(checked.enrichedVideoPrompt.length).toBeLessThanOrEqual(MAX_FLOW_EXPANSION_VIDEO_PROMPT_CHARS)
      if (!opp.requiresIdentityContinuity) {
        expect(checked.enrichedVideoPrompt).not.toMatch(/Never mirror tattoo|Tatuagem permanente/i)
      }

      const finalVeo = applyGlobalVeo3RealismPolicy({
        prompt: checked.enrichedVideoPrompt,
        artisticContext: 'Realismo noturno de verão brasileiro. Nada de neve, renas, partículas digitais.',
      })
      expect(finalVeo.prompt.length).toBeLessThanOrEqual(MAX_VEO3_SUBMITTED_PROMPT_CHARS)
      expect(finalVeo.justifiedPhenomena).not.toContain('winter_snow')
      expect(finalVeo.prompt).not.toMatch(/natural winter snowfall/i)
    }
  })

  it('nunca dispara winter_snow por metáfora musical "snowy cinematic strings" nem quando há "Nada de neve"', () => {
    const phenomenaMusicalTag = detectJustifiedNaturalPhenomena({
      prompt: 'Cinematic night terrace shot for a Gospel track with snowy cinematic strings in the bridge.',
      artisticContext: 'Realismo noturno de verão brasileiro.',
    })
    expect(phenomenaMusicalTag).not.toContain('winter_snow')

    const phenomenaForbidden = detectJustifiedNaturalPhenomena({
      prompt: 'Night street scene with warm amber tungsten lights.',
      artisticContext: 'Nada de neve, renas, partículas digitais ou brilho decorativo.',
    })
    expect(phenomenaForbidden).not.toContain('winter_snow')

    // Mantém neve legítima quando a cena realmente pede paisagem de inverno com neve
    const phenomenaRealSnow = detectJustifiedNaturalPhenomena({
      prompt: 'Wide mountain cabin in winter with gentle snowfall on pine trees.',
      artisticContext: 'Cena de inverno com neve natural.',
    })
    expect(phenomenaRealSnow).toContain('winter_snow')
  })

  it('enforceVeo3PromptBudget preserva cabeçalho protegido e diretriz Veo ao compactar prompt excedente', () => {
    const body = 'Cinematic wide shot across a sunlit stone courtyard with warm natural shadows. '.repeat(40)
    const applied = applyGlobalVeo3RealismPolicy({
      prompt: `VISUAL REFERENCE BINDING (lock): [ref_1] = courtyard.\n\n${body}`,
    })
    expect(applied.prompt.length).toBeLessThanOrEqual(MAX_VEO3_SUBMITTED_PROMPT_CHARS)
    expect(applied.prompt.startsWith('VISUAL REFERENCE BINDING (lock): [ref_1] = courtyard.')).toBe(true)
    expect(applied.prompt).toContain('Create an authentic live-action cinematic shot with natural, physically plausible motion')
    expect(compactFlowPromptToLimit('A'.repeat(2000), 900).length).toBeLessThanOrEqual(900)
  })

  it('enforceVeo3PromptBudget mantém intactos prompts já dentro do limite', () => {
    const shortPrompt = 'Photorealistic 16:9 medium close-up of a weathered bronze bell swinging gently at twilight.'
    expect(enforceVeo3PromptBudget(shortPrompt)).toBe(shortPrompt)
  })

  it('patch de hooks FlowPilot em selectors.js e results.js casa com a instalação real e compila sem erro de sintaxe', () => {
    const selectorsPath = 'D:/Projetos/FlowPilot-v015/dist/flow/selectors.js'
    const resultsPath = 'D:/Projetos/FlowPilot-v015/dist/flow/results.js'
    if (!fs.existsSync(selectorsPath) || !fs.existsSync(resultsPath)) return

    const selectorsSrc = fs.readFileSync(selectorsPath, 'utf8')
    const patchedSelectors = transformFlowPilotModuleSource(`file:///${selectorsPath}`, selectorsSrc)
    expect(patchedSelectors).toContain('limite de caracteres')
    expect(patchedSelectors).toContain('unable to generate|cannot generate|failed to generate')
    expect(patchedSelectors).toContain('too many requests|daily limit|quota exceeded')

    const resultsSrc = fs.readFileSync(resultsPath, 'utf8')
    const patchedResults = transformFlowPilotModuleSource(`file:///${resultsPath}`, resultsSrc)
    expect(patchedResults).toContain('const POLL_MS = 500;')
    expect(patchedResults).toContain('Number.POSITIVE_INFINITY')
    expect(patchedResults).toContain('async function readGridLiveness(page)')
    expect(patchedResults).toContain('ATLAS_FLOWPILOT_NO_START_GRACE_MS')
    expect(patchedResults).toContain('liveness.failedTileCount > (before.failedTiles ?? 0)')
    expect(patchedResults).toContain('const progressRe =')
    expect(patchedResults).toContain('const hasActivity = liveness.inProgressCount > 0;')
    // Regressão 6.7.2: nunca marcar tiles virtualizados/lazy (!hasResultImg) como geração ativa
    expect(patchedResults).not.toContain('else if (hasProgress || !hasResultImg)')

    // Verifica sintaxe ESM real dos módulos patchados pelo Node
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-flowpilot-hook-syntax-'))
    try {
      const selTmp = path.join(tmpDir, 'selectors.mjs')
      const resTmp = path.join(tmpDir, 'results.mjs')
      fs.writeFileSync(selTmp, patchedSelectors, 'utf8')
      fs.writeFileSync(resTmp, patchedResults, 'utf8')
      execFileSync(process.execPath, ['--check', selTmp], { stdio: 'pipe' })
      execFileSync(process.execPath, ['--check', resTmp], { stdio: 'pipe' })
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('extractFlowProjectIdFromDto resolve projectId diretamente do recibo atlas-image sem listFlowProjects', () => {
    expect(
      extractFlowProjectIdFromDto({
        id: '20261205-094117742-6d13',
        status: 'done',
        request: { type: 'image', prompt: 'test' },
        note: 'atlas-image:{"projectId":"a1be3264-5ee4-47f7-8f12-18adcac59640","mediaIds":["4434d0f9-d1c1-4b0d-8123-e5aff002795d"]}',
      }),
    ).toBe('a1be3264-5ee4-47f7-8f12-18adcac59640')

    expect(
      extractFlowProjectIdFromDto({
        id: 'job-2',
        status: 'done',
        request: { type: 'image', project: 'explicit-proj-id', prompt: 'test' },
        note: 'atlas-image:{"projectId":"other-id"}',
      }),
    ).toBe('explicit-proj-id')

    expect(
      extractFlowProjectIdFromDto({
        id: 'job-3',
        status: 'failed',
        note: 'atlas-image:{malformed',
        error: { message: 'failed at https://flow.google.com/project/6c2d7159-f5b6-4e9c-99a7-c6d6092b6f0c' },
      }),
    ).toBe('6c2d7159-f5b6-4e9c-99a7-c6d6092b6f0c')
  })

  it('photographicRealismPolicy não ativa rain_storm em "translucent rain cover" / "completely dry" e preserva chuva real', () => {
    const dryCourtyardPrompt =
      'Natural photorealistic 35mm cinema shot of drummer seated at the rear center of a bone-dry Brazilian courtyard under an oxidized corten steel pergola with translucent rain cover, over completely dry Portuguese cobblestone with zero moisture, zero puddles, and zero wet reflections.'
    expect(detectJustifiedNaturalPhenomena({ prompt: dryCourtyardPrompt })).not.toContain('rain_storm')

    const realRainPrompt = 'Photorealistic 35mm wide shot of an outdoor cobblestone street during a heavy rainstorm with wet reflections.'
    expect(detectJustifiedNaturalPhenomena({ prompt: realRainPrompt })).toContain('rain_storm')
  })

  it('classifyFlowError trata AbortError ("This operation was aborted") e control_op_timeout como timeout recuperável de infraestrutura', () => {
    const aborted = classifyFlowError({ code: 'EXECUTION_ERROR', message: 'This operation was aborted' })
    expect(aborted.category).toBe('timeout')
    expect(aborted.infrastructure).toBe(true)
    expect(aborted.consumesTechnicalAttempt).toBe(false)
    expect(aborted.consumesArtisticAttempt).toBe(false)

    const controlTimeout = classifyFlowError({ code: 'CONTROL_OP_TIMEOUT', message: 'FlowPilot control operation timed out' })
    expect(controlTimeout.category).toBe('timeout')
    expect(controlTimeout.infrastructure).toBe(true)
  })
})
