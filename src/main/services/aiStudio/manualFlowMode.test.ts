import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import type { AiStudioIpcStoryboardScene } from '../../../shared/aiStudio/ipcTypes'
import { manualFlowBlockReason, runUsesManualFlow } from '../../../shared/aiStudio/manualFlowMode'
import { buildManualFlowFolderSheet, buildManualFlowKitMarkdown, numberManualFlowPrompt } from '../../../shared/aiStudio/manualFlowKit'
import {
  normalizeAiStudioGenerationMode,
  setAutomaticFlowGenerationEnabled,
  type AiStudioSceneAssetRecord,
} from '../../../shared/aiStudio/types'
import type { VisualDependencyGraphState, VisualReferenceDependencyNode } from '../../../shared/aiStudio/visualDependencyEngine'
import { createIsolatedTestDb, makeTinyPng } from './aiStudioTestDb'

let activeDb: AppDatabase | null = null
let tempRoot = ''

vi.mock('../../db/database', () => ({
  getDb: () => {
    if (!activeDb) throw new Error('Test DB not initialized')
    return activeDb
  },
  flushDatabasePersist: () => undefined,
}))

vi.mock('../../paths', () => ({
  getUserDataPath: () => tempRoot || os.tmpdir(),
  getDatabasePath: () => path.join(tempRoot || os.tmpdir(), 'atlas-test.db'),
}))

import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { AtlasToolsExecutor } from './AtlasToolsExecutor'
import { AiStudioProductionOrchestrator } from './AiStudioProductionOrchestrator'
import {
  buildManualFlowKit,
  buildManualFlowKitReferences,
  leadingSceneCode,
  leadingSceneNumber,
  scanManualFlowFolder,
  writeManualFlowKit,
} from './ManualFlowKitService'

function scene(partial: Partial<AiStudioIpcStoryboardScene> & { sceneNumber: number }): AiStudioIpcStoryboardScene {
  return {
    id: `scene-${partial.sceneNumber}`,
    runId: 'run-1',
    projectId: 'proj-1',
    sceneKind: 'vocal_lipsync',
    intervalClass: 'lead_vocal',
    requiresLipSync: true,
    editStartSec: 0,
    editEndSec: 4,
    genStartSec: 0,
    genEndSec: 4.5,
    syncOffsetSec: 0,
    flowPrompt: 'Singer on a porch at sunset, medium close-up.',
    ltxPrompt: 'The singer sings softly, subtle head movement.',
    veoPrompt: '',
    attributes: {},
    updatedAt: '2026-12-10T00:00:00.000Z',
    ...partial,
  }
}

function frameAsset(sceneNumber: number, localPath: string, approvalStatus: AiStudioSceneAssetRecord['approvalStatus']) {
  return {
    sceneNumber,
    assetRole: 'frame_image',
    localPath,
    approvalStatus,
  } as AiStudioSceneAssetRecord
}

function refNode(partial: Partial<VisualReferenceDependencyNode> & { refId: string; label: string }): VisualReferenceDependencyNode {
  return {
    bracketTag: null,
    chainKind: 'scenario',
    nodeKind: 'stage_master_composition',
    entityKey: partial.refId,
    upstreamRefIds: [],
    dependentRefIds: [],
    dependentSceneIds: [],
    status: 'planned',
    visuallyApprovedByHuman: false,
    lockedByHuman: false,
    currentVersion: 0,
    currentLocalPath: null,
    currentRelativePath: null,
    currentSha256: null,
    currentFileSize: null,
    currentMimeType: null,
    flowImageMetaId: null,
    externalJobId: null,
    sourceOrigins: [],
    versionHistory: [],
    staleUpstream: false,
    staleNotices: [],
    updatedAt: '2026-12-10T00:00:00.000Z',
    ...partial,
  } as VisualReferenceDependencyNode
}

describe('modo manual do Flow: bloqueios', () => {
  it('bloqueia só o que o usuário escolheu gerar à mão', () => {
    const sceneManual = { sceneGenerationMode: 'manual_flow' as const, referenceGenerationMode: 'automatic' as const }
    expect(manualFlowBlockReason(sceneManual, 'scene_frame')).toMatch(/^MANUAL_FLOW_MODE/)
    expect(manualFlowBlockReason(sceneManual, 'broll_video')).toMatch(/B-roll/)
    expect(manualFlowBlockReason(sceneManual, 'reference_image')).toBeNull()

    const refsManual = { sceneGenerationMode: 'automatic' as const, referenceGenerationMode: 'manual_flow' as const }
    expect(manualFlowBlockReason(refsManual, 'reference_image')).toMatch(/^MANUAL_FLOW_MODE/)
    expect(manualFlowBlockReason(refsManual, 'scene_frame')).toBeNull()

    expect(manualFlowBlockReason({}, 'scene_frame')).toBeNull()
    expect(runUsesManualFlow({})).toBe(false)
    expect(runUsesManualFlow(refsManual)).toBe(true)
  })
})

