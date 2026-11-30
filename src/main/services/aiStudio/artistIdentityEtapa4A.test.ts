import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb, makeTinyPng } from './aiStudioTestDb'

let activeDb: AppDatabase
let tempRoot = ''

vi.mock('../../db/database', () => ({
  getDb: () => activeDb,
}))

vi.mock('../../paths', () => ({
  getUserDataPath: () => path.join(tempRoot, 'user-data'),
  getWorkspaceRoot: () => path.join(tempRoot, 'workspace'),
  getDatabasePath: () => path.join(tempRoot, 'user-data', 'atlas-studio.db'),
}))

import { channelRepository } from '../../repositories/channelRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { AtlasToolsExecutor } from './AtlasToolsExecutor'
import { AiStudioProductionOrchestrator } from './AiStudioProductionOrchestrator'
import { FlowReferenceGenerationService } from './FlowReferenceGenerationService'
import { buildArtistProjectDependencyGraph } from '../../../shared/aiStudio/visualDependencyEngine'
import {
  auditArtistIdentityReadiness,
  auditVisualContinuity,
  REFERENCE_WARDROBE_POLICY,
  resolvePrioritizedArtistReferences,
  validateArtistBindingForImageGeneration,
} from '../../../shared/aiStudio/artistIdentityContinuity'
import { analyzeBandSheetPixels } from '../../../shared/aiStudio/sheetLayoutAnalyzer'
import {
  detectCanvasBackground,
  validateCharacterSheetCropPixels,
} from '../../../shared/aiStudio/characterSheetSemanticAnalyzer'
import { ensureAiStudioProjectLayout } from './projectWorkspaceLayout'

function writePng(filePath: string, width = 1920, height = 1080): { path: string; sha256: string; size: number } {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const buf = makeTinyPng(width, height)
  fs.writeFileSync(filePath, buf)
  return {
    path: filePath,
    sha256: crypto.createHash('sha256').update(buf).digest('hex'),
    size: buf.length,
  }
}

