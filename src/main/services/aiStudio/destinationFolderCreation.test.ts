import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { AI_STUDIO_SUBDIRS } from '../../../shared/aiStudio/types'
import { createIsolatedTestDb } from './aiStudioTestDb'

let activeDb: AppDatabase | null = null
let tempRoot = ''

vi.mock('../../db/database', async () => {
  const actual = await vi.importActual<typeof import('../../db/database')>('../../db/database')
  return {
    ...actual,
    getDb: () => {
      if (!activeDb) throw new Error('Test DB not initialized')
      return activeDb
    },
    flushDatabasePersist: () => activeDb?.persist(),
  }
})

vi.mock('../../paths', () => ({
  getUserDataPath: () => tempRoot || os.tmpdir(),
  getDatabasePath: () => path.join(tempRoot || os.tmpdir(), 'atlas-test.db'),
}))

import { projectRepository } from '../../repositories/projectRepository'
import { validateProductionDestinationFolder } from './storageManagementService'
import { AiStudioProductionOrchestrator } from './AiStudioProductionOrchestrator'
import { AtlasToolsExecutor } from './AtlasToolsExecutor'

function writeValidWav(filePath: string, durationSec = 2, sampleRate = 8000): Buffer {
  const numSamples = Math.round(sampleRate * durationSec)
  const dataSize = numSamples * 2
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + dataSize, 4)
  header.write('WAVE', 8)
  header.write('fmt ', 12)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20) // PCM
  header.writeUInt16LE(1, 22) // mono
  header.writeUInt32LE(sampleRate, 24)
  header.writeUInt32LE(sampleRate * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(dataSize, 40)
  const payload = Buffer.alloc(dataSize)
  // Pequena assinatura determinística para provar que o arquivo master nunca é sobrescrito
  payload.writeInt16LE(1234, 0)
  payload.writeInt16LE(-4321, 2)
  const full = Buffer.concat([header, payload])
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, full)
  return full
}

function sha256File(filePath: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex')
}