describe('kit de prompts', () => {
  let dir = ''
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-manual-kit-'))
  })
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('monta cenas com prompts vinculados e status, e grava Lipsync e Broll sem apagar o que o usuário salvou', () => {
    const projectFolder = path.join(dir, 'projeto')
    fs.mkdirSync(path.join(projectFolder, '01_Audio'), { recursive: true })
    fs.writeFileSync(path.join(projectFolder, '01_Audio', '01_scene_01_gen.wav'), 'wav')
    const singerRef = path.join(dir, 'cantor.png')
    fs.writeFileSync(singerRef, makeTinyPng(64, 64))
    const importedFrame = path.join(dir, 'frame2.png')
    fs.writeFileSync(importedFrame, makeTinyPng(64, 64))

    const kit = buildManualFlowKit({
      run: {
        id: 'run-1',
        aspectRatio: '16:9',
        imageModel: 'Nano Banana Pro',
        brollModel: 'Veo 3.1 - Fast',
        sceneGenerationMode: 'manual_flow',
        referenceGenerationMode: 'automatic',
      },
      projectName: 'Abba, Pai',
      projectFolderPath: projectFolder,
      scenes: [
        scene({
          sceneNumber: 2,
          sceneKind: 'broll',
          requiresLipSync: false,
          veoPrompt: 'Slow dolly over the wheat field.',
          attributes: { sceneId: 'B01', category: 'NARRATIVE_BROLL', musicalSection: 'Ponte' },
        }),
        scene({
          sceneNumber: 1,
          attributes: { sceneId: 'V01', musicalSection: 'Verso 1', lyricExcerpt: 'Quando o dia amanhecer' },
        }),
      ],
      assets: [frameAsset(2, importedFrame, 'pending')],
      graph: null,
      planScene: (s) =>
        s.sceneNumber === 1
          ? {
              allowed: true,
              boundPrompt: '[cantor] Singer on a porch at sunset.',
              ingredients: [
                { refId: 'r1', alias: '[cantor]', label: 'Cantor oficial', fileName: 'cantor.png', localPath: singerRef, mandatory: true },
              ],
              warnings: [],
            }
          : { allowed: false, message: 'Cenário ainda não aprovado.' },
      now: () => new Date('2026-12-10T12:00:00.000Z'),
    })

    expect(kit.scenes.map((s) => s.sceneNumber)).toEqual([1, 2])
    const [vocal, broll] = kit.scenes
    expect(vocal!.sceneCode).toBe('V01')
    // O número da lista vai na frente do prompt: o Flow nomeia o arquivo baixado a partir dele.
    expect(vocal!.imagePrompt).toBe('01 - [cantor] Singer on a porch at sunset.')
    expect(vocal!.lipsyncPrompt).toBe('The singer sings softly, subtle head movement.')
    expect(vocal!.videoPrompt).toBe('')
    expect(vocal!.status).toBe('needs_image')
    expect(vocal!.slot).toBe(1)
    expect(vocal!.saveAs).toBe('Lipsync\\01.png')
    expect(broll!.slot).toBe(1)
    expect(broll!.saveAs).toBe('Broll\\01.png')
    expect(broll!.videoSaveAs).toBe('Broll\\01.mp4')
    expect(vocal!.lyricExcerpt).toBe('Quando o dia amanhecer')

    expect(broll!.isBroll).toBe(true)
    expect(broll!.imagePrompt).toBe('01 - Singer on a porch at sunset, medium close-up.')
    expect(broll!.videoPrompt).toBe('01 - Slow dolly over the wheat field.')
    expect(broll!.status).toBe('needs_video')
    expect(broll!.warnings[0]).toMatch(/Cenário ainda não aprovado/)
    expect(kit.references).toEqual([])
    expect(kit.defaultExportFolder).toBe(path.join(projectFolder, '00_Flow'))

    expect(buildManualFlowFolderSheet(kit.scenes, 'performance')).toContain('[cantor] Cantor oficial (obrigatório)')
    // Cantor e banda nunca ficam junto com os B-rolls: seções separadas, cada uma com a sua pasta.
    const md = buildManualFlowKitMarkdown(kit)
    expect(md).toContain('Slow dolly over the wheat field.')
    const perfSection = md.indexOf('## Cantor e banda · pasta Lipsync')
    const brollSection = md.indexOf('## B-roll · pasta Broll')
    expect(perfSection).toBeGreaterThan(-1)
    expect(brollSection).toBeGreaterThan(perfSection)
    for (const sc of kit.scenes) {
      const at = md.indexOf(`### ${sc.saveAs}`)
      expect(at).toBeGreaterThan(-1)
      if (sc.isBroll) expect(at).toBeGreaterThan(brollSection)
      else expect(at).toBeLessThan(brollSection)
    }

    const out = path.join(dir, 'kit')
    const userFrame = path.join(out, 'Lipsync', '01.png')
    fs.mkdirSync(path.dirname(userFrame), { recursive: true })
    fs.writeFileSync(userFrame, 'gerada no flow')

    const result = writeManualFlowKit(kit, out)
    expect(result.sceneFolders).toBe(2)
    expect(result.copiedReferenceImages).toBe(1)
    expect(result.copiedAudioCuts).toBe(0)
    expect(fs.readFileSync(userFrame, 'utf8')).toBe('gerada no flow')
    // Performances: uma pasta só, sem subpasta por cena.
    const sheet = fs.readFileSync(path.join(out, 'Lipsync', 'PROMPTS.txt'), 'utf8')
    expect(sheet).toContain('01.png · V01 · Lipsync')
    expect(sheet).toContain('[cantor] Singer on a porch at sunset.')
    expect(fs.existsSync(path.join(out, 'Lipsync', '_ingredientes', 'cantor - Cantor oficial.png'))).toBe(true)
    expect(fs.existsSync(path.join(out, 'Cenas', '01 - V01 lipsync'))).toBe(false)
    const brollSheet = fs.readFileSync(path.join(out, 'Broll', 'PROMPTS.txt'), 'utf8')
    expect(brollSheet).toContain('01.png + 01.mp4 · B01 · B-roll')
    expect(brollSheet).toContain('Slow dolly over the wheat field.')
    expect(fs.existsSync(path.join(out, 'Cenas'))).toBe(false)
    expect(fs.existsSync(path.join(out, 'LEIA-ME.txt'))).toBe(true)
    expect(fs.existsSync(path.join(out, 'roteiro_prompts.md'))).toBe(true)

    // Regravar o kit não recopia o ingrediente: no mesmo disco ele é um hard link do original.
    const ingredient = path.join(out, 'Lipsync', '_ingredientes', 'cantor - Cantor oficial.png')
    const before = fs.statSync(ingredient)
    writeManualFlowKit(kit, out)
    const after = fs.statSync(ingredient)
    expect(after.mtimeMs).toBe(before.mtimeMs)
    expect(after.nlink).toBeGreaterThanOrEqual(2)
  })

  it('lista referências manuais em ordem de dependência, sem as permanentes', () => {
    const graph: VisualDependencyGraphState = {
      projectId: 'p',
      runId: 'r',
      schemaVersion: '1.0.0',
      scenes: {},
      updatedAt: '2026-12-10T00:00:00.000Z',
      nodes: {
        perm: refNode({ refId: 'perm', label: 'Cantor oficial', status: 'permanent_registered', plannedPrompt: 'x' }),
        stage: refNode({ refId: 'stage', label: 'Palco', upstreamRefIds: ['base'], plannedPrompt: 'Stage wide shot.' }),
        base: refNode({ refId: 'base', label: 'Alpendre', plannedPrompt: 'Porch architecture.' }),
        noPrompt: refNode({ refId: 'noPrompt', label: 'Sem prompt' }),
      },
    }
    const refs = buildManualFlowKitReferences(graph)
    expect(refs.map((r) => r.refId)).toEqual(['base', 'stage'])
    expect(refs[1]!.upstream).toEqual([{ refId: 'base', label: 'Alpendre', localPath: null }])
    expect(refs[0]!.folderName).toBe('R01 - Alpendre')
  })
})

