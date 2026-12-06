import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { AiStudioRun, ArtistIdentityProfile } from '../../../shared/aiStudio/types'
import {
  AI_STUDIO_MUSICAL_INTERPRETATION_JSON_SCHEMA,
  AI_STUDIO_MUSIC_INTERPRETATION_PROMPT_VERSION,
  AI_STUDIO_MUSIC_INTERPRETATION_SCHEMA_VERSION,
  MusicalAiInterpretationOutputSchema,
  type AiStudioMusicalInterpretationRecord,
} from '../../../shared/aiStudio/musicInterpretation'
import {
  formatAiStudioDirectorProviderLabel,
  resolveEffectiveStageDirector,
} from '../../../shared/aiStudio/productionDirectorConfig'
import type { LyricAlignmentReport } from '../../../shared/aiStudio/lyricAlignment'
import type { MusicQualityControlReport } from '../../../shared/aiStudio/musicQualityControl'
import type { AcousticAnalysisSnapshot } from '../../../shared/musicIntelligence/acousticEngine'
import type { AiStudioStructuredStepRunner } from './AiStudioStructuredAiRouter'
import { logger } from '../logging/logger'
import { writeAtomicJsonArtifact } from './projectWorkspaceLayout'

export interface RunMusicInterpretationInput {
  run: AiStudioRun
  projectId: string
  trackId: string
  trackName: string
  audioSha256: string
  masterDurationSec: number
  sampleRate: number
  channels: number
  bitsPerSample: number
  officialLyrics: string
  sunoStyle: string
  userCreativeNotes: string
  artistProfile: ArtistIdentityProfile | null
  alignment: LyricAlignmentReport
  qualityReport: MusicQualityControlReport
  acousticSnapshot: AcousticAnalysisSnapshot | null
  vocalSeparationMode: string
  whisperModelUsed: string
  workspaceRootDir: string
  aiRouter: AiStudioStructuredStepRunner
  forceRefresh?: boolean
  signal?: AbortSignal
}

function sha256Text(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex')
}

function summarizeEnergyWindows(energyPerSec: number[], windowSec = 10): string[] {
  const lines: string[] = []
  for (let i = 0; i < energyPerSec.length; i += windowSec) {
    const slice = energyPerSec.slice(i, i + windowSec)
    if (slice.length === 0) continue
    const avg = slice.reduce((a, b) => a + b, 0) / slice.length
    const max = Math.max(...slice)
    const min = Math.min(...slice)
    lines.push(
      `${i}–${Math.min(energyPerSec.length, i + windowSec)}s: média=${avg.toFixed(1)} min=${min} máx=${max} [${slice.join(' ')}]`,
    )
  }
  return lines
}

function detectInterLineGaps(
  alignment: LyricAlignmentReport,
  masterDurationSec: number,
): Array<{ startSec: number; endSec: number; durationSec: number; context: string }> {
  const matched = alignment.lines
    .filter((l) => l.start != null && l.end != null && l.end > l.start)
    .sort((a, b) => (a.start ?? 0) - (b.start ?? 0))
  const gaps: Array<{ startSec: number; endSec: number; durationSec: number; context: string }> = []
  if (matched.length === 0) return gaps

  const firstStart = matched[0]!.start!
  if (firstStart >= 2.0) {
    gaps.push({
      startSec: 0,
      endSec: Number(firstStart.toFixed(2)),
      durationSec: Number(firstStart.toFixed(2)),
      context: `Abertura antes de "${matched[0]!.sectionTag || matched[0]!.officialText.slice(0, 32)}"`,
    })
  }
  for (let i = 0; i < matched.length - 1; i += 1) {
    const cur = matched[i]!
    const next = matched[i + 1]!
    const gap = (next.start ?? 0) - (cur.end ?? 0)
    if (gap >= 2.0) {
      gaps.push({
        startSec: Number((cur.end ?? 0).toFixed(2)),
        endSec: Number((next.start ?? 0).toFixed(2)),
        durationSec: Number(gap.toFixed(2)),
        context: `Entre [${cur.sectionTag || 'trecho'}] e [${next.sectionTag || 'trecho'}]`,
      })
    }
  }
  const lastEnd = matched[matched.length - 1]!.end!
  if (masterDurationSec - lastEnd >= 2.0) {
    gaps.push({
      startSec: Number(lastEnd.toFixed(2)),
      endSec: Number(masterDurationSec.toFixed(2)),
      durationSec: Number((masterDurationSec - lastEnd).toFixed(2)),
      context: 'Encerramento após última linha vocal/falada',
    })
  }
  return gaps
}

