import fs from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import type {
  NeuralObsidianExportInput,
  NeuralObsidianExportResult,
  NeuralObsidianImportInput,
  NeuralObsidianImportResult,
  NeuralTransferExport,
  NeuralTransferImport,
  NeuralTransferQuery,
  NeuralTransferResult,
} from '../../../shared/neural/contracts'
import {
  NEURAL_ENERGY_LABELS_PT,
  NEURAL_MUSICAL_TRIGGER_LABELS_PT,
} from '../../../shared/neural/cinematography'
import { getDb } from '../../db/database'
import { requireNeuralEnabled } from './NeuralAccessPolicy'
import { listNeuralScopeTargets,resolveNeuralTarget } from './NeuralOwnership'
import { createNeuralMemory,listNeuralLibrary } from './NeuralMemoryLibrary'

const LIMIT=20, MAX_JSON=60000
const item=z.object({title:z.string().trim().min(1).max(180),category:z.string().trim().min(1).max(80),text:z.string().trim().min(1).max(4000)}).strict()
const bundle=z.object({format:z.literal('atlas-neural-memory'),version:z.literal(1),items:z.array(item).max(LIMIT)}).strict()

/** Exportação humana, apenas memórias confirmadas cujo conteúdo é integralmente exibível.
 * Nenhum owner, ID de projeto, estado, origem de ferramenta, segredo auxiliar ou payload arbitrário. */
export function exportNeuralMemories(authenticatedOwner:unknown,input:NeuralTransferQuery):NeuralTransferExport{
  const owner=requireNeuralEnabled(authenticatedOwner,input.expectedAccountId)
  const page=listNeuralLibrary(owner,{...input,status:'confirmed'})
  const entries:Array<z.infer<typeof item>>=[]
  let consumed=0,omitted=0
  for(const memory of page.items.slice(0,LIMIT)){
    if(memory.origin==='web_research'||!memory.reviewable||!memory.text.trim()){consumed++;omitted++;continue}
    const candidate={title:memory.title,category:memory.category,text:memory.text}
    if(JSON.stringify({format:'atlas-neural-memory',version:1,items:[...entries,candidate]},null,2).length>MAX_JSON)break
    entries.push(candidate);consumed++
  }
  const offset=(input.offset??0)+consumed
  return {json:JSON.stringify({format:'atlas-neural-memory',version:1,items:entries},null,2),exported:entries.length,omitted,nextOffset:offset<page.total?offset:null}
}

/** Valida todo o envelope antes da primeira gravação. Toda importação vira candidata
 * no escopo selecionado agora, nunca herda dono/confirmada do pacote. */
export function importNeuralMemories(authenticatedOwner:unknown,input:NeuralTransferImport):NeuralTransferResult{
  const owner=requireNeuralEnabled(authenticatedOwner,input.expectedAccountId)
  const target=resolveNeuralTarget(listNeuralScopeTargets(owner),input.scope,input.targetId)
  if(typeof input.json!=='string'||input.json.length>MAX_JSON)throw new Error('Pacote muito grande; limite de 60.000 caracteres.')
  const parsed=bundle.parse(JSON.parse(input.json))
  const existing=new Set(getDb().prepare('SELECT id FROM ai_studio_memory_items WHERE owner_user_id=? AND scope=?').all(owner,target.scope).map(row=>String(row.id)))
  const result:NeuralTransferResult={created:0,duplicates:0,conflicts:0,failed:0}
  for(const entry of parsed.items){
    try{
      const created=createNeuralMemory(owner,{expectedAccountId:owner,scope:target.scope,targetId:target.id,...entry},'imported_bundle')
      if(existing.has(created.id)) result.duplicates++
      else{existing.add(created.id);result.created++}
    }catch(error){
      if(error instanceof Error&&error.message.includes('Já existe memória'))result.conflicts++
      else result.failed++
    }
  }
  return result
}

