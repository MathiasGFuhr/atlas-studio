/**
 * Edição do clipe inteiro em etapas (Atlas AI Director).
 *
 * Um pedido como "edite este videoclipe inteiro" não cabe em um único turno do modelo
 * (limite de chamadas e prévias de até 30 s). Aqui ficam os contratos e funções PURAS que
 * dividem o pedido em trechos consecutivos: cada trecho roda em uma sessão própria do
 * provedor, com orçamento próprio de ferramentas, e o progresso é persistido entre elas.
 *
 * O plano (quantos trechos, onde começam e o que fazer em cada um) é do modelo. O código só
 * garante que os trechos cubram a música inteira, sem buracos e em tamanho executável.
 */

import { CREATIVE_SCORE_AXES, CREATIVE_TARGET_SCORE } from './creativeExcellence'
import { NO_ATLAS_VIDEO_BRANDING_RULE } from './brandPolicy'
import type { DirectorToolExecutionRecord } from '../creativeEngine/sessionContracts'
import type { DirectorTemporalReview } from '../creativeEngine/directorTemporalReview'

export type StagedEditStageStatus = 'pending' | 'running' | 'done' | 'failed'
/** `refinement`: crítica do clipe montado e reforço dos momentos fracos, antes da conferência técnica. */
export type StagedEditStageKind = 'segment' | 'refinement' | 'final_review'
export type StagedEditJobStatus = 'running' | 'paused' | 'completed'

export interface StagedEditStage {
  index: number
  kind: StagedEditStageKind
  title: string
  startSec: number
  endSec: number
  objective: string
  status: StagedEditStageStatus
  /** Sessões do provedor usadas nesta etapa (inclui continuações por limite e retomadas). */
  passes: number
  /** Revisão da timeline antes da primeira sessão e depois da última. */
  fromVersion: number | null
  toVersion: number | null
  toolCalls: number
  /** A etapa ainda tinha trabalho quando esgotou todas as sessões permitidas. */
  hitToolLimit: boolean
  /** Resposta final do modelo na etapa (resumida), repassada às etapas seguintes. */
  summary: string | null
  error: string | null
}

export interface StagedEditJob {
  schemaVersion: 1
  jobId: string
  projectId: string
  status: StagedEditJobStatus
  /** Pedido original do usuário, repetido em todas as etapas. */
  request: string
  /** Orientações dadas pelo usuário ao retomar. */
  notes: string[]
  /** Direção artística única definida no planejamento e seguida por todas as etapas. */
  direction: string
  planSource: 'model' | 'fallback'
  durationSec: number
  stages: StagedEditStage[]
  /** Recibos reais da prévia, reutilizados ao retomar a revisão da mesma timeline. */
  previewReceipts?: DirectorToolExecutionRecord[]
  /** Última comparação com os outros vídeos do Atlas. */
  uniqueness?: { comparedVideos: number; repeats: string[] } | null
  /** Snapshot da timeline anterior à edição, para desfazer tudo de uma vez. */
  initialSnapshotId: string | null
  /** Último turno de chat que trabalhou nesta edição. */
  lastTurnId: string | null
  createdAt: string
  updatedAt: string
}

/** Duas prévias de 30 s cobrem uma etapa inteira. */
export const STAGED_EDIT_MAX_STAGE_SEC = 60
export const STAGED_EDIT_MIN_STAGE_SEC = 8
const FALLBACK_STAGE_SEC = 45
export const STAGED_EDIT_INITIAL_SNAPSHOT_LABEL = 'Antes da edição em etapas'

