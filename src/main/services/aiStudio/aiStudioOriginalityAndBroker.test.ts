import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { migrateSchema } from '../../db/migrations'

const require = createRequire(import.meta.url)
const initSqlJs = require('sql.js') as typeof import('sql.js')

let activeDb: AppDatabase | null = null
let tempRoot = ''

vi.mock('../../db/database', () => ({
  getDb: () => {
    if (!activeDb) throw new Error('Test DB not initialized')
    return activeDb
  },
  flushDatabasePersist: () => {
    activeDb?.persist()
  },
  requestDatabasePersistSoon: () => {
    activeDb?.persist()
    return Boolean(activeDb)
  },
}))

vi.mock('../../paths', () => ({
  getUserDataPath: () => tempRoot || os.tmpdir(),
  getDatabasePath: () => path.join(tempRoot || os.tmpdir(), 'atlas-studio.db'),
}))

import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { projectRepository } from '../../repositories/projectRepository'
import {
  AI_STUDIO_SPECIALISTS,
  buildCompactSpecialistContext,
  extractAgyUsageTelemetry,
} from './AiStudioSpecialistOrchestrator'
import {
  forwardRpcToCentralBroker,
  startAtlasCentralBroker,
  startElectronInProcessCentralBroker,
  stopElectronInProcessCentralBroker,
} from './mcp/atlasCentralBroker'
import { planNaturalMusicCuts } from '../../../shared/aiStudio/cutPlanner'
import { inspectTrackMasterFirst } from '../../../shared/aiStudio/masterAudioInspector'
import { auditCreativeOriginality } from '../../../shared/aiStudio/originalityComparator'

const BASE_TABLES = `
  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
    project_type TEXT NOT NULL DEFAULT 'music', folder_path TEXT, channel_id TEXT,
    workspace TEXT NOT NULL DEFAULT 'music', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS channels (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
    avatar_path TEXT NOT NULL DEFAULT '', niche_id TEXT, youtube_url TEXT NOT NULL DEFAULT '',
    color TEXT NOT NULL DEFAULT '#35e58b', active INTEGER NOT NULL DEFAULT 1,
    folder_path TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS channel_videos (
    id TEXT PRIMARY KEY, channel_id TEXT NOT NULL, title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '', thumbnail_path TEXT NOT NULL DEFAULT '',
    scheduled_date TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'colocando',
    script_id TEXT, title_score REAL, title_analysis TEXT, title_analyzed_at TEXT,
    project_folder_path TEXT, project_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS niches (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, default_language TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '', skill_path TEXT NOT NULL,
    scripts_path TEXT NOT NULL DEFAULT '', memory_path TEXT NOT NULL,
    thumbnail TEXT, active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS scripts (
    id TEXT PRIMARY KEY, niche_id TEXT NOT NULL, title TEXT NOT NULL,
    topic TEXT NOT NULL, language TEXT NOT NULL, content TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL, folder_path TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS quick_prompts (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'custom',
    text TEXT NOT NULL, tab_id TEXT, project_id TEXT, is_public INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS music_tracks (
    id TEXT PRIMARY KEY, project_id TEXT, channel_id TEXT, name TEXT NOT NULL,
    original_path TEXT NOT NULL, preview_path TEXT NOT NULL, duration REAL NOT NULL DEFAULT 0,
    cut_mode TEXT NOT NULL DEFAULT 'automatico', cuts_json TEXT NOT NULL DEFAULT '[]',
    captions_json TEXT NOT NULL DEFAULT '[]', captions_language TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`