export function buildMusicalInterpretationPrompt(input: RunMusicInterpretationInput): {
  prompt: string
  promptSha256: string
  sentInputsSummary: AiStudioMusicalInterpretationRecord['provenance']['sentInputsSummary']
} {
  const lyrics = input.officialLyrics.trim()
  const style = input.sunoStyle.trim()
  const notes = input.userCreativeNotes.trim()
  const ac = input.acousticSnapshot

  const artistLines: string[] = []
  if (input.artistProfile) {
    artistLines.push(`Artista: ${input.artistProfile.stageName}`)
    artistLines.push(`Formação: ${input.artistProfile.formationType ?? 'não informada'}`)
    if (input.artistProfile.bandMembers.length > 0) {
      artistLines.push('Integrantes da banda (cadastro artístico):')
      for (const m of input.artistProfile.bandMembers) {
        artistLines.push(
          `- ${m.name} (${m.musicalRole || 'músico'}): ${m.officialInstrument || m.instrument}`,
        )
      }
    }
  }

  const alignedLinesText = input.alignment.lines
    .map((l) => {
      const span =
        l.start != null && l.end != null && l.end > l.start
          ? `[${l.start.toFixed(2)}s–${l.end.toFixed(2)}s | conf=${l.confidence.toFixed(2)}]`
          : '[SEM_TIMESTAMP]'
      const tag = l.sectionTag ? ` (${l.sectionTag})` : ''
      return `${span}${tag} ${l.officialText}`
    })
    .join('\n')

  const interLineGaps = detectInterLineGaps(input.alignment, input.masterDurationSec)
  const gapLines = interLineGaps
    .map(
      (g) =>
        `- ${g.startSec.toFixed(2)}s–${g.endSec.toFixed(2)}s (${g.durationSec.toFixed(2)}s): ${g.context}`,
    )
    .join('\n')

  const bpmRaw = ac?.estimatedBpm ?? null
  const bpmHalf = bpmRaw && bpmRaw >= 115 ? Number((bpmRaw / 2).toFixed(1)) : null
  const bpmLine =
    bpmRaw != null
      ? bpmHalf != null
        ? `BPM estimado pelo detector acústico: ${bpmRaw} BPM (ATENÇÃO: possível ambiguidade de dobro/meio-tempo; metade = ${bpmHalf} BPM — não afirmar como certeza absoluta sem escuta direta)`
        : `BPM estimado pelo detector acústico: ${bpmRaw} BPM (sujeito a variação expressiva em baladas)`
      : 'BPM estimado: indeterminado'

  const transitionsLines = (ac?.transitions ?? [])
    .slice(0, 28)
    .map(
      (t) =>
        `- ${t.timeSec.toFixed(2)}s | ${t.kind} | novidade=${t.novelty} deltaEnergia=${t.energyDelta} | ${t.reason}`,
    )
    .join('\n')

  const energyLines = ac ? summarizeEnergyWindows(ac.energyPerSec0to9, 10).join('\n') : '(curva indisponível)'

  const prompt = [
    `[ATLAS AI STUDIO — INTERPRETAÇÃO MUSICAL PROFUNDA · P02 · v${AI_STUDIO_MUSIC_INTERPRETATION_PROMPT_VERSION}]`,
    'Você é o Diretor de Inteligência Musical escolhido pelo usuário para esta produção.',
    'Sua missão é realizar uma interpretação musical profunda, profissional, rigorosa e autoral da obra completa.',
    '',
    '=== REGRAS EPISTEMOLÓGICAS OBRIGATÓRIAS (INVIOLÁVEIS) ===',
    '1. Você NÃO recebeu o arquivo de áudio bruto nem stems nesta chamada — você está operando exclusivamente sobre evidências acústicas medidas pelo motor determinístico, transcrição/alinhamento temporal real, letra oficial, Style e contexto do artista.',
    '2. JAMAIS afirme que "ouviu diretamente" a gravação. Registre essa limitação honestamente em `uncertainties`.',
    '3. JAMAIS invente timestamps, instrumentos comprovados, BPM definitivo ou elementos ausentes das evidências.',
    '4. Diferencie explicitamente nas 5 camadas:',
    '   - `measuredAudioFactsSummary`: somente fatos medidos diretamente no áudio (duração, sample rate, canais, energia, transições, intervalos temporais alinhados, cobertura de transcrição, limitações do DSP estéreo).',
    '   - `styleIntentionsSummary`: somente intenções declaradas no campo Style (lembrando que o Style expressa intenção musical, não prova acústica direta).',
    '   - `lyricEvidenceSummary`: fatos estruturais e textuais diretamente presentes na letra oficial e nos timestamps alinhados.',
    '   - Interpretação musical autoral (`meaningAndCentralMessage`, `narrativeAndEmotionalArc`, `vocalInstrumentalRelationship`, `intensityPeaks`, `energyShifts`, `spokenWordPassages`, `instrumentalAndSoloMoments`, `pausesAndBreaths`, `sections`, `coverageOpportunitiesForP05`).',
    '   - `uncertainties`: tudo que permanece incerto (ausência de escuta direta pelo modelo, ambiguidade de meio-tempo/dobro de BPM, ausência de separação neural Demucs na máquina, confirmação exata de instrumentos/plateia na gravação).',
    '5. Em `sections`, cubra cronologicamente de 0.00s até a duração total exata sem inventar timestamps fora do intervalo [0, durationSec].',
    '6. Em `coverageOpportunitiesForP05`, forneça orientações musicais e dramáticas ricas para a futura P05 decidir onde o cantor deve aparecer cantando, onde a banda/solo brilha, onde há falas com conexão direta ao público, onde a continuidade emocional é indispensável e onde há oportunidades cinematográficas de B-roll — SEM fixar nenhuma proporção rígida de LipSync ou B-roll.',
    '',
    '=== PRODUÇÃO E FORMATO ===',
    `Música: ${input.trackName}`,
    `Formato selecionado: ${input.run.requestedFormat} | Estilo de apresentação: ${input.run.productionConfig?.presentationStyle ?? 'auto'} | Formato editorial: ${input.run.productionConfig?.editorialFormat ?? 'hybrid'}`,
    `Workflow LipSync: ${input.run.lipsyncWorkflowPreset ?? 'ltx-2.3-hq-a'} | Cortes LipSync: ${input.run.productionConfig?.lipsyncCutDuration?.mode ?? 'intelligent'} | Estratégia B-roll: ${input.run.productionConfig?.brollResolutionStrategy ?? 'editor_ai'}`,
    notes ? `Notas de direção do usuário:\n${notes}` : '',
    artistLines.length > 0 ? `\n=== IDENTIDADE ARTÍSTICA (TEXTO) ===\n${artistLines.join('\n')}` : '',
    '',
    '=== CAMADA A: FATOS ACÚSTICOS MEDIDOS DIRETAMENTE NO ÁUDIO MASTER ===',
    `Duração exata medida: ${input.masterDurationSec.toFixed(3)} s | ${input.sampleRate} Hz | ${input.channels} canais | ${input.bitsPerSample}-bit | SHA-256: ${input.audioSha256}`,
    `Separação vocal/instrumental usada: ${input.vocalSeparationMode} (NOTA: quando DSP estéreo sem Demucs neural, pontuações espectrais de solo/instrumento são apenas indícios heurísticos, não comprovação instrumental!)`,
    `Transcrição local: Faster-Whisper (${input.whisperModelUsed}) | QC alinhamento: ${input.qualityReport.score}/100 (${input.qualityReport.matchedLinesCount}/${input.qualityReport.totalOfficialLines} linhas alinhadas, confiança média ${(input.alignment.averageConfidence * 100).toFixed(1)}%)`,
    bpmLine,
    ac
      ? `Silêncios medidos: ${ac.silences.length} | Pausas/respirações: ${ac.breathPauses.length} | Transições estruturais: ${ac.transitions.length} | Repetições harmônicas: ${ac.repetitions.length} | Razão vocal/banda DSP: ${Math.round(ac.vocalCoverageRatio * 100)}% / ${Math.round(ac.bandCoverageRatio * 100)}%`
      : '',
    '',
    'CURVA DE ENERGIA MEDIDA (janelas de 10s, escala 0=silêncio .. 9=pico máximo):',
    energyLines,
    '',
    'TRANSIÇÕES ESTRUTURAIS MEDIDAS NO ÁUDIO:',
    transitionsLines || '(nenhuma transição abrupta acima do limiar)',
    '',
    'INTERVALOS SEM LETRA ALINHADA (>= 2.0s — potenciais intros, pausas, transições, solos e outro):',
    gapLines || '(nenhum intervalo >= 2.0s)',
    '',
    '=== CAMADA B: STYLE FORNECIDO PELO USUÁRIO (INTENÇÃO MUSICAL — NÃO PROVA ACÚSTICA) ===',
    style || '(Style não informado)',
    '',
    '=== CAMADA C: LETRA OFICIAL COMPLETA (COM MARCADORES DE SEÇÃO) ===',
    lyrics || '(letra oficial não informada)',
    '',
    '=== CAMADA D: LINHAS ALINHADAS COM TIMESTAMPS REAIS MEDIDOS NO ÁUDIO ===',
    alignedLinesText || '(sem linhas alinhadas)',
    '',
    'Retorne EXCLUSIVAMENTE um objeto JSON válido aderente ao schema fornecido, em português do Brasil claro, musical e profissional.',
  ]
    .filter((line) => line !== undefined)
    .join('\n')

  return {
    prompt,
    promptSha256: sha256Text(prompt),
    sentInputsSummary: {
      officialLyricsIncluded: lyrics.length > 0,
      officialLyricsChars: lyrics.length,
      styleIncluded: style.length > 0,
      styleChars: style.length,
      artistSummaryIncluded: artistLines.length > 0,
      formatNotesIncluded: notes.length > 0,
      alignedLinesCount: input.alignment.lines.length,
      acousticSummaryIncluded: Boolean(ac),
      rawAudioSent: false,
      stemsSent: false,
      characterSheetsSent: false,
    },
  }
}

