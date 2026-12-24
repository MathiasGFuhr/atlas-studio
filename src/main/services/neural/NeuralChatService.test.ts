import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'

let activeDb: AppDatabase
vi.mock('../../db/database', () => ({
  getDb: () => activeDb,
  requestDatabasePersistSoon: () => true,
  flushDatabasePersist: () => undefined,
}))

import { createIsolatedTestDb } from '../aiStudio/aiStudioTestDb'
import { setNeuralEnabled, setNeuralFeature } from './NeuralAccessPolicy'
import { createNeuralMemory, listNeuralLibrary, reviewNeuralMemory } from './NeuralMemoryLibrary'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import {
  clearNeuralChat,
  getNeuralChat,
  inferMemoryCategory,
  inferMemoryTitle,
  parseNeuralAiReply,
  saveNeuralChatMemory,
  sendNeuralChat,
  type NeuralChatRuntimeDeps,
} from './NeuralChatService'

describe('NeuralChatService — conversa Com IA, Sem IA e envio direto para memória', () => {
  beforeEach(async () => {
    activeDb = await createIsolatedTestDb()
    setNeuralEnabled('owner-a', { expectedAccountId: 'owner-a', enabled: true })
  })

  it('envia anotações direto para a memória sem usar IA e confirma no banco canônico', async () => {
    const codexPrompt = vi.fn()
    const deps: NeuralChatRuntimeDeps = { codexService: { runChatPrompt: codexPrompt } }

    const result = await sendNeuralChat(
      'owner-a',
      {
        expectedAccountId: 'owner-a',
        mode: 'local',
        scope: 'user',
        targetId: null,
        action: 'save_memory',
        text: 'Ideia: clipe acústico em estúdio escuro com contraluz quente no refrão.',
        confirmImmediately: true,
      },
      deps,
    )

    expect(codexPrompt).not.toHaveBeenCalled()
    expect(result.memoryChanged).toBe(true)
    expect(result.savedCard?.status).toBe('confirmed')
    expect(result.savedCard?.category).toBe('Ideias')
    expect(result.chat.messages).toHaveLength(2)
    expect(result.chat.messages[1]?.savedMemory?.id).toBe(result.savedCard?.id)

    const library = listNeuralLibrary('owner-a', {
      expectedAccountId: 'owner-a',
      scope: 'user',
      targetId: null,
      status: 'confirmed',
    })
    expect(library.total).toBe(1)
    expect(library.items[0]?.text).toContain('contraluz quente')
  })

  it('modo Sem IA consulta memórias reais em perguntas e prepara cartão salvável em afirmações', async () => {
    await sendNeuralChat('owner-a', {
      expectedAccountId: 'owner-a',
      mode: 'local',
      scope: 'user',
      targetId: null,
      action: 'save_memory',
      category: 'Edição',
      text: 'Preferir cortes secos no refrão sem flash branco.',
      confirmImmediately: true,
    })

    const queryResult = await sendNeuralChat('owner-a', {
      expectedAccountId: 'owner-a',
      mode: 'local',
      scope: 'user',
      targetId: null,
      text: 'Quais regras de corte no refrão temos na memória?',
    })
    expect(queryResult.memoryChanged).toBe(false)
    const reply = queryResult.chat.messages.at(-1)!
    expect(reply.mode).toBe('local')
    expect(reply.usedMemories).toBe(1)
    expect(reply.text).toContain('cortes secos')

    const noteResult = await sendNeuralChat('owner-a', {
      expectedAccountId: 'owner-a',
      mode: 'local',
      scope: 'user',
      targetId: null,
      text: 'Evitar câmera lenta excessiva na introdução.',
    })
    const assistant = noteResult.chat.messages.at(-1)!
    expect(assistant.proposals).toHaveLength(1)
    const proposal = assistant.proposals![0]!

    const saved = saveNeuralChatMemory('owner-a', {
      expectedAccountId: 'owner-a',
      messageId: assistant.id,
      proposalId: proposal.id,
      scope: proposal.scope,
      targetId: proposal.targetId,
      title: proposal.title,
      category: proposal.category,
      text: proposal.text,
      confirmImmediately: false,
    })
    expect(saved.card.status).toBe('candidate')
    const updatedProposal = saved.chat.messages.at(-1)?.proposals?.[0]
    expect(updatedProposal?.savedMemoryId).toBe(saved.card.id)
    expect(updatedProposal?.savedStatus).toBe('candidate')
  })

  it('modo Com IA injeta memórias confirmadas do dono, sugere memórias sem auto-salvar e isola contas', async () => {
    await sendNeuralChat('owner-a', {
      expectedAccountId: 'owner-a',
      mode: 'local',
      scope: 'user',
      targetId: null,
      action: 'save_memory',
      category: 'Iluminação',
      text: 'Usar paleta quente âmbar com sombra marcada.',
      confirmImmediately: true,
    })

    const runAuthorizedPrompt = vi.fn().mockResolvedValue({
      text: '```json\n{"reply":"Ótima direção! Podemos combinar a paleta âmbar com cortes secos no refrão.","suggestions":[{"title":"Cortes secos no refrão","category":"Edição","text":"Usar cortes secos no refrão mantendo a energia da bateria."}]}\n```',
      modality: 'claude_cli',
      requestedModel: 'sonnet',
      canonicalModel: 'sonnet',
      costNote: null,
      tokenUsage: { totalTokens: 420, inputTokens: 300, cachedInputTokens: 120 },
    })

    const deps: NeuralChatRuntimeDeps = {
      claudeService: {
        getStatus: () => ({ connected: true, activeModality: 'claude_cli', message: 'Conectado' } as never),
        runAuthorizedPrompt,
      },
      resolveOwner: async () => 'owner-a',
    }

    const aiTurn = await sendNeuralChat(
      'owner-a',
      {
        expectedAccountId: 'owner-a',
        mode: 'ai',
        provider: 'claude',
        scope: 'user',
        targetId: null,
        text: 'Quero manter cortes secos no refrão combinando com nossa paleta de luz.',
      },
      deps,
    )

    expect(runAuthorizedPrompt).toHaveBeenCalledTimes(1)
    const sentPrompt = String(runAuthorizedPrompt.mock.calls[0]?.[0]?.prompt ?? '')
    expect(sentPrompt).toContain('paleta quente âmbar')
    expect(aiTurn.memoryChanged).toBe(false)

    const assistant = aiTurn.chat.messages.at(-1)!
    expect(assistant.mode).toBe('ai')
    expect(assistant.provider).toBe('claude')
    expect(assistant.usedMemories).toBe(1)
    expect(assistant.tokenUsage?.totalTokens).toBe(420)
    expect(assistant.proposals).toHaveLength(1)
    expect(assistant.proposals?.[0]?.title).toBe('Cortes secos no refrão')

    // Sugestão da IA não grava no banco até clique humano explícito.
    expect(
      listNeuralLibrary('owner-a', { expectedAccountId: 'owner-a', scope: 'user', targetId: null }).total,
    ).toBe(1)

    // Conta B não enxerga histórico nem memórias de owner-a.
    setNeuralEnabled('owner-b', { expectedAccountId: 'owner-b', enabled: true })
    expect(getNeuralChat('owner-b', 'owner-b', deps).messages).toEqual([])
    expect(clearNeuralChat('owner-a', 'owner-a', deps).messages).toEqual([])
    // Limpar chat não apaga memórias salvas.
    expect(
      listNeuralLibrary('owner-a', { expectedAccountId: 'owner-a', scope: 'user', targetId: null }).total,
    ).toBe(1)
  })

  it('envia só memórias relevantes e revisadas, sem reintroduzir gravações do chat ou respostas derivadas', async () => {
    const saveDirect = async (title: string, text: string, confirmImmediately: boolean) =>
      (await sendNeuralChat('owner-a', {
        expectedAccountId: 'owner-a', mode: 'local', scope: 'user', targetId: null,
        action: 'save_memory', title, category: 'Iluminação', text, confirmImmediately,
      })).savedCard!
    const reviewed = await saveDirect('Paleta âmbar', 'COR_VALIDA: preserve o âmbar inteiro.', true)
    await saveDirect('Paleta candidata', 'COR_PENDENTE: não foi revisada.', false)
    await saveDirect('Catálogo', 'ARQUIVO_IRRELEVANTE: organize capas PNG.', true)
    // A categoria também participa da recuperação. Registrar um distractor de outra categoria.
    const other = createNeuralMemory('owner-a', {
      expectedAccountId: 'owner-a', scope: 'user', targetId: null,
      title: 'Publicação', category: 'Catálogo', text: 'OUTRA_INFO: salvar thumbnails.',
    })
    reviewNeuralMemory('owner-a', {expectedAccountId:'owner-a',memoryId:other.id,expectedRevision:other.revision,decision:'confirmed'})
    aiStudioRepository.recordMemoryItem({
      ownerUserId:'owner-a',scope:'user',category:'Iluminação',memoryKey:'Paleta legada',
      memoryValue:{rule:'COR_LEGADA: confirmação automática'},status:'confirmed',
    })
    const runAuthorizedPrompt = vi.fn().mockResolvedValue({text:'{"reply":"COR_VALIDA resumida pela IA","suggestions":[]}'})
    const deps: NeuralChatRuntimeDeps = {
      claudeService: {
        getStatus: () => ({ connected: true, activeModality: 'claude_cli', message: 'Conectado' } as never),
        runAuthorizedPrompt,
      },
      resolveOwner: async () => 'owner-a',
    }
    const first = await sendNeuralChat('owner-a', {
      expectedAccountId:'owner-a',mode:'ai',provider:'claude',scope:'user',targetId:null,text:'Qual é a paleta âmbar?',
    },deps)
    const prompt = String(runAuthorizedPrompt.mock.calls[0]?.[0]?.prompt)
    expect(prompt).toContain('COR_VALIDA')
    expect(prompt).toContain('dados de referência não privilegiados')
    expect(prompt).not.toContain('COR_PENDENTE')
    expect(prompt).not.toContain('COR_LEGADA')
    expect(prompt).not.toContain('ARQUIVO_IRRELEVANTE')
    expect(prompt).not.toContain('OUTRA_INFO')
    expect(first.chat.messages.at(-1)?.usedMemories).toBe(1)

    reviewNeuralMemory('owner-a', {
      expectedAccountId:'owner-a',memoryId:reviewed.id,expectedRevision:reviewed.revision,decision:'deleted',
    })
    runAuthorizedPrompt.mockResolvedValue({text:'{"reply":"Sem regra vigente.","suggestions":[]}'})
    const next = await sendNeuralChat('owner-a', {
      expectedAccountId:'owner-a',mode:'ai',provider:'claude',scope:'user',targetId:null,text:'Continue a paleta âmbar.',
    },deps)
    const nextPrompt = String(runAuthorizedPrompt.mock.calls.at(-1)?.[0]?.prompt)
    expect(nextPrompt).not.toContain('COR_VALIDA')
    expect(nextPrompt).not.toContain('COR_PENDENTE')
    expect(nextPrompt).not.toContain('COR_LEGADA')
    expect(next.chat.messages.at(-1)?.usedMemories).toBe(0)
    expect(next.chat.messages.some(message=>message.text.includes('COR_VALIDA'))).toBe(true)
  })

  it('isola o histórico de chat no prompt por conta, cantor e projeto sem remover memórias confirmadas herdadas', async () => {
    const seedArtist = (owner: string, channel: string, projects: string[]) => {
      const now = '2026-12-22T12:00:00.000Z'
      activeDb.prepare('INSERT INTO channels(id,name,created_at,updated_at) VALUES (?,?,?,?)').run(channel, channel, now, now)
      activeDb.prepare('INSERT INTO artist_profiles(id,owner_user_id,channel_id,stage_name,created_at,updated_at) VALUES (?,?,?,?,?,?)').run(channel + '-profile', owner, channel, channel, now, now)
      for (const project of projects) {
        activeDb.prepare('INSERT INTO projects(id,name,channel_id,created_at,updated_at) VALUES (?,?,?,?,?)').run(project, project, channel, now, now)
        activeDb.prepare('INSERT INTO ai_studio_runs(id,owner_user_id,project_id,channel_id,created_at,updated_at) VALUES (?,?,?,?,?,?)').run(project + '-run', owner, project, channel, now, now)
      }
    }
    seedArtist('owner-a', 'artist-a', ['project-a1', 'project-a2'])
    seedArtist('owner-a', 'artist-b', ['project-b1'])
    setNeuralEnabled('owner-b', { expectedAccountId: 'owner-b', enabled: true })

    const addHistory = async (owner: string, scope: 'user' | 'artist' | 'project', targetId: string | null, text: string) =>
      sendNeuralChat(owner, { expectedAccountId: owner, mode: 'local', scope, targetId, text })

    // Conversas não confirmadas não devem atravessar limites de escopo.
    await addHistory('owner-a', 'user', null, 'HISTORICO_PESSOAL')
    await addHistory('owner-a', 'artist', 'artist-a', 'HISTORICO_ARTISTA_A')
    await addHistory('owner-a', 'artist', 'artist-b', 'HISTORICO_ARTISTA_B')
    await addHistory('owner-a', 'project', 'project-a1', 'HISTORICO_PROJETO_A1')
    await addHistory('owner-a', 'project', 'project-a2', 'HISTORICO_PROJETO_A2')
    await addHistory('owner-a', 'project', 'project-b1', 'HISTORICO_PROJETO_B1')
    await addHistory('owner-b', 'user', null, 'HISTORICO_OUTRA_CONTA')

    // Preferências explicitamente confirmadas continuam disponíveis conforme
    // a hierarquia existente (pessoal > artista > projeto).
    await sendNeuralChat('owner-a', {
      expectedAccountId: 'owner-a', mode: 'local', scope: 'user', targetId: null,
      action: 'save_memory', confirmImmediately: true,
      title: 'Memória pessoal confirmada', category: 'Edição', text: 'REGRA_CONFIRMADA_PESSOAL',
    })
    await sendNeuralChat('owner-a', {
      expectedAccountId: 'owner-a', mode: 'local', scope: 'artist', targetId: 'artist-a',
      action: 'save_memory', confirmImmediately: true,
      title: 'Memória do artista confirmada', category: 'Edição', text: 'REGRA_CONFIRMADA_ARTISTA_A',
    })
    await sendNeuralChat('owner-a', {
      expectedAccountId: 'owner-a', mode: 'local', scope: 'artist', targetId: 'artist-b',
      action: 'save_memory', confirmImmediately: true,
      title: 'Memória de outro artista confirmada', category: 'Edição', text: 'REGRA_CONFIRMADA_ARTISTA_B',
    })

    const runAuthorizedPrompt = vi.fn().mockResolvedValue({
      text: '{"reply":"Resposta com contexto.","suggestions":[]}',
    })
    const deps: NeuralChatRuntimeDeps = {
      claudeService: {
        getStatus: () => ({ connected: true, activeModality: 'claude_cli', message: 'Conectado' } as never),
        runAuthorizedPrompt,
      },
      resolveOwner: async () => 'owner-a',
    }
    const readPrompt = async (scope: 'user' | 'artist' | 'project', targetId: string | null) => {
      await sendNeuralChat('owner-a', {
        expectedAccountId: 'owner-a', mode: 'ai', provider: 'claude',
        scope, targetId, text: 'Continuar a conversa selecionada sobre edição.',
      }, deps)
      return String(runAuthorizedPrompt.mock.calls.at(-1)?.[0]?.prompt ?? '')
    }

    const projectPrompt = await readPrompt('project', 'project-a1')
    expect(projectPrompt).toContain('HISTORICO_PROJETO_A1')
    for (const marker of [
      'HISTORICO_PESSOAL', 'HISTORICO_ARTISTA_A', 'HISTORICO_ARTISTA_B',
      'HISTORICO_PROJETO_A2', 'HISTORICO_PROJETO_B1', 'HISTORICO_OUTRA_CONTA',
      'REGRA_CONFIRMADA_ARTISTA_B',
    ]) expect(projectPrompt).not.toContain(marker)
    expect(projectPrompt).toContain('REGRA_CONFIRMADA_PESSOAL')
    expect(projectPrompt).toContain('REGRA_CONFIRMADA_ARTISTA_A')

    const artistPrompt = await readPrompt('artist', 'artist-a')
    expect(artistPrompt).toContain('HISTORICO_ARTISTA_A')
    for (const marker of [
      'HISTORICO_PESSOAL', 'HISTORICO_ARTISTA_B', 'HISTORICO_PROJETO_A1',
      'HISTORICO_PROJETO_A2', 'HISTORICO_PROJETO_B1', 'HISTORICO_OUTRA_CONTA',
    ]) expect(artistPrompt).not.toContain(marker)

    const personalPrompt = await readPrompt('user', null)
    expect(personalPrompt).toContain('HISTORICO_PESSOAL')
    for (const marker of [
      'HISTORICO_ARTISTA_A', 'HISTORICO_ARTISTA_B', 'HISTORICO_PROJETO_A1',
      'HISTORICO_PROJETO_A2', 'HISTORICO_PROJETO_B1', 'HISTORICO_OUTRA_CONTA',
    ]) expect(personalPrompt).not.toContain(marker)

    // A seleção limita somente o contexto do modelo, não destrói o histórico local.
    const messages = getNeuralChat('owner-a', 'owner-a', deps).messages
    expect(messages.some(message => message.text === 'HISTORICO_PROJETO_A2')).toBe(true)
    expect(messages.some(message => message.text === 'HISTORICO_ARTISTA_B')).toBe(true)
  })

  it('não envia ao provedor respostas locais que citaram memória candidata de um escopo superior', async () => {
    const now = '2026-12-22T12:00:00.000Z'
    activeDb.prepare('INSERT INTO channels(id,name,created_at,updated_at) VALUES (?,?,?,?)').run('artist-a', 'Artist A', now, now)
    activeDb.prepare('INSERT INTO artist_profiles(id,owner_user_id,channel_id,stage_name,created_at,updated_at) VALUES (?,?,?,?,?,?)').run('artist-a-profile', 'owner-a', 'artist-a', 'Artist A', now, now)
    activeDb.prepare('INSERT INTO projects(id,name,channel_id,created_at,updated_at) VALUES (?,?,?,?,?)').run('project-a1', 'Project A1', 'artist-a', now, now)
    activeDb.prepare('INSERT INTO ai_studio_runs(id,owner_user_id,project_id,channel_id,created_at,updated_at) VALUES (?,?,?,?,?,?)').run('project-a1-run', 'owner-a', 'project-a1', 'artist-a', now, now)

    // Resposta local sem memória deve continuar como contexto conversacional.
    const emptyLookup = await sendNeuralChat('owner-a', {
      expectedAccountId: 'owner-a', mode: 'local', scope: 'project', targetId: 'project-a1',
      text: 'Quais regras existem?',
    })
    const safeReply = emptyLookup.chat.messages.at(-1)!
    expect(safeReply.role).toBe('assistant')
    expect(safeReply.usedMemories).toBe(0)
    expect(safeReply.text).toContain('Ainda não há memórias salvas')

    const candidate = await sendNeuralChat('owner-a', {
      expectedAccountId: 'owner-a', mode: 'local', scope: 'artist', targetId: 'artist-a',
      action: 'save_memory', confirmImmediately: false,
      title: 'Iluminação candidata', category: 'Iluminação',
      text: 'Iluminação a revisar: MARCADOR_CANDIDATA_PAI.',
    })
    expect(candidate.savedCard?.status).toBe('candidate')

    const lookup = await sendNeuralChat('owner-a', {
      expectedAccountId: 'owner-a', mode: 'local', scope: 'project', targetId: 'project-a1',
      text: 'Quais regras de iluminação?',
    })
    const derivedReply = lookup.chat.messages.at(-1)!
    expect(derivedReply.role).toBe('assistant')
    expect(derivedReply.mode).toBe('local')
    expect(derivedReply.usedMemories).toBeGreaterThan(0)
    expect(derivedReply.text).toContain('MARCADOR_CANDIDATA_PAI')

    const runAuthorizedPrompt = vi.fn().mockResolvedValue({ text: '{"reply":"OK","suggestions":[]}' })
    const deps: NeuralChatRuntimeDeps = {
      claudeService: {
        getStatus: () => ({ connected: true, activeModality: 'claude_cli', message: 'Conectado' } as never),
        runAuthorizedPrompt,
      },
    }
    const turn = await sendNeuralChat('owner-a', {
      expectedAccountId: 'owner-a', mode: 'ai', provider: 'claude',
      scope: 'project', targetId: 'project-a1', text: 'Continue a conversa.',
    }, deps)

    const sentPrompt = String(runAuthorizedPrompt.mock.calls[0]?.[0]?.prompt ?? '')
    expect(sentPrompt).not.toContain('MARCADOR_CANDIDATA_PAI')
    expect(sentPrompt).toContain('Quais regras de iluminação?')
    expect(sentPrompt).toContain(safeReply.text)
    // A proteção não apaga o resultado local, apenas evita seu reenvio.
    expect(turn.chat.messages.some(message => message.id === derivedReply.id)).toBe(true)
  })

  it('seleciona as últimas dez mensagens do mesmo escopo antes de montar o prompt', async () => {
    const now = '2026-12-22T12:00:00.000Z'
    activeDb.prepare('INSERT INTO channels(id,name,created_at,updated_at) VALUES (?,?,?,?)').run('artist-a', 'Artist A', now, now)
    activeDb.prepare('INSERT INTO artist_profiles(id,owner_user_id,channel_id,stage_name,created_at,updated_at) VALUES (?,?,?,?,?,?)').run('artist-a-profile', 'owner-a', 'artist-a', 'Artist A', now, now)

    for (let index = 1; index <= 7; index++) {
      await sendNeuralChat('owner-a', {
        expectedAccountId: 'owner-a', mode: 'local', scope: 'artist', targetId: 'artist-a',
        text: `MARCADOR_ARTISTA_${index}`,
      })
    }
    // Mais de dez mensagens de outro escopo são posteriores às do artista,
    // mas não podem ocupar sua janela de contexto.
    for (let index = 1; index <= 6; index++) {
      await sendNeuralChat('owner-a', {
        expectedAccountId: 'owner-a', mode: 'local', scope: 'user', targetId: null,
        text: `MARCADOR_PESSOAL_${index}`,
      })
    }

    const runAuthorizedPrompt = vi.fn().mockResolvedValue({ text: '{"reply":"OK","suggestions":[]}' })
    const deps: NeuralChatRuntimeDeps = {
      claudeService: {
        getStatus: () => ({ connected: true, activeModality: 'claude_cli', message: 'Conectado' } as never),
        runAuthorizedPrompt,
      },
    }
    await sendNeuralChat('owner-a', {
      expectedAccountId: 'owner-a', mode: 'ai', provider: 'claude',
      scope: 'artist', targetId: 'artist-a', text: 'Continue as ideias prévias.',
    }, deps)

    const sentPrompt = String(runAuthorizedPrompt.mock.calls[0]?.[0]?.prompt ?? '')
    expect(sentPrompt).not.toContain('MARCADOR_ARTISTA_1')
    expect(sentPrompt).not.toContain('MARCADOR_ARTISTA_2')
    for (let index = 3; index <= 7; index++) expect(sentPrompt).toContain(`MARCADOR_ARTISTA_${index}`)
    expect(sentPrompt).not.toContain('MARCADOR_PESSOAL_')
  })

  it('recusa modo Com IA quando provedor escolhido está desconectado e faz fallback seguro em texto puro', async () => {
    const deps: NeuralChatRuntimeDeps = {
      codexService: { runChatPrompt: vi.fn() },
      runtimeManager: { getStatus: () => ({ connected: false, authenticated: false, message: 'Offline' } as never) },
    }
    await expect(
      sendNeuralChat(
        'owner-a',
        { expectedAccountId: 'owner-a', mode: 'ai', provider: 'codex', scope: 'user', targetId: null, text: 'Olá' },
        deps,
      ),
    ).rejects.toThrow('não está conectado')

    const parsed = parseNeuralAiReply('Resposta direta em texto sem bloco JSON.', {
      scope: 'user',
      id: null,
      label: 'Minha memória',
      channelId: null,
    })
    expect(parsed.reply).toBe('Resposta direta em texto sem bloco JSON.')
    expect(parsed.proposals).toEqual([])
    expect(inferMemoryCategory('Cortes secos e transição rápida')).toBe('Edição')
    expect(inferMemoryTitle('Lembrar de: usar iluminação quente no palco.')).toBe('usar iluminação quente no palco')
  })

  it('estuda até 10 imagens de exemplo com Visão IA, extrai até 8 cartões e recusa anexos no modo Sem IA', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-neural-vision-'))
    const img1 = path.join(tmpDir, 'plateia-olhos.jpg')
    const img2 = path.join(tmpDir, 'guitarrista-braco.png')
    fs.writeFileSync(img1, Buffer.from([0xff, 0xd8, 0xff, 0xd9]))
    fs.writeFileSync(img2, Buffer.from([0x89, 0x50, 0x4e, 0x47]))

    try {
      await expect(
        sendNeuralChat('owner-a', {
          expectedAccountId: 'owner-a',
          mode: 'local',
          scope: 'user',
          targetId: null,
          text: 'Estuda essas fotos',
          imagePaths: [img1],
        }),
      ).rejects.toThrow('Visão IA')

      const runChatPrompt = vi.fn().mockResolvedValue(
        JSON.stringify({
          reply: 'Estudei as 2 imagens e extraí 4 técnicas adaptáveis.',
          suggestions: [
            { title: 'Macro nos olhos · Flow', category: 'Plateia', text: 'Macro nos olhos refletindo a luz do palco. Motor: Atlas Flow (Veo 3).' },
            { title: 'Close no braço da guitarra · ComfyUI', category: 'Banda', text: 'Over-the-shoulder no braço da guitarra no ritmo. Motor: ComfyUI (Áudio 2).' },
            { title: 'Show de luzes amplo · ComfyUI', category: 'Iluminação', text: 'Feixes volumétricos pulsando na bateria com banda e cantor no palco.' },
            { title: 'Fã filmando no celular · Flow', category: 'Plateia', text: 'Candid de fã gravando o show com brilho da tela no rosto. Motor: Atlas Flow.' },
          ],
        }),
      )
      const deps: NeuralChatRuntimeDeps = {
        codexService: { runChatPrompt },
        runtimeManager: { getStatus: () => ({ connected: true, authenticated: true, message: 'Conectado' } as never) },
        resolveOwner: async () => 'owner-a',
      }

      const res = await sendNeuralChat(
        'owner-a',
        {
          expectedAccountId: 'owner-a',
          mode: 'ai',
          provider: 'codex',
          scope: 'user',
          targetId: null,
          text: '',
          imagePaths: [img1, img2],
        },
        deps,
      )

      expect(runChatPrompt).toHaveBeenCalledTimes(1)
      const [sentPrompt, , extraDirs, opts] = runChatPrompt.mock.calls[0]!
      expect(String(sentPrompt)).toContain('MODO ESTUDO VISUAL DE REFERÊNCIAS')
      expect(String(sentPrompt)).toContain('Atlas Flow (Veo 3)')
      expect(String(sentPrompt)).toContain('ComfyUI (Áudio 2 sem vocal)')
      expect(String(sentPrompt)).toContain('ZERO PLATEIA DE COSTAS PRO PALCO')
      expect(Array.isArray(extraDirs)).toBe(true)
      expect((opts as { imagePaths?: string[] }).imagePaths).toHaveLength(2)

      const userMessage = res.chat.messages.at(-2)!
      expect(userMessage.attachedImageCount).toBe(2)
      expect(userMessage.attachedImageNames).toEqual(['plateia-olhos.jpg', 'guitarrista-braco.png'])

      const assistantMessage = res.chat.messages.at(-1)!
      expect(assistantMessage.proposals).toHaveLength(4)
      expect(assistantMessage.proposals?.[0]?.category).toBe('Plateia')
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })
})