const EDIT_NOUN = '(?:video\\s?clipe|clipe|video|musica|timeline)'
const DETERMINERS = '(?:(?:o|a|este|esta|esse|essa|meu|minha|nosso|nossa|todo|toda)\\s+)*'
const EDIT_TARGET_RE = new RegExp(
  `\\b(?:edit(?:e|a|ar)|mont(?:e|a|ar)|finaliz(?:e|a|ar)|produz(?:a|ir))\\s+${DETERMINERS}${EDIT_NOUN}\\b`,
)
const WHOLE_RE = new RegExp(
  `\\b${EDIT_NOUN}\\s+(?:inteir[oa]|tod[oa]|complet[oa])\\b|\\btod[oa]\\s+(?:o|a|este|esta|esse|essa)\\s+${EDIT_NOUN}\\b|\\bdo\\s+(?:comeco|inicio)\\s+ao\\s+fim\\b`,
)
const EDIT_VIDEOCLIP_RE = new RegExp(
  `\\b(?:edit(?:e|a|ar)|mont(?:e|a|ar))\\s+${DETERMINERS}video\\s?clipe\\s*(?:[.!,;]|$|e\\s|com\\s|usando\\s)`,
)
const FULL_EDIT_NOUN_RE = /\b(?:edicao|montagem)\s+(?:complet|inteir)a\b/
const NEGATED_EDIT_RE = /\b(?:nao|nunca|sem)\s+(?:edit|mont|finaliz|produz|fac|faz)/
const RESUME_RE = /^(?:pode\s+)?(?:continu(?:e|a|ar)|retom(?:e|a|ar)|prossig[ao]|prosseguir)\b/
const RESUME_TARGET_RE = /\b(?:edicao|etapas?|montagem|clipe|video\s?clipe|de\s+onde\s+parou)\b/

/** Minúsculas e sem acentos: evita os limites de `\b` com letras acentuadas. */
function plain(text: string): string {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()
}

/** O usuário pediu a edição do clipe inteiro (e não um ajuste pontual aplicado a ele todo)? */
export function isWholeClipEditRequest(userText: string): boolean {
  const t = plain(userText)
  if (!t || NEGATED_EDIT_RE.test(t)) return false
  if (EDIT_TARGET_RE.test(t) && WHOLE_RE.test(t)) return true
  return EDIT_VIDEOCLIP_RE.test(t) || FULL_EDIT_NOUN_RE.test(t)
}

/**
 * O usuário quer retomar uma edição em etapas pausada? "continue" sozinho só vale quando a
 * conversa ainda está nessa edição; fora disso é preciso citar a edição, as etapas ou o clipe.
 */
export function isStagedEditResumeRequest(
  userText: string,
  job: Pick<StagedEditJob, 'lastTurnId'>,
  lastAssistantTurnId: string | null,
): boolean {
  const t = plain(userText)
  if (!RESUME_RE.test(t) || t.endsWith('?')) return false
  if (RESUME_TARGET_RE.test(t)) return true
  return Boolean(job.lastTurnId && lastAssistantTurnId?.startsWith(job.lastTurnId))
}

const round1 = (value: number) => Math.round(value * 10) / 10

function parseTimeSec(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value !== 'string' || !value.trim()) return null
  const parts = value.trim().replace(/s$/i, '').replace(',', '.').split(':').map(Number)
  if (parts.length > 3 || parts.some((p) => !Number.isFinite(p))) return null
  return parts.reduce((acc, p) => acc * 60 + p, 0)
}

export function formatStageTime(sec: number): string {
  const total = Math.max(0, Math.round(sec))
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

function extractPlanObject(text: string): { direction?: unknown; stages?: unknown } | null {
  const raw = String(text ?? '')
  const candidates = [...raw.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)].map((m) => m[1]!).reverse()
  const first = raw.indexOf('{')
  const last = raw.lastIndexOf('}')
  if (first >= 0 && last > first) candidates.push(raw.slice(first, last + 1))
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as unknown
      if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { stages?: unknown }).stages)) {
        return parsed as { direction?: unknown; stages?: unknown }
      }
    } catch {
      /* tenta o próximo bloco */
    }
  }
  return null
}

interface PlannedSegment {
  title: string
  objective: string
  startSec: number
  endSec: number
}

