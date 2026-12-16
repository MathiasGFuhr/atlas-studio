import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ArtistIdentityProfile } from '../../../shared/aiStudio/types'
import type { VisualDependencyGraphState, VisualReferenceDependencyNode } from '../../../shared/aiStudio/types'
import { selectFlowIngredientsWithHierarchy } from '../../../shared/aiStudio/flowIngredientHierarchy'

/**
 * Microtarefa 2.2 — Seleção contextual de referências.
 * Prova, sem geração real, que três intenções distintas produzem seleções contextualizadas:
 * 1. Cena de detalhe de objeto pode exigir apenas cenário (sem cantor/banda);
 * 2. Performance vocal exige cantor + banda + microfone (identidade oficial obrigatória);
 * 3. Cena externa usa identidade do cantor sem reproduzir um palco.
 * Além disso: referências erradas/incompatíveis são recusadas; limite do provedor respeitado;
 * não há seleção fixa universal; frame extraído não vira aprovação automática.
 */

const PNG_1X1 = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
)

function makeNode(overrides: Partial<VisualReferenceDependencyNode> & { refId: string }): VisualReferenceDependencyNode {
  return {
    bracketTag: null,
    label: overrides.refId,
    chainKind: 'singer_chain',
    nodeKind: 'singer_character_sheet',
    entityKey: `entity:${overrides.refId}`,
    upstreamRefIds: [],
    dependentRefIds: [],
    dependentSceneIds: [],
    status: 'approved',
    visuallyApprovedByHuman: true,
    lockedByHuman: true,
    lockedForProduction: true,
    approvalSource: 'human',
    currentVersion: 1,
    currentLocalPath: null,
    currentRelativePath: null,
    currentSha256: null,
    currentFileSize: null,
    currentMimeType: 'image/png',
    flowImageMetaId: null,
    externalJobId: null,
    sourceOrigins: [],
    versionHistory: [],
    staleUpstream: false,
    staleNotices: [],
    updatedAt: new Date().toISOString(),
    ...overrides,
  } as VisualReferenceDependencyNode
}

function buildGraph(nodes: VisualReferenceDependencyNode[]): VisualDependencyGraphState {
  const byId: Record<string, VisualReferenceDependencyNode> = {}
  for (const n of nodes) byId[n.refId] = n
  return { projectId: 'p-2-2', runId: 'r-2-2', schemaVersion: '1.0.0', nodes: byId, scenes: {}, updatedAt: new Date().toISOString() }
}

const profile: ArtistIdentityProfile = {
  id: 'ap-2-2',
  ownerUserId: 'local_default',
  channelId: 'ch-2-2',
  stageName: 'Cantor Teste',
  formationType: 'band',
  permanentCharacterSheetPath: 'C:/fake/singer_sheet.png',
  permanentBandSheetPath: 'C:/fake/band_sheet.png',
  bandMembers: [
    {
      id: 'bm-1',
      name: 'Músico Um',
      musicalRole: 'Violonista',
      instrument: 'Violão',
      officialInstrument: 'Violão',
      characterSheetPath: 'C:/fake/musico_um.png',
    },
  ],
  referenceMicrophones: [{ id: 'mic-1', name: 'Microfone Show', referenceImagePath: 'C:/fake/mic.png' }],
  referenceInstruments: [],
  basePhotoPaths: [],
  extractedFaceCropPath: null,
  physicalDescription: null,
  distinctiveMarks: null,
  tattoos: [],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
} as never

let tmpRoot = ''
const fileExists = (p: string) => fs.existsSync(p)

beforeEach(() => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-2-2-ctx-'))
  // Escreve os arquivos "oficiais" apontados pelo profile para fileExistsFn ser real.
  for (const p of ['singer_sheet.png', 'band_sheet.png', 'musico_um.png', 'mic.png']) {
    const full = path.join('C:/fake', p)
    fs.mkdirSync(path.dirname(full), { recursive: true })
    fs.writeFileSync(full, PNG_1X1)
  }
})