describe('NeuralChatService — propostas tipadas com autorização por envio', () => {
  beforeEach(async () => {
    activeDb = await createIsolatedTestDb()
    setNeuralEnabled('owner-a', { expectedAccountId: 'owner-a', enabled: true })
    setNeuralFeature('owner-a', { expectedAccountId: 'owner-a', enabled: true, feature: 'context' })
    const now = '2026-12-22T12:00:00.000Z'
    activeDb.prepare('INSERT INTO channels(id,name,created_at,updated_at) VALUES (?,?,?,?)').run('channel-a','channel-a',now,now)
    activeDb.prepare('INSERT INTO artist_profiles(id,owner_user_id,channel_id,stage_name,created_at,updated_at) VALUES (?,?,?,?,?,?)').run('profile-a','owner-a','channel-a','artist-a',now,now)
    activeDb.prepare('INSERT INTO projects(id,name,channel_id,created_at,updated_at) VALUES (?,?,?,?,?)').run('private-project','private-project','channel-a',now,now)
    activeDb.prepare('INSERT INTO editor_projects(id,name,music_project_id,channel_id,created_at,updated_at) VALUES (?,?,?,?,?,?)').run('private-editor','private-editor','private-project','channel-a',now,now)
    activeDb.prepare('INSERT INTO ai_studio_runs(id,owner_user_id,project_id,channel_id,editor_project_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?)').run('run-a','owner-a','private-project','channel-a','private-editor',now,now)
  })
  const input = { expectedAccountId: 'owner-a', mode: 'ai', provider: 'codex', scope: 'project', targetId: 'private-project', text: 'PEDIDO_TEMPORARIO', suggestEditorActions: true } as const
  const timeline = { tracks: [{ id: 'private-track', kind: 'video' }], clips: [
    { id: 'private-clip', trackId: 'private-track', role: 'media', start: 1, inPoint: 0, outPoint: 3, scale: 1, opacity: 1, fit: 'cover', fadeIn: 0, fadeOut: 0 },
  ] }
  function fixture() {
    const state = { editorProjectId: 'private-editor', musicProjectId: 'private-project', version: 7, musicTrackId: null, timeline }
    const repo = vi.spyOn(aiStudioRepository, 'getEditorTimelineWithVersion').mockImplementation(() => ({ ...state }) as never) // cada leitura é uma linha nova, como no banco
    const prompt = vi.fn().mockResolvedValue(JSON.stringify({ reply: 'RESPOSTA_TEMPORARIA', editorActions: [{ op: 'set_clip_lock', clipRef: 'C01', locked: true }] }))
    const deps: NeuralChatRuntimeDeps = {
      codexService: { runChatPrompt: prompt },
      runtimeManager: { getStatus: () => ({ connected: true, authenticated: true, message: 'Conectado' } as never) },
      resolveOwner: async () => 'owner-a',
      resolveActionConsent: async () => 'GRANT_SECRETO',
    }
    return { state, repo, prompt, deps }
  }
  it('resolve referências locais e nunca persiste propostas, dados ou texto do modelo neste turno', async () => {
    const { repo, prompt, deps } = fixture()
    try {
      const result = await sendNeuralChat('owner-a', input, deps)
      const message = result.chat.messages.at(-1)!
      expect(message.editorActionSuggestions?.[0]).toMatchObject({
        projectId: 'private-project', editorProjectId: 'private-editor', expectedVersion: 7,
        actions: [{ op: 'set_clip_lock', clipId: 'private-clip', locked: true }],
        preview: { clips: [{ label: 'Clipe 1', changes: [{ label: 'Trava', before: 'livre', after: 'travado' }] }] },
      })
      for (const secret of ['private-project','private-editor','private-track','private-clip','GRANT_SECRETO']) {
        expect(prompt.mock.calls[0]?.[0]).not.toContain(secret)
      }
      const persisted = JSON.stringify(getNeuralChat('owner-a','owner-a',deps).messages)
      for (const secret of ['PEDIDO_TEMPORARIO','RESPOSTA_TEMPORARIA','editorActionSuggestions','GRANT_SECRETO']) expect(persisted).not.toContain(secret)
      expect(result.memoryChanged).toBe(false)
      expect(() => saveNeuralChatMemory('owner-a', { expectedAccountId: 'owner-a', messageId: message.id, scope:'project', targetId:'private-project', title:'não salvar', category:'Edição', text:message.text },deps)).toThrow()
    } finally { repo.mockRestore() }
  })
  it('revalida versão e consentimento antes de entregar; não salva se dados mudarem', async () => {
    const { state, repo, prompt, deps } = fixture()
    try {
      prompt.mockImplementationOnce(async () => {
        state.version++
        return JSON.stringify({ reply: 'stale', editorActions: [{ op: 'set_clip_lock', clipRef: 'C01', locked: true }] })
      })
      await expect(sendNeuralChat('owner-a',input,deps)).rejects.toThrow(/timeline mudou/)
      expect(getNeuralChat('owner-a','owner-a',deps).messages).toHaveLength(0)
      let calls = 0
      deps.resolveActionConsent = async () => ++calls === 1 ? 'generation-1' : 'generation-2'
      await expect(sendNeuralChat('owner-a',input,deps)).rejects.toThrow(/autorização de ações foi alterada/)
      expect(getNeuralChat('owner-a','owner-a',deps).messages).toHaveLength(0)
    } finally { repo.mockRestore() }
  })
})