/**
 * Converte a resposta do planejamento em trechos consecutivos que cobrem [0, duração].
 * Usa só o início de cada trecho proposto: assim não sobram buracos nem sobreposições.
 */
export function buildStagedEditPlan(
  modelText: string,
  durationSec: number,
): { direction: string; planSource: 'model' | 'fallback'; stages: StagedEditStage[] } {
  const duration = round1(durationSec)
  const parsed = extractPlanObject(modelText)
  const proposed = (Array.isArray(parsed?.stages) ? (parsed!.stages as unknown[]) : [])
    .flatMap((item) => {
      const s = (item ?? {}) as Record<string, unknown>
      const startSec = parseTimeSec(s.startSec)
      if (startSec === null || startSec < 0 || startSec >= duration) return []
      return [
        {
          startSec: round1(startSec),
          title: String(s.title ?? '').trim().slice(0, 80),
          objective: String(s.objective ?? '').trim().slice(0, 900),
        },
      ]
    })
    .sort((a, b) => a.startSec - b.startSec)

  const starts: Array<{ startSec: number; title: string; objective: string }> = []
  for (const item of proposed) {
    const prev = starts[starts.length - 1]
    const tooCloseToPrevious = prev && item.startSec - prev.startSec < STAGED_EDIT_MIN_STAGE_SEC
    const tooCloseToEnd = prev && duration - item.startSec < STAGED_EDIT_MIN_STAGE_SEC
    if (prev && (tooCloseToPrevious || tooCloseToEnd)) {
      // Trecho curto demais para uma sessão própria: a intenção segue no trecho anterior.
      prev.objective = [prev.objective, item.objective].filter(Boolean).join(' ').slice(0, 900)
      continue
    }
    starts.push({ ...item })
  }
  const planSource = starts.length > 0 ? 'model' : 'fallback'
  if (starts.length === 0) {
    const count = Math.max(1, Math.round(duration / FALLBACK_STAGE_SEC))
    for (let i = 0; i < count; i += 1) {
      starts.push({ startSec: round1((duration * i) / count), title: `Trecho ${i + 1}`, objective: '' })
    }
  }
  starts[0]!.startSec = 0

  const segments: PlannedSegment[] = starts.flatMap((s, i) => {
    const endSec = starts[i + 1]?.startSec ?? duration
    const title = s.title || `Trecho ${i + 1}`
    const parts = Math.max(1, Math.ceil((endSec - s.startSec) / STAGED_EDIT_MAX_STAGE_SEC))
    const step = (endSec - s.startSec) / parts
    return Array.from({ length: parts }, (_, p) => ({
      title: parts > 1 ? `${title} (parte ${p + 1})` : title,
      objective: s.objective,
      startSec: round1(s.startSec + step * p),
      endSec: p === parts - 1 ? endSec : round1(s.startSec + step * (p + 1)),
    }))
  })

  const newStage = (seg: PlannedSegment, index: number, kind: StagedEditStageKind): StagedEditStage => ({
    ...seg,
    index,
    kind,
    status: 'pending',
    passes: 0,
    fromVersion: null,
    toVersion: null,
    toolCalls: 0,
    hitToolLimit: false,
    summary: null,
    error: null,
  })
  return {
    direction: String(parsed?.direction ?? '').trim().slice(0, 2000),
    planSource,
    stages: [
      ...segments.map((seg, i) => newStage(seg, i, 'segment')),
      newStage(
        { title: 'Refinamento criativo', objective: '', startSec: 0, endSec: duration },
        segments.length,
        'refinement',
      ),
      newStage(
        { title: 'Revisão final', objective: '', startSec: 0, endSec: duration },
        segments.length + 1,
        'final_review',
      ),
    ],
  }
}

/** Próxima etapa a executar. `running` aqui significa interrompida (app fechado no meio). */
export function nextStagedEditStage(job: StagedEditJob): StagedEditStage | null {
  return job.stages.find((s) => s.status !== 'done') ?? null
}