export async function runAiStudioMusicalInterpretation(
  input: RunMusicInterpretationInput,
): Promise<AiStudioMusicalInterpretationRecord> {
  const stageDirector = resolveEffectiveStageDirector(
    input.run.productionConfig ?? null,
    'music_interpretation',
  )
  const directorLabel = formatAiStudioDirectorProviderLabel(stageDirector.provider)
  const cacheKey = sha256Text(
    JSON.stringify({
      v: AI_STUDIO_MUSIC_INTERPRETATION_PROMPT_VERSION,
      schema: AI_STUDIO_MUSIC_INTERPRETATION_SCHEMA_VERSION,
      audioSha256: input.audioSha256,
      lyricsSha256: sha256Text(input.officialLyrics.trim()),
      styleSha256: sha256Text(input.sunoStyle.trim()),
      notesSha256: sha256Text(input.userCreativeNotes.trim()),
      provider: stageDirector.provider,
      model: stageDirector.model ?? null,
      effort: stageDirector.effort ?? null,
      matchedLines: input.qualityReport.matchedLinesCount,
    }),
  ).slice(0, 24)

  const artifactPath = path.join(input.workspaceRootDir, '01_Audio', 'music-interpretation-ai.json')
  if (!input.forceRefresh && fs.existsSync(artifactPath)) {
    try {
      const existing = JSON.parse(
        fs.readFileSync(artifactPath, 'utf8'),
      ) as AiStudioMusicalInterpretationRecord
      if (
        existing?.provenance?.cacheKey === cacheKey &&
        existing?.audioSha256 === input.audioSha256 &&
        existing?.interpretation
      ) {
        const parsedExisting = MusicalAiInterpretationOutputSchema.safeParse(existing.interpretation)
        if (parsedExisting.success) {
          logger.info('ai_studio.music_interpretation.cache_hit', {
            runId: input.run.id,
            trackId: input.trackId,
            cacheKey,
            provider: existing.provenance.provider,
            requestedModel: existing.provenance.requestedModel,
            originalExecutedAt: existing.provenance.executedAt,
            originalDurationMs: existing.provenance.durationMs,
          })
          return {
            ...existing,
            provenance: {
              ...existing.provenance,
              cacheHit: true,
            },
          }
        }
      }
    } catch {
      /* cache inválido: executa chamada limpa */
    }
  }

  const { prompt, promptSha256, sentInputsSummary } = buildMusicalInterpretationPrompt(input)

  // BUG-P02-05: Quando effort não é explicitado na produção Codex, evita herdar o default global
  // xhigh do CodexService (que eleva a latência estruturada para 4+ min), usando 'medium' por padrão.
  const effectiveEffort =
    stageDirector.effort ?? (stageDirector.provider === 'codex' ? 'medium' : null)

  const outcome = await input.aiRouter.runStructuredStep({
    provider: stageDirector.provider,
    stageId: 'music_interpretation',
    model: stageDirector.model ?? null,
    effort: effectiveEffort,
    schemaFile: 'ai-studio-music-interpretation-schema.json',
    schema: AI_STUDIO_MUSICAL_INTERPRETATION_JSON_SCHEMA,
    prompt,
    invalidMessage: `${directorLabel} retornou interpretação musical fora do contrato JSON esperado.`,
    timeoutMs: 300_000,
    printTimeout: '5m',
    signal: input.signal,
    validateResult: (candidate) => {
      const parsed = MusicalAiInterpretationOutputSchema.safeParse(candidate)
      if (!parsed.success) {
        return {
          valid: false,
          reason: parsed.error.issues
            .slice(0, 4)
            .map((i) => `${i.path.join('.')}: ${i.message}`)
            .join('; '),
          recoverable: true,
        }
      }
      const maxDur = input.masterDurationSec + 1.0
      const outOfRange = parsed.data.sections.find(
        (s) => s.startSec < 0 || s.endSec <= s.startSec || s.endSec > maxDur,
      )
      if (outOfRange) {
        return {
          valid: false,
          reason: `Seção "${outOfRange.name}" com timestamps fora dos limites [${outOfRange.startSec}, ${outOfRange.endSec}] para áudio de ${input.masterDurationSec.toFixed(2)}s.`,
          recoverable: true,
        }
      }
      return { valid: true }
    },
  })

  const validated = MusicalAiInterpretationOutputSchema.parse(outcome.data)
  const record: AiStudioMusicalInterpretationRecord = {
    schemaVersion: AI_STUDIO_MUSIC_INTERPRETATION_SCHEMA_VERSION,
    projectId: input.projectId,
    runId: input.run.id,
    trackId: input.trackId,
    trackName: input.trackName,
    audioSha256: input.audioSha256,
    masterDurationSec: input.masterDurationSec,
    provenance: {
      provider: outcome.provenance.provider,
      requestedModel: outcome.provenance.requestedModel,
      canonicalModel: outcome.provenance.canonicalModel,
      effort: outcome.provenance.effort,
      modality: outcome.provenance.modality,
      durationMs: outcome.provenance.durationMs,
      executedAt: outcome.provenance.executedAt,
      audioInputMode: 'structured_evidence_only',
      promptVersion: AI_STUDIO_MUSIC_INTERPRETATION_PROMPT_VERSION,
      promptSha256,
      cacheHit: false,
      cacheKey,
      sentInputsSummary,
    },
    interpretation: validated,
  }

  writeAtomicJsonArtifact(input.workspaceRootDir, '01_Audio', 'music-interpretation-ai.json', record)
  return record
}