describe('Etapa 4A — Identidade Visual Permanente, Banda, Vinculação Flow e Continuidade', () => {
  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-etapa4a-'))
    activeDb = await createIsolatedTestDb()
  })

  afterEach(() => {
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  })

  it('hidrata perfil legado sem alterar arquivos existentes e protege CharacterSheet contra substituição automática', () => {
    const ch = channelRepository.create({
      name: 'Daniel de Jesus',
      description: 'Country Gospel',
      avatarPath: '',
      nicheId: null,
      youtubeUrl: '',
      color: '#35e58b',
      channelType: 'music',
      active: true,
      folderPath: path.join(tempRoot, 'artist-daniel'),
    })

    const primary = writePng(path.join(tempRoot, 'artist-daniel', 'daniel_identidade_permanente_1.png'))
    const sheet = writePng(path.join(tempRoot, 'artist-daniel', 'daniel_character_sheet_permanente.png'), 2560, 1440)
    const bandGroup = writePng(path.join(tempRoot, 'artist-daniel', 'daniel_banda_permanente_5_integrantes.png'))
    const newSheetCandidate = writePng(path.join(tempRoot, 'artist-daniel', 'novo_sheet_v2.png'), 2560, 1440)

    // Cadastro legado usando apenas basePhotoPaths + distinctiveMarks
    const saved = aiStudioRepository.upsertArtistProfile({
      ownerUserId: 'user-1',
      channelId: ch.id,
      stageName: 'Daniel de Jesus',
      facialIdentityNotes: 'Barba cheia curta bem aparada, cabelo castanho-escuro.',
      bodyAndAgeNotes: 'Compleição média-forte, ~40 anos.',
      distinctiveMarks: 'Tatuagem permanente de cruz preta no lado anatômico esquerdo do pescoço.',
      basePhotoPaths: [primary.path, sheet.path],
      bandMembers: [
        { id: 'bm-felipe', name: 'Felipe', instrument: 'Bateria acústica', basePhotoPaths: [bandGroup.path] },
        { id: 'bm-caio', name: 'Caio', instrument: 'Violão acústico', basePhotoPaths: [bandGroup.path] },
      ],
      durablePreferences: ['Tecidos naturais foscos sem logotipos'],
    })

    expect(saved.primaryOfficialImagePath).toBe(primary.path)
    expect(saved.permanentCharacterSheetPath).toBe(sheet.path)
    expect(saved.permanentCharacterSheetLocked).toBe(true)
    expect(saved.formationType).toBe('band')
    expect(saved.tattoos?.length).toBe(1)
    expect(saved.tattoos?.[0]?.anatomicalSide).toBe('left')
    expect(saved.tattoos?.[0]?.neverMirror).toBe(true)
    expect(saved.bandGroupReferencePaths).toContain(bandGroup.path)
    expect(aiStudioRepository.isKnownArtistIdentityImagePath(sheet.path)).toBe(true)

    // Tentativa de pipeline automatizado substituir CharacterSheet é BLOQUEADA com erro
    expect(() =>
      aiStudioRepository.upsertArtistProfile({
        ownerUserId: 'user-1',
        channelId: ch.id,
        stageName: 'Daniel de Jesus',
        permanentCharacterSheetPath: newSheetCandidate.path,
        actor: 'automated_pipeline',
      }),
    ).toThrow(/CHARACTER_SHEET_AUTO_REPLACE_FORBIDDEN/i)

    // Atualização comum sem flag explícita preserva o CharacterSheet original
    const afterNormalSave = aiStudioRepository.upsertArtistProfile({
      ownerUserId: 'user-1',
      channelId: ch.id,
      stageName: 'Daniel de Jesus',
      permanentCharacterSheetPath: newSheetCandidate.path,
      actor: 'user',
    })
    expect(afterNormalSave.permanentCharacterSheetPath).toBe(sheet.path)

    // Substituição explícita pelo usuário atualiza e preserva o anterior no histórico
    const afterExplicitReplace = aiStudioRepository.upsertArtistProfile({
      ownerUserId: 'user-1',
      channelId: ch.id,
      stageName: 'Daniel de Jesus',
      permanentCharacterSheetPath: newSheetCandidate.path,
      explicitUserCharacterSheetReplace: true,
      actor: 'user',
    })
    expect(afterExplicitReplace.permanentCharacterSheetPath).toBe(newSheetCandidate.path)
    expect(afterExplicitReplace.permanentCharacterSheetHistory?.[0]?.localPath).toBe(sheet.path)

    // Referências oficiais do usuário têm prioridade absoluta (CharacterSheet oficial completo em 1º lugar) sobre imagens criadas pela IA
    const aiFallback = writePng(path.join(tempRoot, 'ai-generated-face.png'))
    const ordered = resolvePrioritizedArtistReferences(afterExplicitReplace, {
      aiGeneratedFallbackPaths: [aiFallback.path],
    })
    expect(ordered[0]?.origin).toBe('user_official')
    expect(ordered[0]?.role).toBe('character_sheet')
    expect(ordered[0]?.localPath).toBe(newSheetCandidate.path)
    expect(ordered[1]?.localPath).toBe(primary.path)
    expect(ordered[ordered.length - 1]?.origin).toBe('ai_generated')
    expect(ordered[ordered.length - 1]?.localPath).toBe(aiFallback.path)
  })

  it('suporta artistas solo, duplas e bandas completas com cadastro individual de músicos e upload via orquestrador', async () => {
    const chSolo = channelRepository.create({
      name: 'Helena Voz Solo',
      description: 'Worship intimista',
      avatarPath: '',
      nicheId: null,
      youtubeUrl: '',
      color: '#5b8cff',
      channelType: 'music',
      active: true,
      folderPath: null,
    })
    const orchestrator = new AiStudioProductionOrchestrator()
    const soloSrc = writePng(path.join(tempRoot, 'uploads', 'helena-oficial.png'))
    const soloSheetSrc = writePng(path.join(tempRoot, 'uploads', 'helena-sheet.png'), 2560, 1440)

    const ws1 = await orchestrator.uploadArtistIdentityImage('user-1', {
      channelId: chSolo.id,
      sourceFilePath: soloSrc.path,
      role: 'primary_official',
      label: 'Foto principal oficial Helena',
    })
    expect(ws1.profile.formationType).toBe('solo')
    expect(ws1.profile.primaryOfficialImagePath).toBeTruthy()
    expect(fs.existsSync(ws1.profile.primaryOfficialImagePath!)).toBe(true)
    expect(ws1.readiness.readyForPaidGeneration).toBe(true)

    const ws2 = await orchestrator.uploadArtistIdentityImage('user-1', {
      channelId: chSolo.id,
      sourceFilePath: soloSheetSrc.path,
      role: 'character_sheet',
      explicitUserCharacterSheetReplace: true,
    })
    expect(ws2.profile.permanentCharacterSheetPath).toBeTruthy()

    // Upload de novo CharacterSheet sem confirmação explícita é rejeitado
    await expect(
      orchestrator.uploadArtistIdentityImage('user-1', {
        channelId: chSolo.id,
        sourceFilePath: soloSrc.path,
        role: 'character_sheet',
      }),
    ).rejects.toThrow(/CHARACTER_SHEET_REPLACE_CONFIRMATION_REQUIRED/i)

    // Inicializar grafo de dependências funciona para artista solo (sem banda!)
    const projRoot = path.join(tempRoot, 'proj-solo')
    ensureAiStudioProjectLayout(projRoot)
    const projSolo = projectRepository.create({
      name: 'Canção Solo',
      description: '',
      projectType: 'music',
      channelId: chSolo.id,
      projectFolderPath: projRoot,
    })
    const runSolo = aiStudioRepository.createRun({
      ownerUserId: 'user-1',
      projectId: projSolo.id,
      channelId: chSolo.id,
    })
    const executor = new AtlasToolsExecutor()
    const initRes = await executor.execute(
      'init_visual_dependency_graph',
      {
        projectId: projSolo.id,
        runId: runSolo.id,
        channelId: chSolo.id,
        ownerUserId: 'user-1',
        requestId: 'req-init-solo-1',
      },
      { authenticatedUserId: 'user-1', authVerified: true },
    )
    expect(initRes.status).toBe('ok')

    // Cadastro de músico individual com CharacterSheet e instrumento próprios + instrumentos e microfones do artista
    const drummerPhoto = writePng(path.join(tempRoot, 'uploads', 'drummer.png'))
    const drummerSheet = writePng(path.join(tempRoot, 'uploads', 'drummer-sheet.png'))
    const micPhoto = writePng(path.join(tempRoot, 'uploads', 'mic.png'))

    orchestrator.saveArtistIdentityProfile('user-1', {
      channelId: chSolo.id,
      stageName: 'Helena & Banda',
      formationType: 'duo',
      bandMembers: [
        {
          id: 'bm-joao',
          name: 'João Silva',
          musicalRole: 'Baterista',
          instrument: 'Bateria acústica',
          officialInstrument: 'Bateria acústica madeira natural',
          physicalCharacteristics: 'Cabelo curto grisalho, barba aparada',
          wardrobePreferences: 'Camisa de algodão fosca escura',
          basePhotoPaths: [],
        },
      ],
      referenceMicrophones: [
        {
          id: 'mic-1',
          kind: 'microphone',
          name: 'Shure SM7B / Dinâmico preto fosco',
          category: 'Dinâmico',
          description: 'Microfone preto fosco sem logotipo visível em pedestal discreto',
          isPrimary: true,
        },
      ],
    })
    await orchestrator.uploadArtistIdentityImage('user-1', {
      channelId: chSolo.id,
      sourceFilePath: drummerPhoto.path,
      role: 'musician_primary',
      memberId: 'bm-joao',
    })
    await orchestrator.uploadArtistIdentityImage('user-1', {
      channelId: chSolo.id,
      sourceFilePath: drummerSheet.path,
      role: 'musician_character_sheet',
      memberId: 'bm-joao',
      explicitUserCharacterSheetReplace: true,
    })
    const finalWs = await orchestrator.uploadArtistIdentityImage('user-1', {
      channelId: chSolo.id,
      sourceFilePath: micPhoto.path,
      role: 'microphone',
      equipmentId: 'mic-1',
    })
    expect(finalWs.profile.bandMembers[0]?.primaryImagePath).toBeTruthy()
    expect(finalWs.profile.bandMembers[0]?.characterSheetPath).toBeTruthy()
    expect(finalWs.profile.referenceMicrophones?.[0]?.referenceImagePath).toBeTruthy()

    // Separação Permanente vs Produção: salvar Visual Bible não sobrescreve artist_profiles
    aiStudioRepository.saveVisualBibleVersion({
      ownerUserId: 'user-1',
      runId: runSolo.id,
      projectId: projSolo.id,
      geographyAndFloorPlan: 'Capela de pedra ao entardecer',
      materialsAndPalette: ['Pedra natural', 'Madeira fosca'],
      lightingDirection: 'Luz lateral suave 3800K',
      plausibleOpticsAndFramings: ['50mm Medium Close-Up'],
      wardrobeByRole: { cantor: 'Casaco de linho areia mangas longas' },
      stagePositionsRule: 'Cantora ao centro, baterista recuado à direita',
    })
    const afterProdWs = orchestrator.getArtistIdentityWorkspace(chSolo.id, 'user-1')
    expect(afterProdWs.profile.permanentCharacterSheetPath).toBe(ws2.profile.permanentCharacterSheetPath)
    expect(afterProdWs.productionHistory[0]?.wardrobeByRole.cantor).toContain('Casaco de linho')
  })

  it('bloqueia geração paga se faltar referência obrigatória OU se houver mistura entre artistas diferentes, e registra auditoria de referências enviadas', async () => {
    const chA = channelRepository.create({
      name: 'Artista Alfa',
      description: '',
      avatarPath: '',
      nicheId: null,
      youtubeUrl: '',
      color: '#35e58b',
      channelType: 'music',
      active: true,
      folderPath: null,
    })
    const chB = channelRepository.create({
      name: 'Artista Beta',
      description: '',
      avatarPath: '',
      nicheId: null,
      youtubeUrl: '',
      color: '#5b8cff',
      channelType: 'music',
      active: true,
      folderPath: null,
    })

    const imgA = writePng(path.join(tempRoot, 'alfa', 'alfa_oficial.png'))
    const imgB = writePng(path.join(tempRoot, 'beta', 'beta_oficial.png'))

    const profileA = aiStudioRepository.upsertArtistProfile({
      ownerUserId: 'user-1',
      channelId: chA.id,
      stageName: 'Artista Alfa',
      primaryOfficialImagePath: imgA.path,
      basePhotoPaths: [imgA.path],
    })
    const profileB = aiStudioRepository.upsertArtistProfile({
      ownerUserId: 'user-1',
      channelId: chB.id,
      stageName: 'Artista Beta',
      primaryOfficialImagePath: imgB.path,
      basePhotoPaths: [imgB.path],
    })

    // 1. Mistura de artistas diferentes é bloqueada imediatamente!
    const crossArtistAttempt = validateArtistBindingForImageGeneration({
      selectedChannelId: chA.id,
      selectedArtistProfile: profileA,
      otherArtistProfiles: [profileB],
      targetKind: 'reference_image',
      requiresSingerIdentity: true,
      candidateIngredientPaths: [imgB.path],
      promptText: 'Portrait of Artista Alfa on porch',
      fileExistsFn: (p) => fs.existsSync(p),
    })
    expect(crossArtistAttempt.allowed).toBe(false)
    expect(crossArtistAttempt.errorCode).toBe('CROSS_ARTIST_REFERENCE_CONTAMINATION_BLOCKED')

    // 2. Falta de referência obrigatória bloqueia antes de gerar (sem chamar FlowPilot!)
    const chIncomplete = channelRepository.create({
      name: 'Artista Sem Foto',
      description: '',
      avatarPath: '',
      nicheId: null,
      youtubeUrl: '',
      color: '#f0b429',
      channelType: 'music',
      active: true,
      folderPath: null,
    })
    const readinessMissing = auditArtistIdentityReadiness(null, () => false)
    expect(readinessMissing.readyForPaidGeneration).toBe(false)

    const projRoot = path.join(tempRoot, 'proj-missing')
    ensureAiStudioProjectLayout(projRoot)
    const projMissing = projectRepository.create({
      name: 'Clipe Sem Foto',
      description: '',
      projectType: 'music',
      channelId: chIncomplete.id,
      projectFolderPath: projRoot,
    })
    const runMissing = aiStudioRepository.createRun({
      ownerUserId: 'user-1',
      projectId: projMissing.id,
      channelId: chIncomplete.id,
    })
    const orchestrator = new AiStudioProductionOrchestrator()
    await expect(
      orchestrator.enqueueGeneration(runMissing.id, 'user-1', {
        authorizationId: 'auth-dummy',
        kind: 'reference_image',
        referenceId: 'ref-01-cantor',
        prompt: 'Portrait of singer',
      }),
    ).rejects.toThrow(/MANDATORY_ARTIST_REFERENCE_MISSING/i)

    // 3. FlowReferenceGenerationService bloqueia contaminação cruzada ANTES de tocar no provider e grava auditoria em execução válida (mockado, 0 créditos)
    const projARoot = path.join(tempRoot, 'proj-alfa')
    ensureAiStudioProjectLayout(projARoot)
    const projA = projectRepository.create({
      name: 'Clipe Alfa',
      description: '',
      projectType: 'music',
      channelId: chA.id,
      projectFolderPath: projARoot,
    })
    const runA = aiStudioRepository.createRun({
      ownerUserId: 'user-1',
      projectId: projA.id,
      channelId: chA.id,
    })
    const approvalA = aiStudioRepository.createApproval({
      ownerUserId: 'user-1',
      runId: runA.id,
      projectId: projA.id,
      scope: 'references_only',
      allowPaidGeneration: true,
      maxFlowCredits: 10,
      maxGeneratedImages: 2,
      maxReferences: 2,
      allowedTools: ['flow_generate_image'],
    })

    // Grafo contaminado apontando para foto do Artista Beta!
    const contaminatedGraph = buildArtistProjectDependencyGraph({
      projectId: projA.id,
      runId: runA.id,
      channelId: chA.id,
      stageName: 'Artista Alfa',
      permanentSingerAsset: { localPath: imgB.path, sha256: imgB.sha256, fileSize: imgB.size },
    })
    aiStudioRepository.saveVisualDependencyGraph({
      ownerUserId: 'user-1',
      projectId: projA.id,
      runId: runA.id,
      graph: contaminatedGraph,
    })

    const submitSpy = vi.fn()
    const svc = new FlowReferenceGenerationService({
      verifyDomSelectorsOnStart: false,
      serviceManager: {
        isHealthy: async () => true,
        ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }),
      },
      provider: {
        id: 'mock',
        label: 'Mock',
        capabilities: async () => ({
          image: { available: true, models: [{ id: 'Nano Banana Pro', label: 'Nano Banana Pro', credits: 0 }] },
          imageToVideo: { available: false, models: [] },
          directVideo: { available: false, models: [] },
          credits: null,
          checkedAt: new Date().toISOString(),
        }),
        submitImage: submitSpy,
        submitVideo: vi.fn(),
        getJob: vi.fn(),
        downloadAsset: vi.fn(),
      } as never,
    })

    const blockedRes = await svc.executeAuthorizedReferenceGeneration({
      requestId: 'req-contaminated-1',
      ownerUserId: 'user-1',
      projectId: projA.id,
      runId: runA.id,
      approval: approvalA,
      referenceId: 'ref-01-cantor',
      prompt: 'Studio portrait of Artista Alfa wearing dark linen overshirt',
    })
    expect(blockedRes.status).toBe('conflict')
    expect(blockedRes.error?.code).toBe('CROSS_ARTIST_REFERENCE_CONTAMINATION_BLOCKED')
    expect(submitSpy).not.toHaveBeenCalled()

    // Registro de auditoria persistido e consultável
    const auditSaved = aiStudioRepository.saveGenerationReferenceAudit({
      ownerUserId: 'user-1',
      projectId: projA.id,
      runId: runA.id,
      channelId: chA.id,
      artistProfileId: profileA.id,
      requestId: 'req-audit-test-1',
      targetKind: 'reference_image',
      targetRefOrSceneId: 'ref-01-cantor',
      referencesSent: [
        {
          refId: 'perm-cantor-artista_alfa',
          label: 'Identidade Permanente Oficial — Artista Alfa',
          sourceRole: 'permanent_singer_identity',
          origin: 'user_official',
          belongsToChannelId: chA.id,
          originalPath: imgA.path,
          originalSha256: imgA.sha256,
          dispatchedPath: imgA.path,
          dispatchedSha256: imgA.sha256,
          usedCdpDerivative: false,
        },
      ],
      crossArtistCheckPassed: true,
      officialPriorityEnforced: true,
    })
    const listed = aiStudioRepository.listGenerationReferenceAudits({
      ownerUserId: 'user-1',
      channelId: chA.id,
    })
    expect(listed.length).toBe(1)
    expect(listed[0]?.id).toBe(auditSaved.id)
    expect(listed[0]?.referencesSent[0]?.origin).toBe('user_official')
  })

  it('audita todas as regras obrigatórias de continuidade visual (tatuagens sem espelhamento, figurinos, instrumentos, microfone, cenário, posição e LipSync MCU/MS)', () => {
    const ch = channelRepository.create({
      name: 'Daniel de Jesus',
      description: '',
      avatarPath: '',
      nicheId: null,
      youtubeUrl: '',
      color: '#35e58b',
      channelType: 'music',
      active: true,
      folderPath: null,
    })
    const chOther = channelRepository.create({
      name: 'Carlos Mendes',
      description: '',
      avatarPath: '',
      nicheId: null,
      youtubeUrl: '',
      color: '#5b8cff',
      channelType: 'music',
      active: true,
      folderPath: null,
    })

    const artist = aiStudioRepository.upsertArtistProfile({
      ownerUserId: 'user-1',
      channelId: ch.id,
      stageName: 'Daniel de Jesus',
      tattoos: [
        {
          id: 't1',
          description: 'Cruz preta discreta',
          anatomicalLocation: 'Lado esquerdo do pescoço',
          anatomicalSide: 'left',
          neverMirror: true,
        },
      ],
      bandMembers: [
        {
          id: 'bm-felipe',
          name: 'Felipe',
          musicalRole: 'Baterista',
          instrument: 'Bateria acústica',
          officialInstrument: 'Bateria acústica',
          basePhotoPaths: [],
        },
      ],
      referenceMicrophones: [
        {
          id: 'mic-main',
          kind: 'microphone',
          name: 'Microfone dinâmico preto fosco em pedestal',
          category: 'Dinâmico',
          description: 'Discreto abaixo do queixo',
          isPrimary: true,
        },
      ],
    })
    const otherArtist = aiStudioRepository.upsertArtistProfile({
      ownerUserId: 'user-1',
      channelId: chOther.id,
      stageName: 'Carlos Mendes',
    })

    const badAudit = auditVisualContinuity({
      artistProfile: artist,
      otherArtistProfiles: [otherArtist],
      scenes: [
        {
          sceneNumber: 1,
          sceneKind: 'vocal_lipsync',
          requiresLipSync: true,
          framing: 'Wide shot full body',
          location: 'Alpendre',
          wardrobe: 'Sobrecamisa oliva mangas compridas',
          singerPosition: 'Esquerda do palco',
          flowPrompt:
            'Wide shot of Carlos Mendes with cross tattoo on right side of the neck, mirrored image, microphone covering the mouth.',
        },
        {
          sceneNumber: 2,
          sceneKind: 'vocal_lipsync',
          requiresLipSync: true,
          framing: 'Medium Close-Up',
          location: 'Alpendre',
          wardrobe: 'Jaqueta vermelha de couro',
          singerPosition: 'Direita do palco',
          flowPrompt: 'Medium Close-Up of Daniel de Jesus singing.',
        },
        {
          sceneNumber: 3,
          sceneKind: 'broll',
          requiresLipSync: false,
          performanceMode: 'instrumental_performance',
          framing: 'Medium Shot',
          location: 'Salão',
          presentCharacters: ['Felipe'],
          ltxPrompt: 'Medium shot of Felipe playing acoustic guitar on wooden porch.',
        },
      ],
    })

    const codes = badAudit.issues.map((i) => i.code)
    expect(badAudit.passed).toBe(false)
    expect(codes).toContain('CONTINUITY_CROSS_ARTIST_NAME_LEAK')
    expect(codes).toContain('CONTINUITY_MIRRORING_FORBIDDEN_WITH_TATTOO')
    expect(codes).toContain('CONTINUITY_TATTOO_LATERALITY_CONFLICT')
    expect(codes).toContain('CONTINUITY_MICROPHONE_OBSTRUCTS_MOUTH')
    expect(codes).toContain('CONTINUITY_LIPSYNC_FRAMING_DISTANT')
    expect(codes).toContain('CONTINUITY_WARDROBE_DRIFT')
    expect(codes).toContain('CONTINUITY_SPATIAL_POSITION_JUMP')
    expect(codes).toContain('CONTINUITY_INSTRUMENT_MISMATCH')

    // Cenas íntegras passam sem erros
    const goodAudit = auditVisualContinuity({
      artistProfile: artist,
      otherArtistProfiles: [otherArtist],
      scenes: [
        {
          sceneNumber: 1,
          sceneKind: 'vocal_lipsync',
          requiresLipSync: true,
          framing: 'Medium Close-Up chest up',
          location: 'Alpendre',
          wardrobe: 'Sobrecamisa oliva mangas compridas',
          singerPosition: 'Centro do alpendre',
          flowPrompt:
            'Medium Close-Up chest up of Daniel de Jesus, unmirrored anatomical left side of neck showing subtle black cross tattoo, face and mouth clearly visible.',
        },
        {
          sceneNumber: 2,
          sceneKind: 'broll',
          requiresLipSync: false,
          performanceMode: 'instrumental_performance',
          framing: 'Medium Shot',
          location: 'Salão',
          presentCharacters: ['Felipe'],
          ltxPrompt:
            'Medium shot of Felipe playing acoustic drum kit with natural wood shells and brass cymbals.',
        },
      ],
    })
    expect(goodAudit.passed).toBe(true)
    expect(goodAudit.issues.filter((i) => i.severity === 'error')).toHaveLength(0)
  })

  it('padrão definitivo de duas pranchas: interpreta CharacterSheet e BandSheet reais com nomes livres, extrai recortes sem alterar originais, protege BandSheet e expõe política de figurinos não permanentes', async () => {
    const pilotCharSheet = 'C:\\Projetos\\AtlasStudio-Piloto\\artist-daniel-de-jesus\\daniel_character_sheet_permanente.png'
    const pilotBandSheet = 'C:\\Projetos\\AtlasStudio-Piloto\\artist-daniel-de-jesus\\daniel_banda_permanente_5_integrantes.png'
    if (!fs.existsSync(pilotCharSheet) || !fs.existsSync(pilotBandSheet)) {
      return
    }

    // Registra hashes e mtimes originais dos arquivos do usuário para comprovar preservação integral
    const origCharHash = crypto.createHash('sha256').update(fs.readFileSync(pilotCharSheet)).digest('hex')
    const origBandHash = crypto.createHash('sha256').update(fs.readFileSync(pilotBandSheet)).digest('hex')

    // Copia com nomes totalmente arbitrários para provar que os nomes dos arquivos são apenas sugeridos
    const arbitraryCharCopy = path.join(tempRoot, 'uploads', 'foto_qualquer_cantor_01.png')
    const arbitraryBandCopy = path.join(tempRoot, 'uploads', 'galera_palco_final.png')
    fs.mkdirSync(path.dirname(arbitraryCharCopy), { recursive: true })
    fs.copyFileSync(pilotCharSheet, arbitraryCharCopy)
    fs.copyFileSync(pilotBandSheet, arbitraryBandCopy)

    const ch = channelRepository.create({
      name: 'Daniel de Jesus (Duas Pranchas)',
      description: 'Country Gospel',
      avatarPath: '',
      nicheId: null,
      youtubeUrl: '',
      color: '#35e58b',
      channelType: 'music',
      active: true,
      folderPath: null,
    })

    const orchestrator = new AiStudioProductionOrchestrator()

    // 1. Envia APENAS a CharacterSheet (sem foto individual separada) -> já interpreta e deixa pronto para solo!
    const wsChar = await orchestrator.uploadArtistIdentityImage('user-1', {
      channelId: ch.id,
      sourceFilePath: arbitraryCharCopy,
      role: 'character_sheet',
      explicitUserCharacterSheetReplace: true,
    })
    expect(wsChar.profile.permanentCharacterSheetPath).toBeTruthy()
    expect(wsChar.profile.characterSheetAnalysis).toBeTruthy()
    expect(wsChar.profile.characterSheetAnalysis?.detectedSubjectsCount).toBe(3)
    expect(wsChar.profile.characterSheetAnalysis?.crops.length).toBe(6) // 3 rostos + 3 poses
    expect(wsChar.profile.primaryOfficialImagePath).toBeTruthy()
    expect(fs.existsSync(wsChar.profile.primaryOfficialImagePath!)).toBe(true)
    expect(wsChar.readiness.readyForPaidGeneration).toBe(true)
    expect(wsChar.readiness.hasPermanentCharacterSheet).toBe(true)

    // 2. Envia a BandSheet com nome arbitrário -> interpreta automaticamente os 5 integrantes + OCR offline!
    const wsBand = await orchestrator.uploadArtistIdentityImage('user-1', {
      channelId: ch.id,
      sourceFilePath: arbitraryBandCopy,
      role: 'band_sheet',
      explicitUserBandSheetReplace: true,
    })
    expect(wsBand.profile.permanentBandSheetPath).toBeTruthy()
    expect(wsBand.profile.formationType).toBe('band')
    expect(wsBand.profile.bandSheetAnalysis).toBeTruthy()
    expect(wsBand.profile.bandSheetAnalysis?.layoutKind).toBe('split_ensemble_and_portraits')
    expect(wsBand.profile.bandSheetAnalysis?.detectedSubjectsCount).toBe(5)
    expect(wsBand.profile.bandMembers.length).toBe(5)

    // Verifica que todos os 5 integrantes possuem recortes limpos (rosto + corpo/instrumento) gravados em disco
    for (const member of wsBand.profile.bandMembers) {
      expect(member.extractedFaceCropPath).toBeTruthy()
      expect(fs.existsSync(member.extractedFaceCropPath!)).toBe(true)
      expect(member.extractedBodyInstrumentCropPath).toBeTruthy()
      expect(fs.existsSync(member.extractedBodyInstrumentCropPath!)).toBe(true)
      expect(member.primaryImagePath).toBe(member.extractedFaceCropPath)
    }

    // No Windows com OCR nativo pt-BR, verifica leitura automática dos nomes e funções da BandSheet real
    if (wsBand.profile.bandSheetAnalysis?.ocrUsed) {
      const namesJoined = wsBand.profile.bandMembers.map((m) => m.name.toLowerCase()).join(' | ')
      expect(namesJoined).toContain('rodrigo')
      expect(namesJoined).toContain('caio')
      expect(namesJoined).toContain('felipe')
      expect(namesJoined).toContain('lucas')
      expect(namesJoined).toContain('marcelo')
      const felipe = wsBand.profile.bandMembers.find((m) => /felipe/i.test(m.name))
      expect(felipe?.musicalRole).toMatch(/baterista/i)
      expect(felipe?.officialInstrument).toMatch(/bateria/i)
    }

    // 3. Proteção contra substituição automática da BandSheet
    expect(() =>
      aiStudioRepository.upsertArtistProfile({
        ownerUserId: 'user-1',
        channelId: ch.id,
        stageName: wsBand.profile.stageName,
        permanentBandSheetPath: arbitraryCharCopy,
        actor: 'automated_pipeline',
      }),
    ).toThrow(/BAND_SHEET_AUTO_REPLACE_FORBIDDEN/i)

    await expect(
      orchestrator.uploadArtistIdentityImage('user-1', {
        channelId: ch.id,
        sourceFilePath: arbitraryBandCopy,
        role: 'band_sheet',
      }),
    ).rejects.toThrow(/BAND_SHEET_REPLACE_CONFIRMATION_REQUIRED/i)

    // 4. Verifica contrato MCP `get_artist_references`: expõe política de figurinos NÃO permanentes + padrão de pranchas
    const executor = new AtlasToolsExecutor()
    const refsRes = await executor.execute(
      'get_artist_references',
      { channelId: ch.id, ownerUserId: 'user-1' },
      { authenticatedUserId: 'user-1', authVerified: true },
    )
    expect(refsRes.status).toBe('ok')
    const data = refsRes.data as {
      separationContract: {
        referenceWardrobePolicy: typeof REFERENCE_WARDROBE_POLICY
        consolidatedSheetsStandard: {
          filenamesAreSuggestedNotMandatory: boolean
          roleDefinedByAtlasRegistration: boolean
          originalsPreservedIntact: boolean
        }
      }
      permanentIdentity: {
        referenceWardrobeIsPermanent: boolean
        permanentBandSheet: string | null
        bandMembers: Array<{ extractedFaceCrop: string | null; extractedBodyInstrumentCrop: string | null }>
      }
    }
    expect(data.separationContract.referenceWardrobePolicy.wardrobeInReferenceSheetsIsPermanent).toBe(false)
    expect(data.separationContract.referenceWardrobePolicy.costumeDesignerMustCreateNewLooksPerProduction).toBe(true)
    expect(data.separationContract.consolidatedSheetsStandard.filenamesAreSuggestedNotMandatory).toBe(true)
    expect(data.separationContract.consolidatedSheetsStandard.roleDefinedByAtlasRegistration).toBe(true)
    expect(data.permanentIdentity.referenceWardrobeIsPermanent).toBe(false)
    expect(data.permanentIdentity.permanentBandSheet).toBeTruthy()
    expect(data.permanentIdentity.bandMembers.every((m) => Boolean(m.extractedFaceCrop))).toBe(true)

    // 5. Confirma integridade byte-a-byte dos arquivos originais do usuário (nunca modificados!)
    expect(crypto.createHash('sha256').update(fs.readFileSync(pilotCharSheet)).digest('hex')).toBe(origCharHash)
    expect(crypto.createHash('sha256').update(fs.readFileSync(pilotBandSheet)).digest('hex')).toBe(origBandHash)
  }, 45_000)

  it('detecta automaticamente duplas (2 integrantes) e bandas de tamanhos variados (4 integrantes) na análise de BandSheet', () => {
    const buildSyntheticBandSheet = (memberCount: number, w = 400, h = 225): Uint8Array => {
      const rgb = new Uint8Array(w * h * 3)
      const splitY = Math.round(h * 0.62)
      const captionY = Math.round(h * 0.88)
      const cellW = w / memberCount

      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 3
          let r = 215
          let g = 215
          let b = 215

          if (Math.abs(y - splitY) <= 1) {
            r = g = b = 12 // linha divisória horizontal escura
          } else if (y >= captionY) {
            r = g = b = 22 // faixa de legenda escura inferior
          } else if (y > splitY) {
            // Cartões inferiores com bordas verticais escuras e rosto colorido ao centro
            const localX = x % cellW
            if (localX < 2 || localX > cellW - 2) {
              r = g = b = 18
            } else {
              r = 160
              g = 125
              b = 95
            }
          } else {
            // Faixa superior com músicos tocando
            r = 150
            g = 130
            b = 110
          }
          rgb[i] = r
          rgb[i + 1] = g
          rgb[i + 2] = b
        }
      }
      return rgb
    }

    const duoPlan = analyzeBandSheetPixels(buildSyntheticBandSheet(2), 400, 225)
    expect(duoPlan.layoutKind).toBe('split_ensemble_and_portraits')
    expect(duoPlan.members.length).toBe(2)

    const quartetPlan = analyzeBandSheetPixels(buildSyntheticBandSheet(4), 400, 225)
    expect(quartetPlan.layoutKind).toBe('split_ensemble_and_portraits')
    expect(quartetPlan.members.length).toBe(4)
  })

  it('interpreta semanticamente o CharacterSheet oficial multipainel real do Daniel no Atlas Beta, extrai todas as regiões sem legendas/bordas, valida e suporta recorte manual', async () => {
    const betaOfficialSheet =
      'C:\\Projetos\\AtlasStudio-Piloto\\user-data\\channels\\ch-daniel-de-jesus-poc35\\artist-identity\\character_sheet\\charactersheet-20261128150610-42e8a51b.jpg'
    if (!fs.existsSync(betaOfficialSheet)) {
      return
    }

    const origHash = crypto.createHash('sha256').update(fs.readFileSync(betaOfficialSheet)).digest('hex')
    const ch = channelRepository.create({
      name: 'Daniel de Jesus (Prancha Editorial Oficial)',
      description: 'Country Gospel',
      avatarPath: '',
      nicheId: null,
      youtubeUrl: '',
      color: '#35e58b',
      channelType: 'music',
      active: true,
      folderPath: null,
    })

    const orchestrator = new AiStudioProductionOrchestrator()
    const ws = await orchestrator.uploadArtistIdentityImage('user-1', {
      channelId: ch.id,
      sourceFilePath: betaOfficialSheet,
      role: 'character_sheet',
      explicitUserCharacterSheetReplace: true,
    })

    const rep = ws.profile.characterSheetAnalysis
    expect(rep).toBeTruthy()
    expect(rep?.layoutKind).toBe('editorial_grid')
    expect(rep?.ocrUsed).toBe(true)
    expect(rep?.crops.length).toBeGreaterThanOrEqual(24)
    expect(rep?.crops.length).toBeLessThanOrEqual(28)

    // Nenhum recorte pode englobar a prancha inteira nem estar rejeitado!
    for (const crop of rep!.crops) {
      expect(crop.validationStatus).not.toBe('rejected')
      expect(crop.cropBox.width * crop.cropBox.height).toBeLessThan(0.25)
      expect(fs.existsSync(crop.cropPath)).toBe(true)
    }

    const categories = new Set(rep!.crops.map((c) => c.semanticCategory))

    // Verifica TODAS as regiões semânticas obrigatórias presentes no CharacterSheet oficial do Daniel!
    expect(categories.has('face_front')).toBe(true)
    expect(categories.has('face_three_quarter_left')).toBe(true)
    expect(categories.has('face_three_quarter_right')).toBe(true)
    expect(categories.has('face_profile_left')).toBe(true)
    expect(categories.has('face_profile_right')).toBe(true)
    expect(categories.has('face_closeup')).toBe(true)
    expect(categories.has('face_expression')).toBe(true)
    expect(categories.has('detail_eyes')).toBe(true)
    expect(categories.has('detail_beard')).toBe(true)
    expect(categories.has('detail_hair')).toBe(true)
    expect(categories.has('tattoo_neck')).toBe(true)
    expect(categories.has('tattoo_right_arm')).toBe(true)
    expect(categories.has('tattoo_left_arm')).toBe(true)
    expect(categories.has('body_front')).toBe(true)
    expect(categories.has('body_side')).toBe(true)
    expect(categories.has('body_back')).toBe(true)

    // Verifica vinculação automática de tatuagens sem espelhamento
    expect((ws.profile.tattoos?.length ?? 0)).toBeGreaterThanOrEqual(3)

    // Testa ferramenta de recorte manual + preservação durante reinterpretação + remoção limpa
    const wsManual = await orchestrator.saveManualSheetCrop('user-1', {
      channelId: ch.id,
      sheetRole: 'character_sheet',
      cropBox: { x: 0.01, y: 0.725, width: 0.14, height: 0.235 },
      semanticCategory: 'tattoo_right_arm',
      label: 'Tatuagem Braço Direito (Ajuste Manual)',
    })
    const manualCrop = wsManual.profile.characterSheetAnalysis?.crops.find(
      (c) => c.origin === 'manual_user_crop',
    )
    expect(manualCrop).toBeTruthy()
    expect(manualCrop?.validationStatus).toBe('validated')
    expect(fs.existsSync(manualCrop!.cropPath)).toBe(true)

    const wsAfterRemove = orchestrator.removeExtractedSheetCrop('user-1', {
      channelId: ch.id,
      sheetRole: 'character_sheet',
      cropId: manualCrop!.id,
    })
    expect(
      wsAfterRemove.profile.characterSheetAnalysis?.crops.some((c) => c.id === manualCrop!.id),
    ).toBe(false)

    // Validador determinístico bloqueia recortes inválidos (prancha inteira e múltiplos quadros juntos)
    const w = 200
    const h = 100
    const fakeMulti = new Uint8Array(w * h * 3)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 3
        const isGutter = x >= 96 && x <= 104
        const isBorder = x < 4 || x > 195 || y < 4 || y > 95
        if (isGutter || isBorder) {
          fakeMulti[i] = 20
          fakeMulti[i + 1] = 20
          fakeMulti[i + 2] = 20
        } else {
          fakeMulti[i] = (x * 3 + y * 5) % 200 + 40
          fakeMulti[i + 1] = (x * 2 + y * 7) % 180 + 40
          fakeMulti[i + 2] = (x * 5 + y * 2) % 160 + 40
        }
      }
    }
    const fakeCanvas = detectCanvasBackground(fakeMulti, w, h)
    const fullSheetCheck = validateCharacterSheetCropPixels(
      fakeMulti,
      w,
      h,
      2000,
      1000,
      { x: 0, y: 0, width: 1, height: 1 },
      fakeCanvas,
      { isMultiPanelSheet: true },
    )
    expect(fullSheetCheck.status).toBe('rejected')
    expect(fullSheetCheck.notes.join(' ')).toMatch(/CROP_COVERS_ENTIRE_SHEET|CROP_CONTAINS_MULTIPLE_PANELS/i)

    const twoFacesTogetherCheck = validateCharacterSheetCropPixels(
      fakeMulti,
      w,
      h,
      2000,
      1000,
      { x: 0.05, y: 0.1, width: 0.9, height: 0.7 },
      fakeCanvas,
      { isMultiPanelSheet: true },
    )
    expect(twoFacesTogetherCheck.status).toBe('rejected')
    expect(twoFacesTogetherCheck.notes.join(' ')).toContain('CROP_CONTAINS_MULTIPLE_PANELS')

    // Prancha original permanece 100% intacta byte-a-byte!
    expect(crypto.createHash('sha256').update(fs.readFileSync(betaOfficialSheet)).digest('hex')).toBe(origHash)
  }, 60_000)
})