export function stageLabel(job: Pick<StagedEditJob, 'stages'>, stage: StagedEditStage): string {
  return `Etapa ${stage.index + 1} de ${job.stages.length}`
}

function stageRange(stage: Pick<StagedEditStage, 'startSec' | 'endSec'>): string {
  return `${formatStageTime(stage.startSec)}–${formatStageTime(stage.endSec)}`
}

// ---------------------------------------------------------------------------
// Instruções enviadas ao modelo
// ---------------------------------------------------------------------------

export function buildStagedPlanningBriefing(durationSec: number): string {
  return [
    'PLANEJAMENTO DA EDIÇÃO EM ETAPAS (somente leitura; nada é alterado agora):',
    `O usuário pediu a edição do clipe inteiro (${durationSec.toFixed(1)} s). O Atlas vai executar o pedido em etapas consecutivas. Cada etapa será uma sessão nova sua, com todas as ferramentas de edição e orçamento folgado de chamadas próprias.`,
    '- Consulte a letra com tempos, a estrutura musical e a timeline o suficiente para decidir. Guarde a inspeção visual detalhada para as etapas.',
    `- Divida pela estrutura da música em trechos de ${STAGED_EDIT_MIN_STAGE_SEC} a ${STAGED_EDIT_MAX_STAGE_SEC} s; prefira 40–60 s e agrupe seções curtas adjacentes sem perder seus timecodes/objetivos. Não crie uma sessão por cena.`,
    '- Comece `direction` pela ideia central em uma frase, seguida do momento inesperado do clipe e de como o visual evolui do início ao fim.',
    '- Defina uma direção artística única (ritmo, cor, tipografia, transições e o que evitar) para que as etapas formem um só clipe.',
    '- Diga em `direction` o que torna este clipe diferente dos outros vídeos do Atlas e qual peça sob medida entra na abertura, no clímax e no encerramento, com a ferramenta de cada uma (Remotion, HyperFrames, GSAP, Three.js, Blender ou timeline).',
    '- Em cada etapa, descreva o que fazer naquele trecho. "Preservar como está" é uma decisão válida.',
    `- ${NO_ATLAS_VIDEO_BRANDING_RULE}`,
    'Responda SOMENTE com um bloco JSON neste formato:',
    '```json',
    '{"direction":"...","stages":[{"title":"Introdução","startSec":0,"endSec":22.5,"objective":"..."}]}',
    '```',
  ].join('\n')
}

