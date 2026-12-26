import { existsSync, mkdirSync, rmSync } from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  buildMusicCutResult,
  type MusicAiCutRequest,
  type MusicAiCutResult,
} from '../../../shared/audio/aiCutPlan'
import type { AntigravityService } from '../antigravity/AntigravityService'
import { musicRepository } from '../../repositories/musicRepository'
import { getUserDataPath } from '../../paths'
import { logger } from '../logging/logger'
import { runFfmpeg } from './ffmpeg'

/** Cópia leve (MP3 mono) da faixa para a IA ouvir. Retorna null se não for possível. */
export async function createAudioProxy(
  request: Pick<MusicAiCutRequest, 'trackId' | 'duration'>,
): Promise<{ dir: string; file: string } | null> {
  if (!request.trackId) return null
  try {
    const track = musicRepository.get(request.trackId)
    if (!track) return null
    const source = [track.originalPath, track.previewPath].find((item) => item && existsSync(item))
    if (!source) return null
    const dir = path.join(getUserDataPath(), 'antigravity', 'music-cuts', `track-${randomUUID().slice(0, 8)}`)
    mkdirSync(dir, { recursive: true })
    const file = path.join(dir, 'musica.mp3')
    await runFfmpeg(
      [
        '-y',
        '-i',
        source,
        '-vn',
        '-ac',
        '1',
        '-ar',
        '22050',
        '-b:a',
        '64k',
        '-t',
        String(Math.ceil(request.duration) + 1),
        file,
      ],
      180_000,
    )
    return existsSync(file) ? { dir, file } : null
  } catch (error) {
    logger.warn('music.ai_cut.proxy_failed', { message: error instanceof Error ? error.message : String(error) })
    return null
  }
}

/**
 * Corte automático de música com a IA do Antigravity.
 * A IA recebe o ÁUDIO da faixa para ouvir, mais a letra com tempos e a análise do Atlas.
 * Se o Antigravity não estiver disponível (ou devolver algo inválido), o Atlas cria os cortes
 * pela análise local — com a mesma garantia de nunca cortar uma frase ao meio.
 */
export async function planMusicCutsWithAntigravity(
  request: MusicAiCutRequest,
  antigravity: AntigravityService,
): Promise<MusicAiCutResult> {
  let status = antigravity.getStatus()
  // Se o status ainda não estiver autenticado (ex.: boot ou login no cofre do Windows), confirma antes de desistir.
  if (!status.authenticated) status = await antigravity.healthCheck()
  if (!status.runtimePath || !status.authenticated) {
    return buildMusicCutResult(
      request,
      null,
      'Antigravity não está conectado. Cortes criados pela análise local (frases protegidas).',
      status.runtimePath
        ? 'Entre com o Google em Configurações para usar a IA do Antigravity.'
        : 'Antigravity CLI (agy) não encontrado.',
    )
  }

  const audio = await createAudioProxy(request)
  try {
    const ai = await antigravity.planMusicCuts(request, audio)
    const result = buildMusicCutResult(
      request,
      ai,
      'O Antigravity respondeu, mas sem cortes utilizáveis. Cortes criados pela análise local (frases protegidas).',
      `O Antigravity respondeu, mas sem cortes no formato esperado (${ai.debug}).`,
    )
    logger.info('music.ai_cut.done', {
      usedAi: result.usedAi,
      heardAudio: Boolean(audio),
      proposed: ai.items.length,
      final: result.cuts.length,
    })
    return result
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    logger.warn('music.ai_cut.failed', { message })
    return buildMusicCutResult(
      request,
      null,
      'Não foi possível usar o Antigravity agora. Cortes criados pela análise local (frases protegidas).',
      message,
    )
  } finally {
    if (audio) {
      try {
        rmSync(audio.dir, { recursive: true, force: true })
      } catch {
        /* ignore */
      }
    }
  }
}