function safeObsidianFileName(title: string, fallbackId: string): string {
  const cleaned = title
    .normalize('NFKC')
    .replace(/[<>:"/\\|?*\p{Cc}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 96)
  return `${cleaned || fallbackId}.md`
}

function escapeYamlScalar(value: string): string {
  return JSON.stringify(value.replace(/\r?\n/g, ' ').trim())
}

/**
 * Exportação local para Vault Obsidian em Markdown com frontmatter YAML + wikilinks.
 * Zero rede; nunca grava segredos, IDs privados de conta ou caminhos externos.
 */
export function exportNeuralMemoriesToObsidian(
  authenticatedOwner: unknown,
  input: NeuralObsidianExportInput,
): NeuralObsidianExportResult {
  const owner = requireNeuralEnabled(authenticatedOwner, input.expectedAccountId)
  const page = listNeuralLibrary(owner, {
    expectedAccountId: input.expectedAccountId,
    scope: input.scope,
    targetId: input.targetId,
    status: 'confirmed',
  })

  const notes: Array<{ fileName: string; markdown: string }> = []
  const usedNames = new Set<string>()
  for (const card of page.items) {
    if (card.origin === 'web_research' || !card.reviewable || !card.text.trim()) continue
    let fileName = safeObsidianFileName(card.title, card.id.slice(0, 8))
    if (usedNames.has(fileName.toLowerCase())) {
      fileName = safeObsidianFileName(`${card.title} (${card.id.slice(0, 6)})`, card.id.slice(0, 8))
    }
    usedNames.add(fileName.toLowerCase())

    const c = card.cinematography
    const yamlLines = [
      '---',
      'atlas_neural_schema: 1',
      `title: ${escapeYamlScalar(card.title)}`,
      `category: ${escapeYamlScalar(card.category)}`,
      `scope: ${card.scope}`,
      `updated_at: ${escapeYamlScalar(card.updatedAt)}`,
      ...(c
        ? [
            `framing: ${c.observed.framing}`,
            `camera_height: ${c.observed.cameraHeight}`,
            `camera_angle: ${c.observed.cameraAngle}`,
            `energy: [${c.inferred.energyRange.join(', ')}]`,
            `musical_triggers: [${c.inferred.musicalTriggers.join(', ')}]`,
            `instruments: [${c.observed.instrumentsVisible.join(', ')}]`,
            `application_layer: ${c.inferred.applicationLayer}`,
            `recommended_engine: ${c.inferred.recommendedEngine}`,
          ]
        : []),
      'tags: [atlas-neural, cinematografia]',
      '---',
    ]

    const links = c
      ? [
          `[[${c.observed.framingLabel}]]`,
          ...c.observed.instrumentsVisible.map((i) => `[[Instrumento - ${i}]]`),
          ...c.inferred.musicalTriggers.map((t) => `[[${NEURAL_MUSICAL_TRIGGER_LABELS_PT[t] ?? t}]]`),
          ...c.inferred.energyRange.map((e) => `[[Energia - ${NEURAL_ENERGY_LABELS_PT[e] ?? e}]]`),
        ]
      : [`[[${card.category}]]`]

    const bodyLines = c
      ? [
          `# ${card.title}`,
          '',
          `> ${c.techniqueSummary}`,
          '',
          `Conexões: ${links.join(' · ')}`,
          '',
          '## Observado na imagem',
          `- **Enquadramento:** ${c.observed.framingLabel} (\`${c.observed.framing}\`)`,
          `- **Posição da câmera:** ${c.observed.cameraPosition} (altura: ${c.observed.cameraHeight}, ângulo: ${c.observed.cameraAngle})`,
          `- **Composição e foco:** ${c.observed.composition} (${c.observed.depthOfField})`,
          `- **Expressões e ações:** ${c.observed.subjectsAndActions}`,
          `- **Interação artista-plateia:** ${c.observed.artistAudienceInteraction}`,
          `- **Iluminação e atmosfera:** ${c.observed.lightingAndAtmosphere}`,
          `- **Energia observada:** ${NEURAL_ENERGY_LABELS_PT[c.observed.observedEnergy]} · Emoção: ${c.observed.emotionalTone.join(', ')}`,
          '',
          '## Inferência e aplicação musical',
          `- **Gatilhos musicais:** ${c.inferred.musicalTriggers.map((t) => NEURAL_MUSICAL_TRIGGER_LABELS_PT[t] ?? t).join(', ')}`,
          `- **Movimento sugerido:** ${c.inferred.suggestedCameraMotion}`,
          `- **Duração sugerida:** ${c.inferred.suggestedDurationSec.min} a ${c.inferred.suggestedDurationSec.max}s (ajustável conforme a música)`,
          `- **Motor recomendado:** \`${c.inferred.recommendedEngine}\` (\`${c.inferred.applicationLayer}\`)`,
          '',
          '## Restrições de continuidade (Neural Continuity)',
          ...c.inferred.continuityConstraints.map((rule) => `- ${rule}`),
        ]
      : [`# ${card.title}`, '', `Conexões: ${links.join(' · ')}`, '', card.text]

    notes.push({ fileName, markdown: [...yamlLines, '', ...bodyLines, ''].join('\n') })
  }

  const writtenFiles: string[] = []
  if (input.vaultFolderPath && input.vaultFolderPath.trim()) {
    const rootDir = path.resolve(input.vaultFolderPath.trim())
    const targetDir = path.join(rootDir, 'Atlas Neural')
    fs.mkdirSync(targetDir, { recursive: true })
    for (const note of notes) {
      const dest = path.resolve(targetDir, note.fileName)
      if (!dest.startsWith(targetDir + path.sep)) continue
      fs.writeFileSync(dest, note.markdown, 'utf8')
      writtenFiles.push(dest)
    }
  }

  return { notes, writtenFiles, exportedCount: notes.length }
}

/**
 * Importação local de notas Markdown do Obsidian como memórias CANDIDATAS (nunca auto-confirma).
 */
export function importNeuralMemoriesFromObsidian(
  authenticatedOwner: unknown,
  input: NeuralObsidianImportInput,
): NeuralObsidianImportResult {
  const owner = requireNeuralEnabled(authenticatedOwner, input.expectedAccountId)
  const target = resolveNeuralTarget(listNeuralScopeTargets(owner), input.scope, input.targetId)
  const existing = new Set(
    getDb()
      .prepare('SELECT id FROM ai_studio_memory_items WHERE owner_user_id=? AND scope=?')
      .all(owner, target.scope)
      .map((row) => String(row.id)),
  )
  const result: NeuralObsidianImportResult = { created: 0, duplicates: 0, conflicts: 0, failed: 0 }

  for (const note of input.markdownNotes.slice(0, 40)) {
    try {
      const raw = String(note.markdown ?? '').trim()
      if (!raw || raw.length > 20_000) {
        result.failed += 1
        continue
      }
      let title = path.basename(note.fileName || 'Nota Obsidian', '.md').trim()
      let category = 'Direção'
      let body = raw

      const fm = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw)
      if (fm) {
        const header = fm[1] ?? ''
        body = (fm[2] ?? '').trim()
        const tMatch = /^title:\s*(.+)$/m.exec(header)
        const cMatch = /^category:\s*(.+)$/m.exec(header)
        if (tMatch?.[1]) title = tMatch[1].trim().replace(/^["']|["']$/g, '')
        if (cMatch?.[1]) category = cMatch[1].trim().replace(/^["']|["']$/g, '')
      }
      const h1 = /^#\s+(.+)$/m.exec(body)
      if (h1?.[1] && (!title || title === 'Nota Obsidian')) {
        title = h1[1].trim()
      }
      const cleanText = body
        .replace(/^#\s+.+$/m, '')
        .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, a, b) => String(b || a))
        .trim()
        .slice(0, 3900)
      if (!title || !cleanText) {
        result.failed += 1
        continue
      }

      const created = createNeuralMemory(
        owner,
        {
          expectedAccountId: owner,
          scope: target.scope,
          targetId: target.id,
          title: title.slice(0, 180),
          category: category.slice(0, 80),
          text: cleanText,
        },
        'imported_bundle',
      )
      if (existing.has(created.id)) result.duplicates += 1
      else {
        existing.add(created.id)
        result.created += 1
      }
    } catch (error) {
      if (error instanceof Error && error.message.includes('Já existe memória')) result.conflicts += 1
      else result.failed += 1
    }
  }
  return result
}