export function buildStageBriefing(
  job: StagedEditJob,
  stage: StagedEditStage,
  continuation: boolean,
  uncoveredRanges?: DirectorTemporalReview['uncoveredRanges'],
  repeatedFromOtherVideos: readonly string[] = [],
): string {
  const lines = [
    `EDIÇÃO DO CLIPE INTEIRO EM ETAPAS — ${stageLabel(job, stage).toUpperCase()}: "${stage.title}" (${stageRange(stage)}, de ${stage.startSec.toFixed(1)} s a ${stage.endSec.toFixed(1)} s)`,
    'A mensagem do usuário abaixo é o pedido do clipe inteiro. Nesta sessão, faça somente a etapa atual; o Atlas chama as próximas automaticamente.',
    ...(job.direction ? [`Direção artística do clipe: ${job.direction}`] : []),
    `- ${NO_ATLAS_VIDEO_BRANDING_RULE}`,
    ...(job.notes.length > 0 ? [`Orientações do usuário ao retomar: ${job.notes.join(' | ')}`] : []),
    'Mapa das etapas (resumos detalhados apenas das duas últimas concluídas):',
    ...job.stages.map(
      (s) =>
        `${s.index + 1}. ${s.title} (${stageRange(s)}) — ${s.index === stage.index ? 'ETAPA ATUAL' : s.status === 'done' ? `concluída${s.summary && s.index >= stage.index - 2 ? `: ${s.summary.slice(0, 320)}` : ''}` : 'pendente'}`,
    ),
  ]
  if (stage.kind === 'final_review') {
    const joints = job.stages
      .filter((s) => s.kind === 'segment' && s.startSec > 0)
      .map((s) => formatStageTime(s.startSec))
    lines.push(
      'O que fazer nesta etapa:',
      `- Confira as emendas entre os trechos${joints.length > 0 ? ` (${joints.join(', ')})` : ''} e use \`timeline_validate\` para lacunas e integridade.`,
      continuation && uncoveredRanges?.length
        ? '- Esta continuação é somente leitura: mantenha a revisão atual da timeline e conclua as inspeções faltantes.'
        : '- Corrija apenas problemas reais de continuidade, lacunas e ritmo entre os trechos. Não refaça o que já está bom.',
      '- Depois da última alteração, renderize a cobertura ainda não inspecionada da revisão atual com `render_timeline_proxy` (includeContactSheet=false), em janelas consecutivas de no máximo 30 s, com o áudio master. Abra cada nova prévia com `inspect_render` e analise os quadros retornados. Se alterar a timeline, a revisão antiga não serve: inspecione toda a nova revisão. O Atlas confere a cobertura de prévias da revisão final antes de concluir.',
      ...(uncoveredRanges?.length ? [
        `- A revisão atual ainda precisa destas janelas: ${uncoveredRanges.map((range) => `${range.startSec.toFixed(3)}–${range.endSec.toFixed(3)} s`).join(', ')}. Se mantiver a revisão atual, reutilize as prévias válidas e inspecione só as faltantes; se editar, revise a nova versão inteira.`,
      ] : uncoveredRanges ? ['- A cobertura já foi inspecionada integralmente nesta revisão. Se mantiver a timeline, não renderize novamente.'] : []),
    )
  } else if (stage.kind === 'refinement') {
    lines.push(
      'O que fazer nesta etapa:',
      '- Assista ao clipe montado como um espectador exigente que nunca viu a produção. Renderize com `render_timeline_proxy` os primeiros segundos, os refrões e as passagens em que tiver dúvida (até 30 s por chamada) e observe os quadros devolvidos.',
      `- Dê nota de 0 a 10 para: ${CREATIVE_SCORE_AXES.join('; ')}. Baseie cada nota no que viu e cite o tempo. O que não pôde ser verificado fica "sem prova", nunca com nota alta.`,
      `- Reforce os momentos com nota abaixo de ${CREATIVE_TARGET_SCORE}, começando pelos três mais fracos. Troque tomada, duração, ordem, cor ou grafismo conforme a causa; não esconda problema de imagem com efeito.`,
      '- Renderize de novo o que mudou e compare. Se piorou, volte à versão anterior com `timeline_rollback`.',
      '- Compare com os outros vídeos usando `audit_timeline_originality` e refaça o que ela apontar com uma solução própria desta música. Mantenha só o que o usuário pediu ou o que é identidade do artista.',
      ...(repeatedFromOtherVideos.length ? [
        'O ATLAS ENCONTROU REPETIÇÕES DE OUTROS VÍDEOS NA MONTAGEM ATUAL (dados). Refaça cada uma agora:',
        ...repeatedFromOtherVideos.slice(0, 12).map((item) => `- ${item}`),
      ] : []),
      '- Respeite o pedido do usuário e preserve o que já está forte. Se faltar material melhor, diga qual cena resolveria.',
      '- Termine com um resumo curto do que mudou e, na última linha, a menor nota verificada depois das mudanças, neste formato: MENOR_NOTA: 7,5',
    )
  } else {
    lines.push(
      'O que fazer nesta etapa:',
      ...(stage.objective ? [`- Objetivo: ${stage.objective}`] : []),
      `- Altere somente o intervalo de ${stage.startSec.toFixed(1)} s a ${stage.endSec.toFixed(1)} s. Uma transição pode alcançar o trecho vizinho na emenda.`,
      '- Antes de concluir, veja o trecho com `render_timeline_proxy` (até 30 s por chamada) e corrija o que encontrar. Use a folha de contato retornada; só chame inspect_render se precisar verificar detalhes adicionais.',
      '- Se o trecho já atende ao pedido, deixe como está e diga isso.',
      '- Termine com um resumo curto do que mudou, para orientar as próximas etapas.',
    )
  }
  if (continuation) {
    lines.push(
      'ATENÇÃO: esta etapa já foi iniciada em uma sessão anterior e pode ter alterações aplicadas. Consulte `get_timeline`, mantenha o que está pronto e complete só o que falta.',
    )
  }
  return lines.join('\n')
}