async function createMemoryWrappedDb(): Promise<{ db: AppDatabase; close: () => void }> {
  const SQL = await initSqlJs({
    locateFile: () => require.resolve('sql.js/dist/sql-wasm.wasm'),
  })
  const raw = new SQL.Database()
  raw.run(BASE_TABLES)
  const db: AppDatabase = {
    exec(sql: string) {
      raw.run(sql)
    },
    prepare(sql: string) {
      return {
        run(...params: unknown[]) {
          raw.run(sql, params as never[])
        },
        get(...params: unknown[]) {
          const stmt = raw.prepare(sql)
          stmt.bind(params as never[])
          const row = stmt.step() ? (stmt.getAsObject() as Record<string, unknown>) : undefined
          stmt.free()
          return row
        },
        all(...params: unknown[]) {
          const stmt = raw.prepare(sql)
          stmt.bind(params as never[])
          const rows: Record<string, unknown>[] = []
          while (stmt.step()) rows.push(stmt.getAsObject() as Record<string, unknown>)
          stmt.free()
          return rows
        },
      }
    },
    persist() {},
  }
  migrateSchema(db)
  return { db, close: () => raw.close() }
}

describe('Originality Engine, Auth-Bound Multi-User Broker & Multi-Process Concurrency (PoC-3.5 Post-Review)', () => {
  let closeRaw: (() => void) | null = null

  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-poc35-rev-'))
    const created = await createMemoryWrappedDb()
    activeDb = created.db
    closeRaw = created.close
  })

  afterEach(() => {
    closeRaw?.()
    activeDb = null
    if (tempRoot && fs.existsSync(tempRoot)) {
      fs.rmSync(tempRoot, { recursive: true, force: true })
    }
  })

  it('revogação do broker durante recebimento do corpo impede admissão tardia', async () => {
    const broker=await startAtlasCentralBroker()
    try {
      const grant=broker.issueSessionToken('user_alpha')
      let req: http.ClientRequest
      const result=new Promise<number>((resolve,reject)=>{
        req=http.request({socketPath:broker.url.slice(4),path:'/atlas-mcp-rpc',method:'POST',headers:{Authorization:'Bearer '+grant.token,'Content-Type':'application/json'}},res=>{
          res.resume(); res.on('end',()=>resolve(res.statusCode ?? 0))
        })
        req.on('error',reject)
        req.write('{"jsonrpc":"2.0",')
      })
      await vi.waitFor(()=>expect(broker.getMetrics().totalRequests).toBe(1))
      broker.revokeSessionToken(grant.token)
      req!.end('"id":1,"method":"tools/list"}')
      expect(await result).toBe(401)
      expect(broker.getSessionToolEvents(grant.token)).toEqual([])
    } finally {await broker.close()}
  })

  it('bloqueia acesso cruzado não autorizado (CROSS_USER_ACCESS_DENIED) e tentativa de falsificar ownerUserId via Broker Central', async () => {
    const chAlpha = channelRepository.create({
      name: 'Daniel de Jesus',
      description: 'Canal privado de user_alpha',
      avatarPath: '',
      nicheId: null,
      youtubeUrl: '',
      color: '#35e58b',
      channelType: 'music',
      active: true,
    })
    aiStudioRepository.upsertArtistProfile({
      ownerUserId: 'user_alpha',
      channelId: chAlpha.id,
      stageName: 'Daniel de Jesus',
      distinctiveMarks: 'Cruz no lado anatômico esquerdo do pescoço',
    })
    const projAlpha = projectRepository.create({
      name: 'Barulho Que Ele Fez',
      projectType: 'music',
      channelId: chAlpha.id,
      projectFolderPath: path.join(tempRoot, 'alpha-proj'),
    })
    const runAlpha = aiStudioRepository.createRun({
      ownerUserId: 'user_alpha',
      projectId: projAlpha.id,
      channelId: chAlpha.id,
      sunoStyle: 'Acoustic ballad 72 BPM',
    })
    const memAlpha = aiStudioRepository.recordMemoryItem({
      ownerUserId: 'user_alpha',
      scope: 'user',
      category: 'direction',
      memoryKey: 'active_singer',
      memoryValue: { rule: 'Preferir deslocamentos naturais do cantor' },
      status: 'candidate',
    })

    const broker = await startAtlasCentralBroker()
    try {
      const grantAlpha = broker.issueSessionToken('user_alpha', 'alpha-session')
      const grantIntruder = broker.issueSessionToken('user_intruder_beta', 'beta-session')

      // 1. Token inválido retorna erro de autenticação 401 (-32001)
      const unauthRes = await forwardRpcToCentralBroker({
        brokerUrl: broker.url,
        brokerToken: 'atk_forged_token',
        request: {
          jsonrpc: '2.0',
          id: 'bad-tok',
          method: 'tools/call',
          params: { name: 'list_memory_items', arguments: {} },
        },
      })
      expect(unauthRes.error?.code).toBe(-32001)

      // 2. user_intruder_beta tenta falsificar ownerUserId="user_alpha" -> CROSS_USER_ACCESS_DENIED
      const spoofRes = await forwardRpcToCentralBroker({
        brokerUrl: broker.url,
        brokerToken: grantIntruder.token,
        request: {
          jsonrpc: '2.0',
          id: 'spoof-1',
          method: 'tools/call',
          params: {
            name: 'list_memory_items',
            arguments: { ownerUserId: 'user_alpha' },
          },
        },
      })
      const spoofEnv = (
        spoofRes.result as { structuredContent: { status: string; error?: { code: string } } }
      ).structuredContent
      expect(spoofEnv.status).toBe('fatal_error')
      expect(spoofEnv.error?.code).toBe('CROSS_USER_ACCESS_DENIED')

      // 3. user_intruder_beta tenta ler projeto, artista, execução e memória de user_alpha sem informar ownerUserId -> TODOS bloqueados!
      const crossChecks: Array<{ tool: string; args: Record<string, unknown> }> = [
        { tool: 'get_project', args: { projectId: projAlpha.id } },
        { tool: 'get_artist_references', args: { channelId: chAlpha.id } },
        { tool: 'get_artist_history', args: { channelId: chAlpha.id } },
        {
          tool: 'review_memory_item',
          args: { requestId: 'intruder-rev-1', memoryId: memAlpha.id, decision: 'deleted' },
        },
        {
          tool: 'flow_generate_image',
          args: {
            projectId: projAlpha.id,
            requestId: 'intruder-flow-1',
            runId: runAlpha.id,
            estimatedCredits: 10,
            mockMode: true,
          },
        },
      ]

      for (const chk of crossChecks) {
        const res = await forwardRpcToCentralBroker({
          brokerUrl: broker.url,
          brokerToken: grantIntruder.token,
          request: {
            jsonrpc: '2.0',
            id: `cross-${chk.tool}`,
            method: 'tools/call',
            params: { name: chk.tool, arguments: chk.args },
          },
        })
        const env = (
          res.result as { structuredContent: { status: string; error?: { code: string } } }
        ).structuredContent
        expect(env.status).toBe('fatal_error')
        expect(env.error?.code).toBe('CROSS_USER_ACCESS_DENIED')
      }

      // 4. user_alpha legítimo acessa normalmente seus próprios recursos
      const legitRes = await forwardRpcToCentralBroker({
        brokerUrl: broker.url,
        brokerToken: grantAlpha.token,
        request: {
          jsonrpc: '2.0',
          id: 'legit-1',
          method: 'tools/call',
          params: { name: 'get_project', arguments: { projectId: projAlpha.id } },
        },
      })
      expect(
        (legitRes.result as { structuredContent: { status: string } }).structuredContent.status,
      ).toBe('ok')
      expect(broker.getMetrics().rejectedAuthRequests).toBe(1)
    } finally {
      await broker.close()
    }
  })

  it('detecta colisões semânticas (cenários reciclados, exemplos de manual, omissão de músicos elegíveis, cantor estático e URLs genéricas) e aprova conceito verdadeiramente original', async () => {
    const ch = channelRepository.create({
      name: 'Daniel de Jesus',
      description: 'Country Gospel',
      avatarPath: '',
      nicheId: null,
      youtubeUrl: '',
      color: '#35e58b',
      channelType: 'music',
      active: true,
    })
    aiStudioRepository.upsertArtistProfile({
      ownerUserId: 'user_alpha',
      channelId: ch.id,
      stageName: 'Daniel de Jesus',
      bandMembers: [
        { id: '1', name: 'Rodrigo', instrument: 'Guitarra elétrica / swells', basePhotoPaths: [] },
        { id: '2', name: 'Caio', instrument: 'Violão acústico', basePhotoPaths: [] },
        { id: '3', name: 'Felipe', instrument: 'Bateria com vassourinhas', basePhotoPaths: [] },
        { id: '4', name: 'Lucas', instrument: 'Violino / piano acústico', basePhotoPaths: [] },
        { id: '5', name: 'Marcelo', instrument: 'Baixo acústico', basePhotoPaths: [] },
      ],
    })
    const histProj = projectRepository.create({
      name: 'Quando Tudo Passar',
      description: 'Recital em catedral de pedra com terno de três peças azul-petróleo.',
      projectType: 'music',
      channelId: ch.id,
    })
    expect(histProj.id).toBeTruthy()

    const proj = projectRepository.create({
      name: 'Barulho Que Ele Fez',
      projectType: 'music',
      channelId: ch.id,
      projectFolderPath: path.join(tempRoot, 'orig-proj'),
    })
    const run = aiStudioRepository.createRun({
      ownerUserId: 'user_alpha',
      projectId: proj.id,
      channelId: ch.id,
      sunoStyle:
        'Brazilian country gospel acoustic ballad, fingerpicked acoustic guitar, soft piano, subtle pedal steel swells, upright bass and brushed snare',
    })
    aiStudioRepository.recordDecisionEvent({
      ownerUserId: 'user_alpha',
      projectId: proj.id,
      channelId: ch.id,
      targetKind: 'scene',
      targetId: 'rej-1',
      decision: 'rejected',
      reason: 'Rejeitado servir água em copo e arrumar cabos nos bastidores.',
    })

    const broker = await startAtlasCentralBroker()
    try {
      const grant = broker.issueSessionToken('user_alpha')

      // Caso 1: Conceito problemático (recicla estação ferroviária/oficina, remove Rodrigo e Felipe, cantor sentado imóvel, URL genérica)
      const badCheck = await forwardRpcToCentralBroker({
        brokerUrl: broker.url,
        brokerToken: grant.token,
        request: {
          jsonrpc: '2.0',
          id: 'orig-bad',
          method: 'tools/call',
          params: {
            name: 'check_creative_originality',
            arguments: {
              projectId: proj.id,
              runId: run.id,
              title: 'Repetição Ferroviária',
              format: 'hybrid',
              summaryScript:
                'Daniel permanece sentado do inicio ao fim na antiga estação ferroviária enquanto na oficina de bicicletas alguém vai servir água em copo.',
              locations: ['Antiga estação ferroviária de tijolos aparentes e oficina de bicicletas'],
              wardrobeLooks: ['Jaqueta de camurça tabaco sobre henley'],
              bandParticipation: 'Apenas Caio, Lucas e Marcelo; Rodrigo e Felipe não participam.',
              artistMovementDirection: 'Cantor sentado do inicio ao fim imóvel na banqueta.',
              researchReferences: [
                {
                  title: 'ASC Home',
                  url: 'https://theasc.com/',
                  accessedAt: '2026-11-25T20:00:00Z',
                  visuallyInspected: false,
                  observation: 'Luz natural',
                  originalAdaptation: 'Contraste quente/frio',
                },
              ],
            },
          },
        },
      })

      const badReport = (
        badCheck.result as {
          structuredContent: {
            data: {
              approved: boolean
              collisions: unknown[]
              researchAudit: { genericHomepageUrls: string[] }
              instrumentalLineupAudit: { missingEligibleBandMembers: string[] }
              singerAgencyAudit: { isOverlyStatic: boolean }
            }
          }
        }
      ).structuredContent.data

      expect(badReport.approved).toBe(false)
      expect(badReport.collisions.length).toBeGreaterThanOrEqual(2)
      expect(badReport.researchAudit.genericHomepageUrls).toContain('https://theasc.com/')
      expect(badReport.instrumentalLineupAudit.missingEligibleBandMembers.length).toBe(2)
      expect(badReport.singerAgencyAudit.isOverlyStatic).toBe(true)

      // Caso 2: Conceito genuinamente original, com os 5 músicos presentes conforme o áudio, deslocamento natural do cantor e URLs específicas
      const goodCheck = await forwardRpcToCentralBroker({
        brokerUrl: broker.url,
        brokerToken: grant.token,
        request: {
          jsonrpc: '2.0',
          id: 'orig-good',
          method: 'tools/call',
          params: {
            name: 'check_creative_originality',
            arguments: {
              projectId: proj.id,
              runId: run.id,
              title: 'O Turno Invisível na Torrefação da Serra',
              format: 'hybrid',
              summaryScript:
                'Daniel caminha pelo pátio de secagem de grãos ao entardecer e aproxima-se da tulha de madeira onde Rodrigo, Caio, Felipe, Lucas e Marcelo executam a balada; em paralelo, acompanhamos uma enfermeira rural voltando do plantão e sendo acolhida pela irmã e pelos vizinhos na varanda iluminada.',
              locations: [
                'Pátio de pedra e tulha histórica de madeira de uma pequena torrefação familiar na serra brasileira',
                ' Estrada vicinal de paralelepípedo e alpendre residencial de tijolo caiado',
              ],
              wardrobeLooks: [
                'Daniel com camisa de sarja algodão azul-petróleo escuro fosco aberta sobre camiseta crua de gola redonda larga e calça cáqui terrosa',
                'Rodrigo, Caio, Felipe, Lucas e Marcelo em tons terrosos de linho e algodão rústico',
              ],
              bandParticipation:
                'Banda completa de 5 integrantes coerente com o áudio: Caio no violão, Rodrigo nos swells de guitarra, Felipe na caixa com vassourinhas, Lucas no piano/violino e Marcelo no baixo.',
              artistMovementDirection:
                'Daniel percorre em caminhada calma o corredor do pátio com tracking backward estável na Estrofe 1, transita para o interior da tulha junto à banda no Refrão e aproxima-se do alpendre na Ponte.',
              researchReferences: [
                {
                  title: 'Chris Stapleton - Fire Away (Official Music Video dir. Tim Mattia)',
                  url: 'https://www.youtube.com/watch?v=gzyI462l86c',
                  accessedAt: '2026-11-25T20:00:00Z',
                  visuallyInspected: false,
                  observation: 'Narrativa dramática contida sem histrionismo',
                  originalAdaptation: 'Subtexto silencioso no ponto de virada da Estrofe 2',
                },
              ],
            },
          },
        },
      })

      const goodReport = (
        goodCheck.result as {
          structuredContent: {
            data: {
              approved: boolean
              collisions: Array<{ severity: string }>
              instrumentalLineupAudit: { passedLineupCheck: boolean }
              singerAgencyAudit: { isOverlyStatic: boolean }
            }
          }
        }
      ).structuredContent.data

      expect(goodReport.approved).toBe(true)
      expect(goodReport.collisions.filter((c) => c.severity === 'error')).toHaveLength(0)
      expect(goodReport.instrumentalLineupAudit.passedLineupCheck).toBe(true)
      expect(goodReport.singerAgencyAudit.isOverlyStatic).toBe(false)
    } finally {
      await broker.close()
    }
  })

  it('valida os 8 especialistas desacoplados (v2.1.0) e garante zero perda de escrita com 6 processos concorrentes reais via Broker Central Single-Writer', async () => {
    // 1. Verifica os 8 especialistas e contextos enxutos v2.1.0
    expect(Object.keys(AI_STUDIO_SPECIALISTS)).toHaveLength(8)
    const musicSpec = buildCompactSpecialistContext('music_intelligence')
    const fullDocs = Object.values(AI_STUDIO_SPECIALISTS).map((s) =>
      buildCompactSpecialistContext(s.id),
    )
    expect(musicSpec.knowledgeChars).toBeLessThan(16_000)
    expect(fullDocs.every((b) => b.knowledgeBundleHash.length >= 16)).toBe(true)

    const sampleTel = extractAgyUsageTelemetry('research', {
      startedAt: '2026-11-25T20:00:00.000Z',
      finishedAt: '2026-11-25T20:00:12.000Z',
      latencyMs: 12_000,
      exitCode: 3,
      rawStdout: JSON.stringify({
        conversation_id: 'conv-123',
        num_turns: 1,
        usage: { input_tokens: 4200, output_tokens: 800, thinking_tokens: 300, cache_read_tokens: 1200, total_tokens: 5000 },
        finished_reason: 'print_timeout',
      }),
      rawStderr: '',
      knowledgeBundleHash: musicSpec.knowledgeBundleHash,
      knowledgeCharsInjected: musicSpec.knowledgeChars,
      artifactsConsumed: [],
      artifactsProduced: ['03_Direcao/research-sources.json'],
    })
    expect(sampleTel.timeoutCause).toBe('agy_cli_print_timeout')
    expect(sampleTel.totalTokens).toBe(5000)

    // 2. Teste real de concorrência multiprocesso: 1 daemon single-writer + 6 processos filhos paralelos disparando --call simultaneamente!
    const mcpBundlePath = path.resolve(process.cwd(), 'dist-electron', 'atlas-ai-studio-mcp.mjs')
    expect(fs.existsSync(mcpBundlePath)).toBe(true)

    const procUserData = path.join(tempRoot, 'multiprocess-userdata')
    const procWorkspace = path.join(tempRoot, 'multiprocess-ws')
    const procAudit = path.join(tempRoot, 'multiprocess-audit.jsonl')
    fs.mkdirSync(procUserData, { recursive: true })
    fs.mkdirSync(procWorkspace, { recursive: true })

    const sharedToken = 'atk_multiprocess_test_secret_999'
    const daemon = spawn(
      process.execPath,
      [mcpBundlePath, '--broker-daemon', '--auth-user', 'user_concurrent', '--token', sharedToken],
      {
        env: {
          ...process.env,
          ATLAS_USER_DATA_DIR: procUserData,
          ATLAS_WORKSPACE_ROOT: procWorkspace,
          ATLAS_MCP_AUDIT_LOG_PATH: procAudit,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    )

    const readyInfo = await new Promise<{ url: string; port: number }>((resolve, reject) => {
      let buf = ''
      const timer = setTimeout(() => reject(new Error('Daemon startup timeout')), 15_000)
      daemon.stdout.on('data', (chunk: Buffer) => {
        buf += chunk.toString('utf8')
        const nl = buf.indexOf('\n')
        if (nl >= 0) {
          clearTimeout(timer)
          resolve(JSON.parse(buf.slice(0, nl)) as { url: string; port: number })
        }
      })
      daemon.once('error', reject)
    })

    try {
      // Dispara 6 processos Node independentes EXATAMENTE AO MESMO TEMPO gravando no mesmo banco via --call -> Broker!
      const workerPromises = Array.from({ length: 6 }, (_, idx) => {
        return new Promise<{ code: number | null; stdout: string }>((resolve, reject) => {
          const payload = JSON.stringify({
            projectId: `proj-conc-${idx + 1}`,
            requestId: `conc-req-${idx + 1}`,
            scope: 'user',
            category: 'concurrency_stress',
            memoryKey: `parallel_key_${idx + 1}`,
            memoryValue: { rule: `Worker paralelo ${idx + 1}` },
          })
          const child = spawn(
            process.execPath,
            [mcpBundlePath, '--call', 'record_feedback_memory', '--args', payload],
            {
              env: {
                ...process.env,
                ATLAS_USER_DATA_DIR: procUserData,
                ATLAS_WORKSPACE_ROOT: procWorkspace,
                ATLAS_BROKER_URL: readyInfo.url,
                ATLAS_BROKER_TOKEN: sharedToken,
              },
              stdio: ['ignore', 'pipe', 'pipe'],
            },
          )
          let out = ''
          child.stdout.on('data', (c: Buffer) => {
            out += c.toString('utf8')
          })
          child.once('error', reject)
          child.once('close', (code) => resolve({ code, stdout: out }))
        })
      })

      const results = await Promise.all(workerPromises)
      for (const r of results) {
        expect(r.code).toBe(0)
        const parsed = JSON.parse(r.stdout.trim()) as {
          result: { structuredContent: { status: string } }
        }
        expect(parsed.result.structuredContent.status).toBe('ok')
      }
    } finally {
      daemon.kill('SIGTERM')
      await new Promise((r) => setTimeout(r, 400))
    }

    // Reabre o arquivo SQLite em disco (Cold Restart) e comprova ZERO perda de escrita entre os 6 processos concorrentes!
    const SQL = await initSqlJs({
      locateFile: () => require.resolve('sql.js/dist/sql-wasm.wasm'),
    })
    const verifyDb = new SQL.Database(fs.readFileSync(path.join(procUserData, 'atlas-studio.db')))
    const stmt = verifyDb.prepare(
      "SELECT memory_key, owner_user_id FROM ai_studio_memory_items WHERE category = 'concurrency_stress' ORDER BY memory_key ASC",
    )
    const keys: string[] = []
    const owners = new Set<string>()
    while (stmt.step()) {
      const obj = stmt.getAsObject()
      keys.push(String(obj.memory_key))
      owners.add(String(obj.owner_user_id))
    }
    stmt.free()
    verifyDb.close()

    expect(keys).toEqual([
      'parallel_key_1',
      'parallel_key_2',
      'parallel_key_3',
      'parallel_key_4',
      'parallel_key_5',
      'parallel_key_6',
    ])
    expect([...owners]).toEqual(['user_concurrent'])
  }, 30_000)

  it('coordena Broker Central in-process no Electron bloqueando segundo escritor não coordenado, preserva duração do master e calcula syncOffsetSec dinâmico', async () => {
    const mcpBundlePath = path.resolve(process.cwd(), 'dist-electron', 'atlas-ai-studio-mcp.mjs')
    const sharedUserData = path.join(tempRoot, 'electron-coexist-userdata')
    fs.mkdirSync(sharedUserData, { recursive: true })
    const prevTempRoot = tempRoot
    tempRoot = sharedUserData

    // 1. Inicia o Broker Central in-process simulando o Electron Main Process dono do sql.js
    const electronBroker = await startElectronInProcessCentralBroker({
      defaultUserId: 'user_electron_owner',
    })
    try {
      const electronGrant = electronBroker.issueSessionToken('user_electron_owner', 'specialist-grant')

      // Escrita manual direta no mesmo processo Electron (repositório manual) + escrita externa via Named Pipe no mesmo banco!
      const manualProj = projectRepository.create({
        name: 'Projeto Manual Concorrente no Electron',
        projectType: 'music',
        projectFolderPath: path.join(sharedUserData, 'manual-proj'),
      })
      const ipcWrite = await forwardRpcToCentralBroker({
        brokerUrl: electronBroker.url,
        brokerToken: electronGrant.token,
        request: {
          jsonrpc: '2.0',
          id: 'elec-1',
          method: 'tools/call',
          params: {
            name: 'record_feedback_memory',
            arguments: {
              projectId: manualProj.id,
              requestId: 'elec-mem-1',
              scope: 'user',
              category: 'coexistence',
              memoryKey: 'shared_single_writer_ok',
              memoryValue: { rule: 'Mesmo sql.js do Electron' },
            },
          },
        },
      })
      expect(
        (ipcWrite.result as { structuredContent: { status: string } }).structuredContent.status,
      ).toBe('ok')
      expect(projectRepository.get(manualProj.id)?.name).toBe('Projeto Manual Concorrente no Electron')
      expect(
        aiStudioRepository
          .listMemoryItems({ ownerUserId: 'user_electron_owner', includeCandidates: true })
          .map((m) => m.memoryKey),
      ).toContain('shared_single_writer_ok')

      // 2. Um processo externo NÃO COORDENADO tentando abrir segunda instância sql.js (daemon ou fallback sem brokerUrl) em outro PID é BLOQUEADO!
      const rogueAttempt = await new Promise<{ code: number | null; stderr: string }>((resolve) => {
        const child = spawn(process.execPath, [mcpBundlePath, '--list-tools'], {
          env: {
            ...process.env,
            ATLAS_USER_DATA_DIR: sharedUserData,
            ATLAS_WORKSPACE_ROOT: path.join(sharedUserData, 'ws'),
            ATLAS_BROKER_URL: '',
            ATLAS_BROKER_TOKEN: '',
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        })
        let stderr = ''
        child.stderr.on('data', (c: Buffer) => {
          stderr += c.toString('utf8')
        })
        child.once('close', (code) => resolve({ code, stderr }))
      })
      expect(rogueAttempt.code).not.toBe(0)
      expect(rogueAttempt.stderr).toContain('UNCOORDINATED_SECOND_DB_WRITER_BLOCKED')
    } finally {
      await stopElectronInProcessCentralBroker()
      tempRoot = prevTempRoot
    }

    // 3. Verifica performance contemplativa justificada + nota auxiliar do comparador semântico
    const contemplativeAudit = auditCreativeOriginality(
      {
        title: 'Oração Intimista Recolhida',
        format: 'acoustic',
        summaryScript: 'Execução acústica intimista e contemplativa justificada pela atmosfera confessional.',
        locations: ['Varanda rural de pedra seca ao amanhecer'],
        wardrobeLooks: ['Camisa de linho verde-oliva fosco'],
        artistMovementDirection:
          'Performance contemplativa e recolhida artisticamente justificada pela delicadeza da oração.',
      },
      { includeKnowledgeDocExemplars: true },
    )
    expect(contemplativeAudit.approved).toBe(true)
    expect(contemplativeAudit.isAuxiliaryIndicator).toBe(true)

    // 4. Verifica preservação da duração real do master sobre preview mais curto + syncOffsetSec dinâmico (não fixo em 1.0s)
    const masterInfo = inspectTrackMasterFirst({
      originalPath: path.join(tempRoot, 'nonexistent-master.mp3'),
      previewPath: path.join(tempRoot, 'nonexistent-preview.wav'),
      dbDurationSec: 264.672,
    })
    expect(masterInfo.masterDurationSec).toBe(264.672)

    const cutPlan = planNaturalMusicCuts({
      analysis: {
        duration: 264.6,
        sampleRate: 22050,
        frameDuration: 0.046,
        energy: new Array(Math.ceil(264.672 / 0.046)).fill(0.12),
        silence: [
          { start: 0, end: 13.96 },
          { start: 28.05, end: 28.44 },
          { start: 55.18, end: 55.7 },
        ],
        onsets: [13.96, 28.44, 42.64, 55.7],
      },
      masterDurationSec: 264.672,
      captions: [
        { start: 13.96, end: 27.95, text: 'Nem todo amor sabe fazer barulho' },
        { start: 28.44, end: 42.5, text: 'Há quem se acostume a ser apoio' },
        { start: 42.64, end: 55.1, text: 'O mundo costuma dar valor' },
        { start: 55.7, end: 87.6, text: 'Não é pouca coisa ser presença quando a vida pesa' },
      ],
      generationMarginSec: 1.15,
    })
    expect(cutPlan.masterDurationSec).toBe(264.672)
    expect(cutPlan.cuts[cutPlan.cuts.length - 1]?.editEndSec).toBe(264.672)
    expect(cutPlan.coverageGapSec).toBe(0)
    const distinctOffsets = new Set(cutPlan.cuts.map((c) => c.syncOffsetSec))
    expect(distinctOffsets.size).toBeGreaterThanOrEqual(2)
  }, 20_000)
})
