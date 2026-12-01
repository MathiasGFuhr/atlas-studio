import { describe, expect, it } from 'vitest'
import {
  ARTISTIC_DIRECTION_PRESETS,
  DEFAULT_CREATION_PREFERENCES,
  buildCreateRunPayload,
} from './studioDomain'

describe('studioDomain — Nova produção (formatos, LTX-2.3/2.5 e distribuição percentual de cenas)', () => {
  it('expõe todos os formatos solicitados separados do estilo editorial e gera payload completo', () => {
    const labels = ARTISTIC_DIRECTION_PRESETS.map((p) => p.label)
    for (const expected of [
      'Show ao vivo',
      'DVD',
      'Sessão acústica',
      'Performance em estúdio',
      'Worship',
      'Clipe narrativo',
      'Clipe híbrido',
      'Cinematográfico',
      'Personalizado',
    ]) {
      expect(labels).toContain(expected)
    }

    const payload23 = buildCreateRunPayload({
      projectId: null,
      projectName: 'Nova Canção Teste',
      channelId: 'ch-1',
      audioFilePath: 'C:/audio/master.wav',
      officialLyrics: 'Verso 1',
      sunoStyle: 'Worship',
      projectFolderPath: null,
      presentationStyle: 'worship',
      editorialFormat: 'hybrid',
      stageOptions: DEFAULT_CREATION_PREFERENCES.stageOptions,
      customNotes: 'Luz quente',
      aspectRatio: '16:9',
      imageModel: 'Nano Banana 2.1',
      brollModel: 'Veo 3.1 - Lite [Lower Priority]',
      lipsyncWorkflowPreset: 'ltx-2.3',
      comfyScenePercent: 60,
      flowModality: 'free_only',
      flowDownloadQuality: 'original',
      useNetworkVolume: true,
      autoTemporaryPod: true,
      preferredGpuId: 'NVIDIA RTX PRO 4500 Blackwell',
      autonomyLevel: 'autonomous_bounded',
    })

    expect(payload23.lipsyncWorkflowPreset).toBe('ltx-2.3')
    expect(payload23.requestedComfyScenePercent).toBe(60)
    expect(payload23.requestedBrollScenePercent).toBe(40)
    expect(payload23.productionConfig).toMatchObject({
      presentationStyle: 'worship',
      editorialFormat: 'hybrid',
      flowModality: 'free_only',
      useNetworkVolume: true,
      preferredGpuId: 'NVIDIA RTX PRO 4500 Blackwell',
    })
  })
})