describe('Pasta de destino da nova produção — pasta do áudio master como padrão, validação e preservação', () => {
  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-dest-folder-'))
    activeDb = await createIsolatedTestDb()
  })

  afterEach(() => {
    activeDb = null
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  })

  it('usa automaticamente a pasta onde o WAV está localizado sem criar outra pasta raiz, organiza em subpastas e nunca sobrescreve o áudio master original', async () => {
    const owner = 'user-dest-default'
    const audioDir = path.join(tempRoot, 'Musicas', 'Abba Pai')
    const masterWav = path.join(audioDir, 'Abba_Pai_Master.wav')
    writeValidWav(masterWav, 2)
    const originalHash = sha256File(masterWav)
    const originalSize = fs.statSync(masterWav).size

    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor(),
    })

    const created = await orchestrator.createProductionRun({
      ownerUserId: owner,
      projectName: 'Abba Pai — Clipe Oficial',
      audioFilePath: masterWav,
      // Sem projectFolderPath informado -> backend deve adotar a pasta do áudio automaticamente
    })

    // 1. Destino exato é a pasta de origem do áudio (sem pasta raiz extra aninhada)
    expect(path.resolve(created.project.projectFolderPath!)).toBe(path.resolve(audioDir))
    expect(path.resolve(created.run.workspaceFolderPath!)).toBe(path.resolve(audioDir))
    expect(created.run.productionConfig?.destinationFolderSource).toBe('audio_folder')

    // 2. Subpastas estruturadas criadas dentro do destino sem arquivos soltos misturados na raiz
    const rootEntries = fs.readdirSync(audioDir, { withFileTypes: true })
    const rootFiles = rootEntries.filter((e) => e.isFile()).map((e) => e.name)
    const rootDirs = rootEntries.filter((e) => e.isDirectory()).map((e) => e.name)

    expect(rootFiles).toEqual(['Abba_Pai_Master.wav'])
    for (const sub of AI_STUDIO_SUBDIRS) {
      expect(rootDirs).toContain(sub)
    }
    // Nenhuma subpasta extra com slug do projeto foi criada dentro do destino
    expect(rootDirs.filter((d) => !AI_STUDIO_SUBDIRS.includes(d as (typeof AI_STUDIO_SUBDIRS)[number]))).toEqual([])

    // 3. Áudio master original 100% íntegro e jamais sobrescrito
    expect(fs.existsSync(masterWav)).toBe(true)
    expect(fs.statSync(masterWav).size).toBe(originalSize)
    expect(sha256File(masterWav)).toBe(originalHash)
    // E a cópia interna do Atlas foi salva fora da pasta do master (sem mexer no original)
    expect(created.track).not.toBeNull()
    expect(path.resolve(created.track!.originalPath)).not.toBe(path.resolve(masterWav))
  })

  it('persiste pastas independentes por produção (pasta do áudio vs pasta personalizada) e preserva caminhos de produções existentes', async () => {
    const owner = 'user-dest-multi'
    const dirA = path.join(tempRoot, 'Albuns', 'Cancao_A')
    const dirB = path.join(tempRoot, 'Albuns', 'Cancao_B')
    const customDirB = path.join(tempRoot, 'Producoes_Custom', 'Clipe_B')
    const legacyDir = path.join(tempRoot, 'Projetos_Antigos', 'Clipe_Legado')
    fs.mkdirSync(legacyDir, { recursive: true })

    const wavA = path.join(dirA, 'cancao_a.wav')
    const wavB = path.join(dirB, 'cancao_b.wav')
    writeValidWav(wavA, 2)
    writeValidWav(wavB, 2)

    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor(),
    })

    // Produção A: padrão automático = pasta do áudio A
    const runA = await orchestrator.createProductionRun({
      ownerUserId: owner,
      projectName: 'Canção A',
      audioFilePath: wavA,
    })

    // Produção B: pasta personalizada pelo usuário
    const runB = await orchestrator.createProductionRun({
      ownerUserId: owner,
      projectName: 'Canção B',
      audioFilePath: wavB,
      projectFolderPath: customDirB,
      projectFolderCustomized: true,
    })

    expect(path.resolve(runA.project.projectFolderPath!)).toBe(path.resolve(dirA))
    expect(path.resolve(runA.run.workspaceFolderPath!)).toBe(path.resolve(dirA))
    expect(runA.run.productionConfig?.destinationFolderSource).toBe('audio_folder')

    expect(path.resolve(runB.project.projectFolderPath!)).toBe(path.resolve(customDirB))
    expect(path.resolve(runB.run.workspaceFolderPath!)).toBe(path.resolve(customDirB))
    expect(runB.run.productionConfig?.destinationFolderSource).toBe('custom')
    expect(fs.existsSync(path.join(customDirB, '01_Audio'))).toBe(true)
    // A pasta original do áudio B não recebeu subpastas pois o usuário personalizou outro destino
    expect(fs.existsSync(path.join(dirB, '01_Audio'))).toBe(false)

    // Produção existente (legada) já tem projectFolderPath -> vinculando novo run com outro áudio deve PRESERVAR o caminho existente!
    const existingProject = projectRepository.create({
      name: 'Projeto Existente Preservado',
      description: 'Produção anterior',
      projectType: 'music',
      projectFolderPath: legacyDir,
    })

    const runLegacy = await orchestrator.createProductionRun({
      ownerUserId: owner,
      projectId: existingProject.id,
      audioFilePath: wavB,
    })

    expect(path.resolve(runLegacy.project.projectFolderPath!)).toBe(path.resolve(legacyDir))
    expect(path.resolve(runLegacy.run.workspaceFolderPath!)).toBe(path.resolve(legacyDir))
    expect(runLegacy.run.productionConfig?.destinationFolderSource).toBe('existing_project')

    // Hub lista projectFolderPath nos projetos musicais existentes para preservação também na UI
    const hub = orchestrator.listHubData(owner)
    const listedLegacy = hub.musicProjects.find((p) => p.id === existingProject.id)
    expect(listedLegacy?.projectFolderPath).toBe(legacyDir)
  })

  it('valida permissões de escrita e espaço disponível em disco e bloqueia criação antes de gravar no banco quando inválido', async () => {
    const owner = 'user-dest-validation'
    const validDir = path.join(tempRoot, 'ValidDest')
    const wav = path.join(validDir, 'song.wav')
    writeValidWav(wav, 2)

    // 1. Pasta válida: permissão OK + espaço saudável
    const ok = validateProductionDestinationFolder(validDir, {
      audioFilePath: wav,
      overrideFreeBytes: 40 * 1024 ** 3,
      overrideTotalBytes: 250 * 1024 ** 3,
    })
    expect(ok.canProceed).toBe(true)
    expect(ok.writable).toBe(true)
    expect(ok.hasSufficientSpace).toBe(true)
    expect(ok.status).toBe('valid')
    expect(ok.masterAudioInsideTarget).toBe(true)
    expect(ok.masterAudioPreserved).toBe(true)

    // 2. Aviso de espaço baixo (entre 1.5 GB e 5 GB): permite prosseguir com aviso claro
    const lowWarn = validateProductionDestinationFolder(validDir, {
      audioFilePath: wav,
      overrideFreeBytes: 3.2 * 1024 ** 3,
      overrideTotalBytes: 250 * 1024 ** 3,
    })
    expect(lowWarn.canProceed).toBe(true)
    expect(lowWarn.status).toBe('warning_low_space')
    expect(lowWarn.warningMessage).toContain('3.20 GB')

    // 3. Caminho apontando para arquivo (não pasta) -> inválido
    const fileAsFolder = validateProductionDestinationFolder(wav)
    expect(fileAsFolder.canProceed).toBe(false)
    expect(fileAsFolder.status).toBe('invalid_path')

    // 4. Sem permissão de escrita -> bloqueia createProductionRun antes de criar projeto órfão no banco
    const orchReadOnly = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor(),
      destinationFolderValidator: (dir, opts) =>
        validateProductionDestinationFolder(dir, {
          ...opts,
          overrideWritable: false,
          overrideFreeBytes: 50 * 1024 ** 3,
        }),
    })

    await expect(
      orchReadOnly.createProductionRun({
        ownerUserId: owner,
        projectName: 'Bloqueada Sem Permissao',
        audioFilePath: wav,
      }),
    ).rejects.toThrow(/DESTINATION_FOLDER_NOT_WRITABLE/)
    expect(projectRepository.list({ projectType: 'music' })).toHaveLength(0)

    // 5. Espaço crítico insuficiente (< 1.5 GB) -> bloqueia createProductionRun antes de criar projeto no banco
    const orchNoSpace = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor(),
      destinationFolderValidator: (dir, opts) =>
        validateProductionDestinationFolder(dir, {
          ...opts,
          overrideWritable: true,
          overrideFreeBytes: 0.4 * 1024 ** 3,
          overrideTotalBytes: 250 * 1024 ** 3,
        }),
    })

    await expect(
      orchNoSpace.createProductionRun({
        ownerUserId: owner,
        projectName: 'Bloqueada Sem Espaco',
        audioFilePath: wav,
      }),
    ).rejects.toThrow(/DESTINATION_FOLDER_INSUFFICIENT_SPACE/)
    expect(projectRepository.list({ projectType: 'music' })).toHaveLength(0)
  })
})
