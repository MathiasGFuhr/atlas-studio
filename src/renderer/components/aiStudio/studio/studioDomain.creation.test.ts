import { describe, expect, it } from 'vitest'
import {
  ARTISTIC_DIRECTION_PRESETS,
  DEFAULT_CREATION_PREFERENCES,
  loadCreationDefaults,
  buildCreateRunPayload,
  fileDirname,
  resolveNewProductionDestinationState,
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
      finalizationMode: 'auto_export',
    })

    expect(payload23.lipsyncWorkflowPreset).toBe('ltx-2.3')
    expect(payload23.requestedComfyScenePercent).toBe(60)
    expect(payload23.requestedBrollScenePercent).toBe(40)
    expect(payload23.projectFolderPath).toBe('C:/audio')
    expect(payload23.projectFolderCustomized).toBe(false)
    expect(payload23.productionConfig).toMatchObject({
      presentationStyle: 'worship',
      editorialFormat: 'hybrid',
      flowModality: 'free_only',
      useNetworkVolume: true,
      preferredGpuId: 'NVIDIA RTX PRO 4500 Blackwell',
      destinationFolderSource: 'audio_folder',
      finalizationMode: 'auto_export',
    })
  })

  it('extrai corretamente a pasta de origem do áudio (Windows, POSIX, raiz de unidade e UNC)', () => {
    expect(fileDirname('C:\\Musicas\\Abba Pai\\Abba_Pai_Master.wav')).toBe('C:\\Musicas\\Abba Pai')
    expect(fileDirname('D:/Albuns/Novo/faixa01.mp3')).toBe('D:/Albuns/Novo')
    expect(fileDirname('C:\\master.wav')).toBe('C:\\')
    expect(fileDirname('\\\\NAS\\Studio\\Musicas\\track.wav')).toBe('\\\\NAS\\Studio\\Musicas')
    expect(fileDirname('/Users/produtor/musicas/demo.wav')).toBe('/Users/produtor/musicas')
    expect(fileDirname('/demo.wav')).toBe('/')
    expect(fileDirname('demo.wav')).toBe('')
  })

  it('começa com Nano Banana 2.1 nas referências e nas cenas quando nada foi salvo', () => {
    const prefs = loadCreationDefaults()
    expect(prefs.imageModel).toBe('Nano Banana 2.1')
    expect(prefs.referenceImageModel).toBe('Nano Banana 2.1')
    expect(prefs.sceneImageModel).toBe('Nano Banana 2.1')
  })

  it('sincroniza pasta de destino com o áudio, respeita personalização, restaura pasta do áudio e preserva projetos existentes', () => {
    // 1. Selecionar primeiro áudio -> usa pasta do áudio automaticamente
    const step1 = resolveNewProductionDestinationState({
      audioFilePath: 'C:\\Musicas\\Faixa_01\\master.wav',
      projectFolderPath: '',
      isFolderCustomized: false,
    })
    expect(step1.effectiveFolderPath).toBe('C:\\Musicas\\Faixa_01')
    expect(step1.source).toBe('audio_folder')
    expect(step1.isCustomized).toBe(false)
    expect(step1.canRestoreAudioFolder).toBe(false)

    // 2. Trocar para outro áudio SEM personalizar -> atualiza destino automaticamente
    const step2 = resolveNewProductionDestinationState({
      audioFilePath: 'C:\\Musicas\\Faixa_02\\nova.mp3',
      projectFolderPath: 'C:\\Musicas\\Faixa_01',
      isFolderCustomized: false,
    })
    expect(step2.effectiveFolderPath).toBe('C:\\Musicas\\Faixa_02')
    expect(step2.source).toBe('audio_folder')
    expect(step2.canRestoreAudioFolder).toBe(false)

    // 3. Personalizar pasta manualmente -> trava contra sobrescrita ao trocar áudio e habilita "Restaurar pasta do áudio"
    const step3 = resolveNewProductionDestinationState({
      audioFilePath: 'C:\\Musicas\\Faixa_02\\nova.mp3',
      projectFolderPath: 'D:\\Clipes\\Custom_02',
      isFolderCustomized: true,
    })
    expect(step3.effectiveFolderPath).toBe('D:\\Clipes\\Custom_02')
    expect(step3.source).toBe('custom')
    expect(step3.isCustomized).toBe(true)
    expect(step3.canRestoreAudioFolder).toBe(true)

    // 4. Trocar áudio DEPOIS de personalizar -> mantém a pasta personalizada
    const step4 = resolveNewProductionDestinationState({
      audioFilePath: 'C:\\Musicas\\Faixa_03\\outra.wav',
      projectFolderPath: 'D:\\Clipes\\Custom_02',
      isFolderCustomized: true,
    })
    expect(step4.effectiveFolderPath).toBe('D:\\Clipes\\Custom_02')
    expect(step4.audioFolderPath).toBe('C:\\Musicas\\Faixa_03')
    expect(step4.canRestoreAudioFolder).toBe(true)

    // 5. Restaurar pasta do áudio -> volta para a pasta do áudio atual e reativa atualização automática
    const step5 = resolveNewProductionDestinationState({
      audioFilePath: 'C:\\Musicas\\Faixa_03\\outra.wav',
      projectFolderPath: step4.audioFolderPath,
      isFolderCustomized: false,
    })
    expect(step5.effectiveFolderPath).toBe('C:\\Musicas\\Faixa_03')
    expect(step5.source).toBe('audio_folder')
    expect(step5.isCustomized).toBe(false)
    expect(step5.canRestoreAudioFolder).toBe(false)

    // 6. Projeto existente com pasta já definida -> preserva caminho da produção existente
    const existing = resolveNewProductionDestinationState({
      audioFilePath: 'C:\\Musicas\\Faixa_03\\outra.wav',
      projectFolderPath: '',
      isFolderCustomized: false,
      existingProjectFolderPath: 'C:\\Projetos\\Producao_Antiga',
    })
    expect(existing.effectiveFolderPath).toBe('C:\\Projetos\\Producao_Antiga')
    expect(existing.source).toBe('existing_project')

    // 7. Payload com pasta personalizada envia flag projectFolderCustomized = true
    const customPayload = buildCreateRunPayload({
      projectId: null,
      projectName: 'Produção Custom',
      channelId: null,
      audioFilePath: 'C:\\Musicas\\Faixa_03\\outra.wav',
      officialLyrics: '',
      sunoStyle: '',
      projectFolderPath: 'D:\\Clipes\\Custom_03',
      projectFolderCustomized: true,
      presentationStyle: 'auto',
      editorialFormat: 'hybrid',
      stageOptions: DEFAULT_CREATION_PREFERENCES.stageOptions,
      customNotes: '',
      aspectRatio: '16:9',
      imageModel: 'Nano Banana Pro',
      brollModel: '',
      autonomyLevel: 'concept_and_refs',
    })
    expect(customPayload.projectFolderPath).toBe('D:\\Clipes\\Custom_03')
    expect(customPayload.projectFolderCustomized).toBe(true)
    expect(customPayload.productionConfig?.destinationFolderSource).toBe('custom')
    expect(DEFAULT_CREATION_PREFERENCES.useNetworkVolume).toBe(false)
    expect(customPayload.productionConfig?.useNetworkVolume).toBe(false)
  })
})