describe('volta do Flow: leitura da pasta', () => {
  let dir = ''
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-manual-scan-'))
  })
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('reconhece o número da cena no início do nome', () => {
    expect(leadingSceneNumber('01 - V01 lipsync')).toBe(1)
    expect(leadingSceneNumber('3')).toBe(3)
    expect(leadingSceneNumber('12_broll')).toBe(12)
    expect(leadingSceneNumber('00 - Referencias')).toBeNull()
    expect(leadingSceneNumber('capa')).toBeNull()
    expect(leadingSceneNumber('2024show')).toBeNull()
  })

  it('lê a pasta única Lipsync pela ordem das performances (01 = 1ª performance, pulando os B-rolls)', () => {
    fs.mkdirSync(path.join(dir, 'Lipsync', '_ingredientes'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'Lipsync', '01.png'), 'p1')
    fs.writeFileSync(path.join(dir, 'Lipsync', '2.jpg'), 'p2')
    fs.writeFileSync(path.join(dir, 'Lipsync', '07.png'), 'fora da lista')
    fs.writeFileSync(path.join(dir, 'Lipsync', 'PROMPTS.txt'), 'lista')
    fs.writeFileSync(path.join(dir, 'Lipsync', '_ingredientes', '01.png'), 'ingrediente')
    const scenes = [
      { sceneNumber: 1, sceneCode: 'V01', isBroll: false },
      { sceneNumber: 2, sceneCode: 'B01', isBroll: true },
      { sceneNumber: 3, sceneCode: 'I01', isBroll: false },
    ]
    const fromRoot = scanManualFlowFolder({ folderPath: dir, scenes, assets: [] })
    expect(fromRoot.matches.map((m) => [m.sceneNumber, path.basename(m.imagePath ?? '')])).toEqual([
      [1, '01.png'],
      [3, '2.jpg'],
    ])
    expect(fromRoot.unknownEntries).toContain('Lipsync/07.png')
    // Selecionar a própria pasta Lipsync também funciona.
    const fromLipsync = scanManualFlowFolder({ folderPath: path.join(dir, 'Lipsync'), scenes, assets: [] })
    expect(fromLipsync.matches.map((m) => m.sceneNumber)).toEqual([1, 3])
  })

  it('lê a pasta única Broll: 01.png e 01.mp4 são o 1º B-roll, pulando as performances', () => {
    fs.mkdirSync(path.join(dir, 'Broll'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'Broll', '01.png'), 'b1-img')
    fs.writeFileSync(path.join(dir, 'Broll', '01.mp4'), 'b1-vid')
    fs.writeFileSync(path.join(dir, 'Broll', '02.png'), 'b2-img')
    fs.writeFileSync(path.join(dir, 'Broll', '03.png'), 'fora da lista')
    const scan = scanManualFlowFolder({
      folderPath: dir,
      scenes: [
        { sceneNumber: 1, sceneCode: 'V01', isBroll: false },
        { sceneNumber: 2, sceneCode: 'B01', isBroll: true },
        { sceneNumber: 3, sceneCode: 'V02', isBroll: false },
        { sceneNumber: 4, sceneCode: 'B02', isBroll: true },
      ],
      assets: [],
    })
    expect(
      scan.matches.map((m) => [m.sceneNumber, path.basename(m.imagePath ?? ''), m.videoPath ? path.basename(m.videoPath) : null]),
    ).toEqual([
      [2, '01.png', '01.mp4'],
      [4, '02.png', null],
    ])
    expect(scan.unknownEntries).toContain('Broll/03.png')
  })

  it('aceita o código da cena no nome dentro de Lipsync e Broll, e ignora arquivos soltos fora delas', () => {
    expect(leadingSceneCode('V01')).toBe('V1')
    expect(leadingSceneCode('b3 - final')).toBe('B3')
    expect(leadingSceneCode('imagem')).toBeNull()
    fs.mkdirSync(path.join(dir, 'Lipsync'), { recursive: true })
    fs.mkdirSync(path.join(dir, 'Broll'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'Lipsync', 'I02 - banda no palco.jpg'), 'img2')
    fs.writeFileSync(path.join(dir, 'Broll', 'B01.mp4'), 'vid3')
    fs.writeFileSync(path.join(dir, 'V01.png'), 'solto na raiz: ignorado')
    const scan = scanManualFlowFolder({
      folderPath: dir,
      scenes: [
        { sceneNumber: 1, sceneCode: 'V01', isBroll: false },
        { sceneNumber: 2, sceneCode: 'I02', isBroll: false },
        { sceneNumber: 3, sceneCode: 'B01', isBroll: true },
      ],
      assets: [],
    })
    expect(scan.matches.map((m) => [m.sceneNumber, m.imagePath && path.basename(m.imagePath), m.videoPath && path.basename(m.videoPath)])).toEqual([
      [2, 'I02 - banda no palco.jpg', null],
      [3, null, 'B01.mp4'],
    ])
    expect(scan.missingSceneNumbers).toEqual([1])
  })

  it('casa os arquivos com o nome que o Flow dá (número do prompt na frente) e fica com a tentativa mais recente', () => {
    expect(numberManualFlowPrompt(3, '  Singer at dusk. ')).toBe('03 - Singer at dusk.')
    expect(numberManualFlowPrompt(3, '03 - Singer at dusk.')).toBe('03 - Singer at dusk.')
    expect(numberManualFlowPrompt(3, '   ')).toBe('')
    fs.mkdirSync(path.join(dir, 'Lipsync'), { recursive: true })
    fs.mkdirSync(path.join(dir, 'Broll'), { recursive: true })
    const older = path.join(dir, 'Lipsync', '01_-_Daniel_de_Jesus_singing_outdoors_b499c39b_4K.jpg')
    const newer = path.join(dir, 'Lipsync', '01_Daniel_de_Jesus_singing_close_c11a22b3_4K.jpg')
    fs.writeFileSync(older, 'tentativa 1')
    fs.writeFileSync(newer, 'tentativa 2')
    fs.utimesSync(older, new Date('2026-12-10T10:00:00Z'), new Date('2026-12-10T10:00:00Z'))
    fs.utimesSync(newer, new Date('2026-12-10T11:00:00Z'), new Date('2026-12-10T11:00:00Z'))
    fs.writeFileSync(path.join(dir, 'Lipsync', '02 Band_playing_music_together_outd…_b38c8837_4K.png'), 'banda')
    fs.writeFileSync(path.join(dir, 'Broll', '01_Golden_wheat_field_at_dusk_9f8e7d6c.png'), 'img')
    fs.writeFileSync(path.join(dir, 'Broll', '01_Slow_dolly_over_the_wheat_field_1a2b3c4d.mp4'), 'vid')
    fs.writeFileSync(path.join(dir, 'Lipsync', 'Daniel_de_Jesus_sem_numero_b499c39b_4K.jpg'), 'sem número')
    const scan = scanManualFlowFolder({
      folderPath: dir,
      scenes: [
        { sceneNumber: 1, sceneCode: 'V01', isBroll: false },
        { sceneNumber: 2, sceneCode: 'B01', isBroll: true },
        { sceneNumber: 3, sceneCode: 'I01', isBroll: false },
      ],
      assets: [],
    })
    expect(scan.matches.map((m) => [m.sceneNumber, m.imagePath && path.basename(m.imagePath), m.videoPath && path.basename(m.videoPath)])).toEqual([
      [1, path.basename(newer), null],
      [2, '01_Golden_wheat_field_at_dusk_9f8e7d6c.png', '01_Slow_dolly_over_the_wheat_field_1a2b3c4d.mp4'],
      [3, '02 Band_playing_music_together_outd…_b38c8837_4K.png', null],
    ])
    expect(scan.unknownEntries).toEqual(['Lipsync/Daniel_de_Jesus_sem_numero_b499c39b_4K.jpg'])
  })

  it('marca o que já foi importado, ignora _ingredientes e vídeo em performance', () => {
    const write = (rel: string, content: string | Buffer = 'x') => {
      const full = path.join(dir, rel)
      fs.mkdirSync(path.dirname(full), { recursive: true })
      fs.writeFileSync(full, content)
      return full
    }
    const perfImage = write('Lipsync/01.png', makeTinyPng(32, 32))
    write('Lipsync/_ingredientes/cantor - Cantor oficial.png', makeTinyPng(16, 16))
    write('Lipsync/01.mp4', 'vídeo em performance: ignorado')
    const brollImage = write('Broll/01.jpg', 'img2')
    const brollVideo = write('Broll/01.mp4', 'vid2')
    const sha = (f: string) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')

    const scan = scanManualFlowFolder({
      folderPath: dir,
      scenes: [
        { sceneNumber: 1, sceneCode: 'V01', isBroll: false },
        { sceneNumber: 2, sceneCode: 'B01', isBroll: true },
        { sceneNumber: 3, sceneCode: 'V02', isBroll: false },
      ],
      assets: [{ sceneNumber: 1, assetRole: 'frame_image', sha256: sha(perfImage) } as AiStudioSceneAssetRecord],
    })

    expect(scan.matches).toEqual([
      { sceneNumber: 1, sceneCode: 'V01', isBroll: false, imagePath: perfImage, videoPath: null, imageAlreadyImported: true, videoAlreadyImported: false },
      { sceneNumber: 2, sceneCode: 'B01', isBroll: true, imagePath: brollImage, videoPath: brollVideo, imageAlreadyImported: false, videoAlreadyImported: false },
    ])
    expect(scan.missingSceneNumbers).toEqual([3])
    expect(scan.unknownEntries).toEqual(['Lipsync/01.mp4'])
  })
})