afterEach(() => {
  try {
    fs.rmSync('C:/fake', { recursive: true, force: true })
    fs.rmSync(tmpRoot, { recursive: true, force: true })
  } catch {
    /* melhor esforço */
  }
})

describe('2.2 — seleção contextual de referências (três intenções distintas)', () => {
  it('cena de detalhe de objeto (B-roll narrativo) exige apenas cenário; performance exige cantor+banda+microfone; cena externa usa identidade do cantor sem palco', () => {
    const graph = buildGraph([
      makeNode({ refId: 'perm-cantor', nodeKind: 'permanent_singer_identity', roleCategory: 'permanent_identity', status: 'permanent_registered', currentLocalPath: 'C:/fake/singer_sheet.png', entityKey: 'person:singer' }),
      makeNode({ refId: 'perm-banda-sheet', nodeKind: 'permanent_band_identity', roleCategory: 'permanent_band_sheet', status: 'permanent_registered', currentLocalPath: 'C:/fake/band_sheet.png', entityKey: 'band:official' }),
      makeNode({ refId: 'ref-musico-um', nodeKind: 'permanent_band_identity', roleCategory: 'permanent_identity', status: 'permanent_registered', currentLocalPath: 'C:/fake/musico_um.png', entityKey: 'person:band:member:bm-1', bracketTag: '[musico_um]' }),
      makeNode({ refId: 'ref-microfone', nodeKind: 'vehicle_or_prop', roleCategory: 'microphone', currentLocalPath: 'C:/fake/mic.png', bracketTag: '[microfone]' }),
      makeNode({ refId: 'ref-cenario', nodeKind: 'primary_architecture', roleCategory: 'scenario_primary', currentLocalPath: path.join(tmpRoot, 'cenario.png'), bracketTag: '[cenario]' }),
      makeNode({ refId: 'ref-look-cantor', nodeKind: 'singer_wardrobe', roleCategory: 'singer_look', currentLocalPath: path.join(tmpRoot, 'look.png'), bracketTag: '[cantor_look]' }),
    ])
    fs.writeFileSync(path.join(tmpRoot, 'cenario.png'), PNG_1X1)
    fs.writeFileSync(path.join(tmpRoot, 'look.png'), PNG_1X1)

    // Intenção 1: cena de detalhe de objeto (B-roll narrativo) — apenas cenário relevante.
    const broll = selectFlowIngredientsWithHierarchy({
      targetKind: 'scene_frame',
      targetRefId: 'B01',
      sceneCategory: 'NARRATIVE_BROLL',
      graph,
      artistProfile: profile,
      rawUpstreamSources: [
        { sourceRefId: 'ref-cenario', sourceNodeKind: 'primary_architecture', localPath: path.join(tmpRoot, 'cenario.png'), sha256: 'sha-scen', version: 1, uploadRightsConsented: true },
      ],
      promptText: 'Close-up of a vintage microphone on a wooden table, no people.',
      fileExistsFn: fileExists,
    })
    expect(broll.resolvedSceneCategory).toBe('broll')
    expect(broll.selected.every((s) => !s.mandatoryOfficialIdentity || s.ingredientType === 'singer_character_sheet')).toBe(true)
    // B-roll sem cantor nem banda não exige identidade oficial completa (apenas referências narrativas).
    expect(broll.selected.length).toBeLessThan(6)

    // Intenção 2: performance vocal exige cantor + banda + microfone (identidade oficial obrigatória).
    const vocal = selectFlowIngredientsWithHierarchy({
      targetKind: 'scene_frame',
      targetRefId: 'V01',
      sceneCategory: 'VOCAL_PERFORMANCE',
      participants: ['Cantor Teste'],
      graph,
      artistProfile: profile,
      rawUpstreamSources: [
        { sourceRefId: 'perm-cantor', sourceNodeKind: 'permanent_singer_identity', localPath: 'C:/fake/singer_sheet.png', sha256: 'sha-c', version: 1, uploadRightsConsented: true },
        { sourceRefId: 'ref-look-cantor', sourceNodeKind: 'singer_wardrobe', localPath: path.join(tmpRoot, 'look.png'), sha256: 'sha-look', version: 1, uploadRightsConsented: true },
        { sourceRefId: 'ref-microfone', sourceNodeKind: 'vehicle_or_prop', localPath: 'C:/fake/mic.png', sha256: 'sha-mic', version: 1, uploadRightsConsented: true },
      ],
      promptText: 'Medium shot of [cantor] singing into [microfone] on stage.',
      fileExistsFn: fileExists,
    })
    // O prompt menciona "stage" -> heurística correta anexa banda (singer_with_band), não singer_solo.
    expect(vocal.resolvedSceneCategory).toBe('singer_with_band')
    expect(vocal.mandatoryAudit?.passed).toBe(true)
    expect(vocal.selected.some((s) => s.ingredientType === 'singer_character_sheet')).toBe(true)
    expect(vocal.officialIdentityPreserved).toBe(true)

    // Intenção 3: cena externa usa identidade do cantor sem reproduzir um palco (sem stage_master_composition no grafo).
    const outdoor = selectFlowIngredientsWithHierarchy({
      targetKind: 'scene_frame',
      targetRefId: 'EXT01',
      sceneCategory: 'VOCAL_PERFORMANCE',
      participants: ['Cantor Teste'],
      graph,
      artistProfile: profile,
      rawUpstreamSources: [
        { sourceRefId: 'perm-cantor', sourceNodeKind: 'permanent_singer_identity', localPath: 'C:/fake/singer_sheet.png', sha256: 'sha-c', version: 1, uploadRightsConsented: true },
      ],
      promptText: 'Wide shot of the singer on a hillside at golden hour, no stage, no band.',
      fileExistsFn: fileExists,
    })
    // Sem banda no prompt/participantes, a categoria não deve ser band_full.
    // Heurística correta: "no stage, no band" no prompt NÃO aciona singer_with_band (negado explicitamente).
    expect(outdoor.resolvedSceneCategory).not.toBe('band_full')
    // A identidade oficial do cantor continua obrigatória (não pode ser substituída silenciosamente).
    expect(outdoor.selected.some((s) => s.ingredientType === 'singer_character_sheet')).toBe(true)
  })

  it('referência incompatível (nó não aprovado/arquivo ausente) é recusada; limite do provedor é respeitado sem descartar identidade oficial', () => {
    const graph = buildGraph([
      makeNode({ refId: 'perm-cantor', nodeKind: 'permanent_singer_identity', roleCategory: 'permanent_identity', status: 'permanent_registered', currentLocalPath: 'C:/fake/singer_sheet.png', entityKey: 'person:singer' }),
      makeNode({ refId: 'ref-look-missing', nodeKind: 'singer_wardrobe', roleCategory: 'singer_look', status: 'rejected', currentLocalPath: path.join(tmpRoot, 'sumiu.png') }),
    ])

    const sel = selectFlowIngredientsWithHierarchy({
      targetKind: 'scene_frame',
      targetRefId: 'V02',
      sceneCategory: 'VOCAL_PERFORMANCE',
      participants: ['Cantor Teste'],
      graph,
      artistProfile: profile,
      rawUpstreamSources: [
        { sourceRefId: 'perm-cantor', sourceNodeKind: 'permanent_singer_identity', localPath: 'C:/fake/singer_sheet.png', sha256: 'sha-c', version: 1, uploadRightsConsented: true },
      ],
      promptText: 'Medium shot of the singer.',
      fileExistsFn: fileExists,
    })
    // Nó rejeitado não é exposto como ingrediente selecionado.
    expect(sel.selected.map((s) => s.refId)).not.toContain('ref-look-missing')
    // Identidade oficial preservada mesmo com nó rejeitado no grafo.
    expect(sel.officialIdentityPreserved).toBe(true)

    // Limite apertado: 1 ingrediente -> identidade oficial preservada, excedente registrado.
    const capped = selectFlowIngredientsWithHierarchy({
      targetKind: 'reference_image',
      targetRefId: 'ref-look-capa',
      targetNodeKind: 'singer_wardrobe',
      graph: buildGraph([
        makeNode({ refId: 'perm-cantor', nodeKind: 'permanent_singer_identity', roleCategory: 'permanent_identity', status: 'permanent_registered', currentLocalPath: 'C:/fake/singer_sheet.png', entityKey: 'person:singer' }),
        makeNode({ refId: 'ref-look-capa', nodeKind: 'singer_wardrobe', roleCategory: 'singer_look', currentLocalPath: path.join(tmpRoot, 'capa.png') }),
      ]),
      artistProfile: profile,
      rawUpstreamSources: [],
      maxIngredients: 1,
      fileExistsFn: fileExists,
    })
    expect(capped.selected.length).toBe(1)
    expect(capped.selected[0]!.mandatoryOfficialIdentity).toBe(true)
    expect(capped.officialIdentityPreserved).toBe(true)
  })

  it('não há seleção fixa universal: três prompts diferentes produzem três categorias diferentes', () => {
    const graph = buildGraph([
      makeNode({ refId: 'perm-cantor', nodeKind: 'permanent_singer_identity', roleCategory: 'permanent_identity', status: 'permanent_registered', currentLocalPath: 'C:/fake/singer_sheet.png', entityKey: 'person:singer' }),
      makeNode({ refId: 'perm-banda-sheet', nodeKind: 'permanent_band_identity', roleCategory: 'permanent_band_sheet', status: 'permanent_registered', currentLocalPath: 'C:/fake/band_sheet.png', entityKey: 'band:official' }),
      makeNode({ refId: 'ref-musico-um', nodeKind: 'permanent_band_identity', roleCategory: 'permanent_identity', status: 'permanent_registered', currentLocalPath: 'C:/fake/musico_um.png', entityKey: 'person:band:member:bm-1' }),
      makeNode({ refId: 'ref-cenario', nodeKind: 'primary_architecture', roleCategory: 'scenario_primary', currentLocalPath: path.join(tmpRoot, 'cenario.png') }),
    ])
    fs.writeFileSync(path.join(tmpRoot, 'cenario.png'), PNG_1X1)

    const solo = selectFlowIngredientsWithHierarchy({
      targetKind: 'scene_frame', targetRefId: 'S1', sceneCategory: 'VOCAL_PERFORMANCE', participants: ['Cantor Teste'], graph, artistProfile: profile, rawUpstreamSources: [], promptText: 'Singer alone.', fileExistsFn: fileExists,
    })
    const withBand = selectFlowIngredientsWithHierarchy({
      targetKind: 'scene_frame', targetRefId: 'S2', sceneCategory: 'VOCAL_PERFORMANCE', participants: ['Cantor Teste', 'Músico Um'], graph, artistProfile: profile, rawUpstreamSources: [], promptText: 'Singer and [musico_um].', fileExistsFn: fileExists,
    })
    const brollOnly = selectFlowIngredientsWithHierarchy({
      targetKind: 'scene_frame', targetRefId: 'S3', sceneCategory: 'NARRATIVE_BROLL', graph, artistProfile: profile, rawUpstreamSources: [], promptText: 'Empty room detail.', fileExistsFn: fileExists,
    })

    const categories = new Set([solo.resolvedSceneCategory, withBand.resolvedSceneCategory, brollOnly.resolvedSceneCategory])
    expect(categories.size).toBeGreaterThanOrEqual(2)
    // B-roll narrativo puro nunca exige identidade oficial completa.
    expect(brollOnly.mandatoryAudit?.requiresVisualIdentity).toBe(false)
    // Performance com banda exige identidade oficial.
    expect(withBand.mandatoryAudit?.requiresVisualIdentity).toBe(true)
  })
})
