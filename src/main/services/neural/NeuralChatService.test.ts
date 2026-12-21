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
import { setNeuralEnabled } from './NeuralAccessPolicy'
import { listNeuralLibrary } from './NeuralMemoryLibrary'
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
        text: 'Quero manter cortes secos no refrão combinando com nossa luz.',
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