describe('modo manual do Flow: produção', () => {
  let tmpDir = ''
  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-manual-flow-'))
    tempRoot = tmpDir
    activeDb = await createIsolatedTestDb()
  })
  afterEach(() => {
    activeDb = null
    tempRoot = ''
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('modo único: com a geração automática desligada, toda produção (nova ou antiga) é manual e nada vai ao Flow sozinho', async () => {
    const owner = 'local_default'
    const proj = projectRepository.create({ name: 'Antiga', projectType: 'music', projectFolderPath: path.join(tmpDir, 'old') })
    // Produção criada quando o automático existia.
    const legacy = aiStudioRepository.createRun({ ownerUserId: owner, projectId: proj.id })
    expect(legacy.sceneGenerationMode).toBe('automatic')
    setAutomaticFlowGenerationEnabled(false)
    try {
      expect(normalizeAiStudioGenerationMode('automatic')).toBe('manual_flow')
      expect(normalizeAiStudioGenerationMode(undefined)).toBe('manual_flow')
      const reread = aiStudioRepository.getRun(legacy.id)!
      expect(reread.sceneGenerationMode).toBe('manual_flow')
      expect(reread.referenceGenerationMode).toBe('manual_flow')
      expect(runUsesManualFlow(reread)).toBe(true)
      expect(manualFlowBlockReason(reread, 'reference_image')).toMatch(/MANUAL_FLOW_MODE/)
      expect(manualFlowBlockReason(reread, 'scene_frame')).toMatch(/MANUAL_FLOW_MODE/)

      // Mesmo pedindo "automático", uma produção nova nasce manual.
      const fresh = aiStudioRepository.createRun({
        ownerUserId: owner,
        projectId: proj.id,
        sceneGenerationMode: 'automatic',
        referenceGenerationMode: 'automatic',
      })
      expect(fresh.sceneGenerationMode).toBe('manual_flow')
      expect(fresh.referenceGenerationMode).toBe('manual_flow')
      const orchestrator = new AiStudioProductionOrchestrator({ executor: new AtlasToolsExecutor() })
      await expect(orchestrator.startSceneFrameBatch(fresh.id, owner)).rejects.toThrow(/MANUAL_FLOW_MODE/)
    } finally {
      setAutomaticFlowGenerationEnabled(true)
    }
  })

  it('persiste os modos, recusa lotes e jobs do Flow nas etapas manuais e mantém o resto', async () => {
    const owner = 'local_default'
    const proj = projectRepository.create({ name: 'Manual', projectType: 'music', projectFolderPath: path.join(tmpDir, 'p') })
    const run = aiStudioRepository.createRun({
      ownerUserId: owner,
      projectId: proj.id,
      sceneGenerationMode: 'manual_flow',
    })
    expect(run.sceneGenerationMode).toBe('manual_flow')
    expect(run.referenceGenerationMode).toBe('automatic')

    const executor = new AtlasToolsExecutor()
    const orchestrator = new AiStudioProductionOrchestrator({ executor })
    await expect(orchestrator.startSceneFrameBatch(run.id, owner)).rejects.toThrow(/MANUAL_FLOW_MODE/)
    await expect(
      orchestrator.enqueueGeneration(run.id, owner, { kind: 'broll_video', sceneNumber: 1 }),
    ).rejects.toThrow(/MANUAL_FLOW_MODE/)

    const auth = { authenticatedUserId: owner, authVerified: true }
    const blocked = await executor.execute(
      'flow_generate_image',
      { projectId: proj.id, requestId: 'req-manual-frame', runId: run.id, sceneNumber: 1, mockMode: true, payload: { prompt: 'x'.repeat(30) } },
      auth,
    )
    expect(blocked.error?.code).toBe('MANUAL_FLOW_MODE')
    const reference = await executor.execute(
      'flow_generate_image',
      { projectId: proj.id, requestId: 'req-auto-ref', runId: run.id, referenceId: 'ref-x', mockMode: true, payload: { prompt: 'x'.repeat(30) } },
      auth,
    )
    expect(reference.error?.code).not.toBe('MANUAL_FLOW_MODE')

    const updated = orchestrator.updateRunSettings(run.id, owner, {
      sceneGenerationMode: 'automatic',
      referenceGenerationMode: 'manual_flow',
    })
    expect(updated.run.sceneGenerationMode).toBe('automatic')
    expect(updated.run.referenceGenerationMode).toBe('manual_flow')
    await expect(orchestrator.startReferenceBatch(run.id, owner)).rejects.toThrow(/MANUAL_FLOW_MODE/)
  })

  it('autônomo + cenas manuais: "Gerar todas as performances" não para na barreira de imagens do lote automático', async () => {
    const owner = 'local_default'
    const proj = projectRepository.create({ name: 'Barreira', projectType: 'music', projectFolderPath: path.join(tmpDir, 'b') })
    const run = aiStudioRepository.createRun({
      ownerUserId: owner,
      projectId: proj.id,
      autonomyLevel: 'autonomous_bounded',
      sceneGenerationMode: 'manual_flow',
    })
    // V01 sem frame aprovado: no modo automático isso retém a barreira.
    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      projectId: proj.id,
      runId: run.id,
      scenes: [
        { sceneId: 'V01', sceneNumber: 1, sceneKind: 'vocal_lipsync', intervalClass: 'lead_vocal', requiresLipSync: true, editStartSec: 0, editEndSec: 4, genStartSec: 0, genEndSec: 4, syncOffsetSec: 0, flowPrompt: 'V01', ltxPrompt: 'V01', veoPrompt: '', attributes: { sceneId: 'V01' } },
      ],
    })
    const orchestrator = new AiStudioProductionOrchestrator({ executor: new AtlasToolsExecutor() })

    // Manual: passa da barreira; quem decide é o plano por cena (V01 sem frame fica bloqueada).
    const manualErr = await orchestrator
      .enqueueAllPerformances(run.id, owner, { confirmPaidGpuCost: true })
      .then(() => null, (e: unknown) => String(e))
    expect(manualErr).not.toMatch(/IMAGES_BARRIER_NOT_SATISFIED/)

    orchestrator.updateRunSettings(run.id, owner, { sceneGenerationMode: 'automatic' })
    await expect(
      orchestrator.enqueueAllPerformances(run.id, owner, { confirmPaidGpuCost: true }),
    ).rejects.toThrow(/IMAGES_BARRIER_NOT_SATISFIED/)
  })

  it('importa a pasta devolvida do Flow, aprova os arquivos e não duplica na segunda leitura', async () => {
    const owner = 'local_default'
    const projectFolder = path.join(tmpDir, 'projeto')
    fs.mkdirSync(projectFolder, { recursive: true })
    const proj = projectRepository.create({ name: 'Volta', projectType: 'music', projectFolderPath: projectFolder })
    const run = aiStudioRepository.createRun({ ownerUserId: owner, projectId: proj.id, sceneGenerationMode: 'manual_flow' })
    const base = { intervalClass: 'lead_vocal', editStartSec: 0, editEndSec: 4, genStartSec: 0, genEndSec: 4, syncOffsetSec: 0 }
    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      runId: run.id,
      projectId: proj.id,
      scenes: [
        { ...base, sceneNumber: 1, sceneKind: 'vocal_lipsync', requiresLipSync: true, ltxPrompt: 'sings', attributes: { sceneId: 'V01' } },
        { ...base, sceneNumber: 2, sceneKind: 'broll', requiresLipSync: false, veoPrompt: 'dolly', attributes: { sceneId: 'B01', category: 'NARRATIVE_BROLL' } },
      ],
    })

    const flowDir = path.join(tmpDir, 'flow')
    fs.mkdirSync(path.join(flowDir, 'Lipsync'), { recursive: true })
    fs.mkdirSync(path.join(flowDir, 'Broll'), { recursive: true })
    fs.writeFileSync(path.join(flowDir, 'Lipsync', '01.png'), makeTinyPng(64, 36))
    fs.writeFileSync(path.join(flowDir, 'Broll', '01.png'), makeTinyPng(64, 36))
    fs.writeFileSync(path.join(flowDir, 'Broll', '01.mp4'), 'fake-mp4')

    const orchestrator = new AiStudioProductionOrchestrator({ executor: new AtlasToolsExecutor() })
    const first = await orchestrator.importManualFlowFolder(run.id, owner, flowDir)
    expect(first.errors).toEqual([])
    expect(first.importedFrames).toBe(2)
    expect(first.importedVideos).toBe(1)
    expect(first.scan.matches.every((m) => m.imageAlreadyImported)).toBe(true)

    const assets = aiStudioRepository.listSceneAssetsByRun(run.id, owner)
    expect(assets.map((a) => [a.sceneNumber, a.assetRole, a.approvalStatus, a.lockedByHuman]).sort()).toEqual([
      [1, 'frame_image', 'approved', true],
      [2, 'broll_video', 'approved', true],
      [2, 'frame_image', 'approved', true],
    ])

    const kit = orchestrator.getManualFlowKit(run.id, owner)
    expect(kit.scenes.map((s) => s.status)).toEqual(['ready_for_comfy', 'done'])

    const second = await orchestrator.importManualFlowFolder(run.id, owner, flowDir)
    expect(second.importedFrames + second.importedVideos).toBe(0)
    expect(second.skippedAlreadyImported).toBe(3)
    expect(aiStudioRepository.listSceneAssetsByRun(run.id, owner)).toHaveLength(3)
  })

  it('00_Flow: importa sozinho referências (para aprovação) e cenas (aprovadas), sem duplicar', async () => {
    const owner = 'local_default'
    const projectFolder = path.join(tmpDir, 'projeto')
    fs.mkdirSync(projectFolder, { recursive: true })
    const proj = projectRepository.create({ name: 'Pasta Flow', projectType: 'music', projectFolderPath: projectFolder })
    const run = aiStudioRepository.createRun({
      ownerUserId: owner,
      projectId: proj.id,
      sceneGenerationMode: 'manual_flow',
      referenceGenerationMode: 'manual_flow',
    })
    const graph: VisualDependencyGraphState = {
      projectId: proj.id,
      runId: run.id,
      schemaVersion: '1.0.0',
      scenes: {},
      updatedAt: '2026-12-10T00:00:00.000Z',
      nodes: {
        'ref-banda': refNode({ refId: 'ref-banda', label: 'Banda — look da produção', plannedPrompt: 'Band group photo.' }),
      },
    }
    aiStudioRepository.saveVisualDependencyGraph({ ownerUserId: owner, projectId: proj.id, runId: run.id, graph })
    const base = { intervalClass: 'lead_vocal', editStartSec: 0, editEndSec: 4, genStartSec: 0, genEndSec: 4, syncOffsetSec: 0 }
    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      runId: run.id,
      projectId: proj.id,
      scenes: [{ ...base, sceneNumber: 1, sceneKind: 'vocal_lipsync', requiresLipSync: true, ltxPrompt: 'sings', attributes: { sceneId: 'V01' } }],
    })

    const orchestrator = new AiStudioProductionOrchestrator({ executor: new AtlasToolsExecutor() })
    const root = orchestrator.syncManualFlowWorkspace(run.id, owner)
    expect(root).toBe(path.join(projectFolder, '00_Flow'))
    const refDir = path.join(root!, 'Referencias', 'R01 - Banda — look da produção')
    const lipsyncDir = path.join(root!, 'Lipsync')
    expect(fs.readFileSync(path.join(refDir, 'prompt.txt'), 'utf8')).toContain('Band group photo.')
    expect(fs.existsSync(path.join(lipsyncDir, 'PROMPTS.txt'))).toBe(true)

    fs.writeFileSync(path.join(refDir, 'imagem.png'), makeTinyPng(64, 36))
    fs.writeFileSync(path.join(lipsyncDir, '01.png'), makeTinyPng(36, 64))
    const first = await orchestrator.autoImportManualFlowFolder(run.id, owner)
    expect(first).toEqual({ references: 1, frames: 1, videos: 0 })

    const node = aiStudioRepository.getVisualDependencyGraph(run.id, owner)!.graph.nodes['ref-banda']!
    expect(node.status).toBe('generated_pending_human_review')
    expect(node.currentLocalPath).toContain(path.join('04_Referencias', 'generated'))
    const frame = aiStudioRepository.listSceneAssetsByRun(run.id, owner).find((a) => a.assetRole === 'frame_image')
    expect([frame?.approvalStatus, frame?.lockedByHuman]).toEqual(['approved', true])

    const second = await orchestrator.autoImportManualFlowFolder(run.id, owner)
    expect(second).toEqual({ references: 0, frames: 0, videos: 0 })

    // Leituras internas do estado não mexem na pasta; só abrir a produção na tela agenda a sincronização.
    const timers = (orchestrator as unknown as { manualFlowSyncTimers: Map<string, ReturnType<typeof setTimeout>> })
      .manualFlowSyncTimers
    try {
      orchestrator.getWorkspaceSnapshot(run.id, owner)
    } catch {
      /* o estado completo pode faltar neste banco mínimo; o que importa é não agendar a sincronização */
    }
    expect(timers.has(run.id)).toBe(false)
    orchestrator.noteManualFlowWorkspaceViewed(run.id, owner)
    expect(timers.has(run.id)).toBe(true)
    clearTimeout(timers.get(run.id))
    timers.clear()
  })

  it('B-roll feito pelo usuário: tira a cota antiga de 100% ComfyUI para o storyboard planejar os B-rolls', () => {
    const owner = 'local_default'
    const proj = projectRepository.create({ name: 'Broll', projectType: 'music', projectFolderPath: path.join(tmpDir, 'b') })
    const run = aiStudioRepository.createRun({
      ownerUserId: owner,
      projectId: proj.id,
      sceneGenerationMode: 'manual_flow',
      requestedComfyScenePercent: 100,
      requestedBrollScenePercent: 0,
      productionConfig: { brollResolutionStrategy: 'editor_ai' },
    })
    const orchestrator = new AiStudioProductionOrchestrator({ executor: new AtlasToolsExecutor() })
    const updated = orchestrator.updateRunSettings(run.id, owner, { brollResolutionStrategy: 'initial_batch' })
    expect(updated.run.productionConfig?.brollResolutionStrategy).toBe('initial_batch')
    expect(updated.run.requestedComfyScenePercent).toBeNull()
    expect(updated.run.requestedBrollScenePercent).toBeNull()
  })

  it('guarda os modos no productionConfig e não os perde quando outra configuração regrava o JSON', () => {
    const owner = 'local_default'
    const proj = projectRepository.create({ name: 'Config', projectType: 'music' })
    const run = aiStudioRepository.createRun({
      ownerUserId: owner,
      projectId: proj.id,
      productionConfig: { finalizationMode: 'review_before_export' },
      sceneGenerationMode: 'manual_flow',
    })
    expect(run.sceneGenerationMode).toBe('manual_flow')
    expect(run.referenceGenerationMode).toBe('automatic')
    expect(run.productionConfig?.finalizationMode).toBe('review_before_export')
    expect(run.productionConfig?.sceneGenerationMode).toBe('manual_flow')

    // Outra tela salva o productionConfig inteiro sem conhecer os modos: o manual continua.
    const rewritten = aiStudioRepository.updateRunStatus(run.id, {
      productionConfig: { finalizationMode: 'auto_export' },
    })
    expect(rewritten?.productionConfig?.finalizationMode).toBe('auto_export')
    expect(rewritten?.sceneGenerationMode).toBe('manual_flow')

    const switched = aiStudioRepository.updateRunStatus(run.id, { referenceGenerationMode: 'manual_flow' })
    expect(switched?.referenceGenerationMode).toBe('manual_flow')
    expect(switched?.productionConfig?.finalizationMode).toBe('auto_export')

    // Produção automática sem config continua sem JSON gravado.
    const auto = aiStudioRepository.createRun({ ownerUserId: owner, projectId: proj.id })
    expect(auto.productionConfig).toBeNull()
    expect(auto.sceneGenerationMode).toBe('automatic')
  })
})
