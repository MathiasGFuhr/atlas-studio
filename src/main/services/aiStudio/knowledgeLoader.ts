import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

export const PERMANENT_KNOWLEDGE_DOCS = [
  'MASTER_DIRECTOR.md',
  'MUSIC_INTELLIGENCE.md',
  'RESEARCH_PROTOCOL.md',
  'CREATIVE_DIRECTION.md',
  'CONTINUITY_ENGINE.md',
  'PROMPT_ENGINE.md',
  'EDITING_ENGINE.md',
  'QUALITY_CONTROL.md',
] as const

export type PermanentKnowledgeDocName = (typeof PERMANENT_KNOWLEDGE_DOCS)[number]

export type AiStudioPhaseContext =
  | 'concept_direction'
  | 'music_and_cuts'
  | 'storyboard_and_prompts'
  | 'editing_and_qc'
  | 'full_audit'
  // 8 especialistas desacoplados com contextos enxutos (Seção 6 — Otimização do Antigravity)
  | 'specialist_research'
  | 'specialist_music_intelligence'
  | 'specialist_creative_direction'
  | 'specialist_art_direction'
  | 'specialist_storyboard'
  | 'specialist_prompt_engineering'
  | 'specialist_quality_control'
  | 'specialist_editing_planning'

const DOCS_BY_PHASE: Record<AiStudioPhaseContext, PermanentKnowledgeDocName[]> = {
  concept_direction: ['MASTER_DIRECTOR.md', 'RESEARCH_PROTOCOL.md', 'CREATIVE_DIRECTION.md'],
  music_and_cuts: ['MASTER_DIRECTOR.md', 'MUSIC_INTELLIGENCE.md', 'EDITING_ENGINE.md'],
  storyboard_and_prompts: [
    'MASTER_DIRECTOR.md',
    'CREATIVE_DIRECTION.md',
    'CONTINUITY_ENGINE.md',
    'PROMPT_ENGINE.md',
  ],
  editing_and_qc: ['MASTER_DIRECTOR.md', 'EDITING_ENGINE.md', 'QUALITY_CONTROL.md'],
  full_audit: [...PERMANENT_KNOWLEDGE_DOCS],
  // Especialistas enxutos (apenas MASTER_DIRECTOR + 1 ou 2 manuais estritamente necessários)
  specialist_research: ['MASTER_DIRECTOR.md', 'RESEARCH_PROTOCOL.md'],
  specialist_music_intelligence: ['MASTER_DIRECTOR.md', 'MUSIC_INTELLIGENCE.md'],
  specialist_creative_direction: ['MASTER_DIRECTOR.md', 'CREATIVE_DIRECTION.md', 'CONTINUITY_ENGINE.md'],
  specialist_art_direction: ['MASTER_DIRECTOR.md', 'CONTINUITY_ENGINE.md', 'CREATIVE_DIRECTION.md'],
  specialist_storyboard: ['MASTER_DIRECTOR.md', 'CREATIVE_DIRECTION.md', 'CONTINUITY_ENGINE.md'],
  specialist_prompt_engineering: ['MASTER_DIRECTOR.md', 'PROMPT_ENGINE.md', 'CONTINUITY_ENGINE.md'],
  specialist_quality_control: ['MASTER_DIRECTOR.md', 'QUALITY_CONTROL.md', 'PROMPT_ENGINE.md'],
  specialist_editing_planning: ['MASTER_DIRECTOR.md', 'EDITING_ENGINE.md', 'MUSIC_INTELLIGENCE.md'],
}

export interface LoadedKnowledgeDocument {
  name: PermanentKnowledgeDocName
  version: string
  sha256: string
  content: string
}

export interface KnowledgeBundle {
  phase: AiStudioPhaseContext
  bundleHash: string
  documents: LoadedKnowledgeDocument[]
  combinedPromptText: string
}

function extractVersionHeader(markdown: string): string {
  const match = /\bvers[aã]o\s*:\s*`?([0-9]+\.[0-9]+(?:\.[0-9]+)?)`?/i.exec(markdown)
  return match?.[1] ?? '1.0.0'
}

export function resolveKnowledgeRefsDir(repoRoot = process.cwd()): string {
  const candidates = [
    path.join(repoRoot, '.agents', 'skills', 'atlas-ai-director', 'references'),
    path.join(process.resourcesPath ?? '', '.agents', 'skills', 'atlas-ai-director', 'references'),
  ]
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c
  }
  return candidates[0]!
}

/**
 * Carrega sempre `MASTER_DIRECTOR.md` + apenas os documentos pertinentes à fase/especialista atual
 * (progressive disclosure), gerando hash determinístico `bundleHash` para auditoria por produção.
 */
export function loadKnowledgeBundle(
  phase: AiStudioPhaseContext,
  options?: { refsDir?: string },
): KnowledgeBundle {
  const refsDir = options?.refsDir ?? resolveKnowledgeRefsDir()
  const requiredNames = DOCS_BY_PHASE[phase]
  const documents: LoadedKnowledgeDocument[] = []

  for (const docName of requiredNames) {
    const fullPath = path.join(refsDir, docName)
    if (!fs.existsSync(fullPath)) {
      throw new Error(`Documento permanente obrigatório ausente: ${docName} (${fullPath})`)
    }
    const content = fs.readFileSync(fullPath, 'utf8').replace(/\r\n/g, '\n').trim()
    const sha256 = crypto.createHash('sha256').update(content, 'utf8').digest('hex')
    documents.push({
      name: docName,
      version: extractVersionHeader(content),
      sha256,
      content,
    })
  }

  const bundleHash = crypto
    .createHash('sha256')
    .update(documents.map((d) => `${d.name}@${d.version}:${d.sha256}`).join('|'), 'utf8')
    .digest('hex')
    .slice(0, 24)

  const combinedPromptText = documents
    .map((d) => `=== ${d.name} (v${d.version}) ===\n${d.content}`)
    .join('\n\n')

  return {
    phase,
    bundleHash,
    documents,
    combinedPromptText,
  }
}