/** Menor nota declarada no refinamento. É opinião do modelo: só decide se vale mais uma passagem. */
export function parseLowestCreativeScore(text: string | null | undefined): number | null {
  const m = /MENOR_NOTA:\s*(\d{1,2}(?:[.,]\d+)?)/i.exec(String(text ?? ''))
  const n = m ? Number(m[1]!.replace(',', '.')) : NaN
  return n >= 0 && n <= 10 ? n : null
}

// ---------------------------------------------------------------------------
// Textos do chat
// ---------------------------------------------------------------------------

export function describeStagedEditPlan(job: StagedEditJob): string {
  return [
    `Vou editar o clipe inteiro em ${job.stages.length} etapas:`,
    ...job.stages.map((s) => `${s.index + 1}. ${s.title} (${stageRange(s)})`),
    ...(job.direction ? ['', `Direção: ${job.direction}`] : []),
    ...(job.planSource === 'fallback'
      ? ['', 'A IA não devolveu um plano por seções da música, então dividi o clipe em trechos de tamanho parecido.']
      : []),
  ].join('\n')
}

/** Relato final baseado no que foi persistido, e não na narrativa do modelo. */
export function describeStagedEditOutcome(job: StagedEditJob): string {
  const done = job.stages.filter((s) => s.status === 'done')
  const finished = done.length === job.stages.length
  const lines = [
    finished
      ? `Edição do clipe inteiro concluída com a prévia revisada: ${done.length} de ${job.stages.length} etapas.`
      : `Edição pausada: ${done.length} de ${job.stages.length} etapas concluídas. O que já foi feito está salvo.`,
    ...job.stages.map((s) => {
      const changed = s.fromVersion !== null && s.toVersion !== null && s.toVersion !== s.fromVersion
      const state =
        s.status === 'done'
          ? `${changed ? `timeline alterada (rev ${s.fromVersion} → ${s.toVersion})` : 'sem alterações'}${s.hitToolLimit ? ', encerrada no limite de ações' : ''}`
          : s.status === 'failed'
            ? `falhou: ${s.error ?? 'motivo não informado'}`
            : s.passes > 0
              ? 'interrompida'
              : 'pendente'
      return `${s.index + 1}. ${s.title} (${stageRange(s)}): ${state}`
    }),
  ]
  const u = job.uniqueness
  if (finished && u && u.comparedVideos > 0) {
    lines.push('', u.repeats.length === 0
      ? `Comparei com ${u.comparedVideos} outros vídeos do Atlas: nenhuma repetição encontrada.`
      : `Comparei com ${u.comparedVideos} outros vídeos do Atlas. Ainda há semelhanças: ${u.repeats.slice(0, 5).join(' ')}`)
  }
  if (!finished) lines.push('', 'Para seguir de onde parou, escreva "continue a edição".')
  if (job.initialSnapshotId) {
    lines.push('', `Para desfazer tudo, peça para voltar ao ponto "${STAGED_EDIT_INITIAL_SNAPSHOT_LABEL}" (${job.initialSnapshotId}).`)
  }
  return lines.join('\n')
}
