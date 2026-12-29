import { describe, expect, it } from 'vitest'
import {
  buildComfySceneWorkflow,
  COMFY_DOWNLOAD_SUBDIR,
  comfyBatchesJustFinished,
  comfyOutputTrimSeconds,
  comfyRunpodProxyUrl,
  detectComfyWorkflowMapping,
  estimateComfyTiming,
  formatComfyDuration,
  getBuiltInComfyWorkflow,
  jobsToSubmit,
  normalizeComfyBaseUrl,
  reservedOutputFileNames,
  sceneOutputFileName,
  uniqueOutputFileName,
  uniqueSceneOutputFileName,
  normalizeComfyConfig,
  parseComfyWorkflow,
  pickComfyVideoOutput,
  pickRunpodComfyPod,
  planComfyScenes,
  podIdFromComfyUrl,
  type ComfyApiWorkflow,
  type ComfyJobStatus,
} from './comfy'

/** Os nós que importam do `video_ltx2_3_ia2v.json` (LTX 2.3, imagem + áudio → vídeo). */
function ltxWorkflow(): ComfyApiWorkflow {
  return {
    '269': { inputs: { image: 'cactus_man.png' }, class_type: 'LoadImage', _meta: { title: 'Carregar Imagem' } },
    '276': { inputs: { audio: 'ltx_23_audio.mp3' }, class_type: 'LoadAudio', _meta: { title: 'Carregar Áudio' } },
    '341': {
      inputs: { filename_prefix: 'video/LTX_2.3_ia2v', format: 'auto', codec: 'auto', video: ['340:312', 0] },
      class_type: 'SaveVideo',
      _meta: { title: 'Salvar Vídeo' },
    },
    '340:285': { inputs: { noise_seed: 42 }, class_type: 'RandomNoise', _meta: { title: 'Ruído Aleatório' } },
    '340:286': { inputs: { noise_seed: 225158785956033 }, class_type: 'RandomNoise', _meta: { title: 'Ruído Aleatório' } },
    '340:314': {
      inputs: { text: 'pc game, console game, video game, cartoon, childish, ugly', clip: ['340:318', 0] },
      class_type: 'CLIPTextEncode',
      _meta: { title: 'Codificação de Texto CLIP (Prompt)' },
    },
    '340:319': { inputs: { value: 'The fuzzy cactus creature…' }, class_type: 'PrimitiveStringMultiline', _meta: { title: 'Prompt' } },
    '340:331': { inputs: { value: 9 }, class_type: 'PrimitiveFloat', _meta: { title: 'Duration' } },
    '340:323': { inputs: { value: 24 }, class_type: 'PrimitiveInt', _meta: { title: 'Frame Rate' } },
    '340:305': { inputs: { value: false }, class_type: 'PrimitiveBoolean', _meta: { title: 'Switch to Text to Video?' } },
    '340:346': {
      inputs: { prompt: ['340:319', 0], 'sampling_mode.seed': 0 },
      class_type: 'TextGenerateLTX2Prompt',
      _meta: { title: 'TextGenerateLTX2Prompt' },
    },
    '340:349': { inputs: { value: true }, class_type: 'PrimitiveBoolean', _meta: { title: 'Boolean (Enable Prompt Enhance)' } },
  }
}

describe('parseComfyWorkflow', () => {
  it('aceita o formato API', () => {
    expect(Object.keys(parseComfyWorkflow(JSON.stringify(ltxWorkflow())))).toContain('340:319')
  })

  it('recusa o workflow normal vazio e JSON inválido com mensagem clara', () => {
    expect(() => parseComfyWorkflow(JSON.stringify({ nodes: [], links: [] }))).toThrow('Export (API)')
    expect(() => parseComfyWorkflow('{')).toThrow('JSON válido')
    expect(() => parseComfyWorkflow(JSON.stringify({ a: 1 }))).toThrow('formato API')
  })

  it('converte workflow UI com subgrafo (LTX 2.5) para formato API automaticamente', () => {
    const uiWorkflow = {
      nodes: [
        {
          id: 75,
          type: 'SaveVideo',
          inputs: [{ name: 'video', link: 1 }],
          widgets_values_named: { filename_prefix: 'video/LTX-2.5_i2v', format: 'auto', codec: 'auto' },
        },
        {
          id: 395,
          type: 'LoadImage',
          title: 'Load First Frame',
          inputs: [],
          widgets_values_named: { image: '5.jpg', upload: 'image' },
        },
        {
          id: 405,
          type: 'LoadAudio',
          inputs: [],
          widgets_values_named: { audio: '04.mp3', upload: null },
        },
        {
          id: 398,
          type: 'sg-ltx-25',
          inputs: [
            { name: 'value', link: null },
            { name: 'value_2', link: null },
            { name: 'input', link: 2 },
            { name: 'audio', link: 3 },
          ],
          widgets_values_named: {
            value: 'prompt original',
            value_2: 16,
            noise_seed: 12345,
          },
        },
      ],
      links: [
        [1, 398, 0, 75, 0, 'VIDEO'],
        [2, 395, 0, 398, 2, 'IMAGE'],
        [3, 405, 0, 398, 3, 'AUDIO'],
      ],
      definitions: {
        subgraphs: [
          {
            id: 'sg-ltx-25',
            inputs: [
              { name: 'value' },
              { name: 'value_2' },
              { name: 'noise_seed' },
              { name: 'input' },
              { name: 'audio' },
            ],
            nodes: [
              {
                id: 376,
                type: 'PrimitiveStringMultiline',
                title: 'Prompt',
                inputs: [{ name: 'value', link: 10 }],
                widgets_values_named: { value: 'interno' },
              },
              {
                id: 362,
                type: 'PrimitiveInt',
                title: 'Duration',
                inputs: [{ name: 'value', link: 11 }],
                widgets_values_named: { value: 5, fixed: 'fixed' },
              },
              {
                id: 709,
                type: 'ComfyNumberConvert',
                inputs: [{ name: 'value', link: 12 }],
              },
              {
                id: 706,
                type: 'PrimitiveFloat',
                title: 'Duration',
                inputs: [{ name: 'value', link: 13 }],
                widgets_values_named: { value: 9 },
              },
              {
                id: 707,
                type: 'TrimAudioDuration',
                inputs: [
                  { name: 'audio', link: 14 },
                  { name: 'duration', link: 15 },
                ],
                widgets_values_named: { start_index: 0, duration: 60 },
              },
              {
                id: 339,
                type: 'RandomNoise',
                inputs: [{ name: 'noise_seed', link: 16 }],
                widgets_values_named: { noise_seed: 999, control_after_generate: 'randomize' },
              },
              {
                id: 351,
                type: 'ResizeImageMaskNode',
                inputs: [{ name: 'input', link: 17 }],
                widgets_values_named: { resize_type: 'scale longer dimension' },
              },
              {
                id: 370,
                type: 'CreateVideo',
                inputs: [
                  { name: 'images', link: 18 },
                  { name: 'audio', link: 19 },
                ],
                widgets_values_named: { fps: 24 },
              },
            ],
            links: [
              { id: 10, origin_id: -10, origin_slot: 0, target_id: 376, target_slot: 0 },
              { id: 11, origin_id: -10, origin_slot: 1, target_id: 362, target_slot: 0 },
              { id: 12, origin_id: -10, origin_slot: 1, target_id: 709, target_slot: 0 },
              { id: 13, origin_id: 709, origin_slot: 0, target_id: 706, target_slot: 0 },
              { id: 14, origin_id: -10, origin_slot: 4, target_id: 707, target_slot: 0 },
              { id: 15, origin_id: 706, origin_slot: 0, target_id: 707, target_slot: 1 },
              { id: 16, origin_id: -10, origin_slot: 2, target_id: 339, target_slot: 0 },
              { id: 17, origin_id: -10, origin_slot: 3, target_id: 351, target_slot: 0 },
              { id: 18, origin_id: 351, origin_slot: 0, target_id: 370, target_slot: 0 },
              { id: 19, origin_id: 707, origin_slot: 0, target_id: 370, target_slot: 1 },
              { id: 20, origin_id: 370, origin_slot: 0, target_id: -20, target_slot: 0 },
            ],
          },
        ],
      },
    }

    const parsed = parseComfyWorkflow(JSON.stringify(uiWorkflow))
    expect(parsed['75'].inputs.video).toEqual(['398:370', 0])
    expect(parsed['398:351'].inputs.input).toEqual(['395', 0])
    expect(parsed['398:707'].inputs.audio).toEqual(['405', 0])
    expect(parsed['398:376'].inputs.value).toBe('prompt original')
    expect(parsed['398:362'].inputs.value).toBe(16)
    expect(parsed['398:709'].inputs.value).toBe(16)

    const mapping = detectComfyWorkflowMapping(parsed)
    expect(mapping.durationNode).toBe('398:362')
    expect(mapping.extraDurationNodes).toEqual(['398:709'])
  })
})

describe('detectComfyWorkflowMapping', () => {
  it('encontra os nós do workflow LTX pelo tipo e pelo título', () => {
    expect(detectComfyWorkflowMapping(ltxWorkflow())).toEqual({
      imageNode: '269',
      audioNode: '276',
      promptNode: '340:319',
      promptField: 'value',
      durationNode: '340:331',
      saveNode: '341',
      seedNodes: [
        { node: '340:285', field: 'noise_seed' },
        { node: '340:286', field: 'noise_seed' },
      ],
      enhanceNode: '340:349',
    })
  })

  it('avisa quando falta um nó obrigatório', () => {
    const workflow = ltxWorkflow()
    delete workflow['276']
    expect(() => detectComfyWorkflowMapping(workflow)).toThrow('LoadAudio')
    const noDuration = ltxWorkflow()
    noDuration['340:331']._meta = { title: 'Tempo' }
    expect(() => detectComfyWorkflowMapping(noDuration)).toThrow('Duration')
  })
})

describe('buildComfySceneWorkflow', () => {
  it('preenche a cena, desliga o Prompt Enhance e não altera o modelo', () => {
    const template = ltxWorkflow()
    const mapping = detectComfyWorkflowMapping(template)
    const workflow = buildComfySceneWorkflow(template, mapping, {
      imageName: 'atlas_abc_cena-06.png',
      audioName: 'atlas_abc_cena-06.mp3',
      prompt: 'Cantor no palco, luz quente',
      duration: 22,
      seed: 1000,
      outputPrefix: 'atlas/abc/cena-06',
    })
    expect(workflow['269'].inputs.image).toBe('atlas_abc_cena-06.png')
    expect(workflow['276'].inputs.audio).toBe('atlas_abc_cena-06.mp3')
    expect(workflow['340:319'].inputs.value).toBe('Cantor no palco, luz quente')
    expect(workflow['340:331'].inputs.value).toBe(22)
    expect(workflow['341'].inputs.filename_prefix).toBe('atlas/abc/cena-06')
    expect(workflow['340:285'].inputs.noise_seed).toBe(1000)
    expect(workflow['340:286'].inputs.noise_seed).toBe(1001)
    expect(workflow['340:349'].inputs.value).toBe(false)
    expect(workflow['340:305'].inputs.value).toBe(false)
    expect(workflow['340:314'].inputs.text).toContain('pc game')
    expect(template['340:349'].inputs.value).toBe(true)
    expect(template['269'].inputs.image).toBe('cactus_man.png')
  })

  it('preenche todos os campos do workflow nativo LTX-2.3 High Quality HQ-A (1600×896 + VAEDecodeTiled)', () => {
    const hqa = getBuiltInComfyWorkflow('ltx-2.3-hq-a')
    expect(hqa.mapping).toEqual({
      imageNode: '269',
      audioNode: '276',
      promptNode: '340:319',
      promptField: 'value',
      durationNode: '340:331',
      saveNode: '341',
      seedNodes: [
        { node: '340:285', field: 'noise_seed' },
        { node: '340:286', field: 'noise_seed' },
      ],
      enhanceNode: '340:349',
    })

    const sceneWorkflow = buildComfySceneWorkflow(hqa.workflow, hqa.mapping, {
      imageName: 'atlas_12345678_cena-04.jpg',
      audioName: 'atlas_12345678_cena-04.mp3',
      prompt: 'Cantor cantando com emoção e giro orbital',
      duration: 18,
      seed: 5000,
      outputPrefix: 'atlas/12345678/cena-04',
    })

    expect(sceneWorkflow['269'].inputs.image).toBe('atlas_12345678_cena-04.jpg')
    expect(sceneWorkflow['276'].inputs.audio).toBe('atlas_12345678_cena-04.mp3')
    expect(sceneWorkflow['340:319'].inputs.value).toBe('Cantor cantando com emoção e giro orbital')
    expect(sceneWorkflow['340:331'].inputs.value).toBe(18)
    expect(sceneWorkflow['341'].inputs.filename_prefix).toBe('atlas/12345678/cena-04')
    expect(sceneWorkflow['340:285'].inputs.noise_seed).toBe(5000)
    expect(sceneWorkflow['340:286'].inputs.noise_seed).toBe(5001)
    expect(sceneWorkflow['340:349'].inputs.value).toBe(false)
    expect(sceneWorkflow['340:317'].inputs.ckpt_name).toBe('ltx-2.3-22b-dev-fp8.safetensors')
    expect(sceneWorkflow['340:330'].inputs.value).toBe(1600)
    expect(sceneWorkflow['340:324'].inputs.value).toBe(896)
    expect(sceneWorkflow['340:294'].inputs.longer_edge).toBe(1600)
    expect(sceneWorkflow['340:316'].class_type).toBe('VAEDecodeTiled')
    expect(sceneWorkflow['340:316'].inputs).toMatchObject({
      tile_size: 512,
      overlap: 64,
      temporal_size: 64,
      temporal_overlap: 16,
    })
  })
})

describe('jobsToSubmit', () => {
  const job = (sceneNumber: number, status: ComfyJobStatus) => ({ sceneNumber, status })

  it('enche a janela até o limite, na ordem das cenas', () => {
    const jobs = [job(3, 'pending'), job(1, 'pending'), job(2, 'pending'), job(4, 'pending')]
    expect(jobsToSubmit(jobs, 2).map((entry) => entry.sceneNumber)).toEqual([1, 2])
  })

  it('cena baixando ou pronta libera a vaga; enviada ou na fila ocupa', () => {
    const jobs = [
      job(1, 'downloading'),
      job(2, 'queued'),
      job(3, 'queued'),
      job(4, 'uploading'),
      job(5, 'queued'),
      job(6, 'pending'),
      job(7, 'pending'),
    ]
    expect(jobsToSubmit(jobs, 5).map((entry) => entry.sceneNumber)).toEqual([6])
    expect(jobsToSubmit(jobs, 4)).toEqual([])
  })

  it('desconta cenas de outros projetos que já estão no ComfyUI', () => {
    const jobs = [job(1, 'pending'), job(2, 'pending'), job(3, 'pending')]
    expect(jobsToSubmit(jobs, 5, 4).map((entry) => entry.sceneNumber)).toEqual([1])
    expect(jobsToSubmit(jobs, 5, 5)).toEqual([])
  })

  it('envia cenas reenviadas (createdAt posterior) só no final da fila, na ordem em que foram pedidas', () => {
    const initial = '2026-12-29T10:00:00.000Z'
    const jobs = [
      { sceneNumber: 1, status: 'pending' as ComfyJobStatus, createdAt: '2026-12-29T10:05:00.000Z' },
      { sceneNumber: 2, status: 'pending' as ComfyJobStatus, createdAt: '2026-12-29T10:04:00.000Z' },
      { sceneNumber: 5, status: 'pending' as ComfyJobStatus, createdAt: initial },
      { sceneNumber: 4, status: 'pending' as ComfyJobStatus, createdAt: initial },
    ]
    expect(jobsToSubmit(jobs, 10).map((entry) => entry.sceneNumber)).toEqual([4, 5, 2, 1])
  })
})

describe('pickComfyVideoOutput', () => {
  it('prefere o vídeo do nó SaveVideo', () => {
    const outputs = {
      '340:347': { text: ['prompt'] },
      '341': { images: [{ filename: 'cena-06_00001_.mp4', subfolder: 'atlas/abc', type: 'output' }], animated: [true] },
    }
    expect(pickComfyVideoOutput(outputs, '341')).toEqual({
      filename: 'cena-06_00001_.mp4',
      subfolder: 'atlas/abc',
      type: 'output',
    })
  })

  it('sem vídeo retorna null', () => {
    expect(pickComfyVideoOutput({ '9': { images: [{ filename: 'preview.png' }] } }, '341')).toBeNull()
    expect(pickComfyVideoOutput(undefined, '341')).toBeNull()
  })
})

describe('planComfyScenes', () => {
  const ref = (id: string, patch: Partial<{ imagePath: string; audioPath: string; audioDuration: number | null; prompt: string }> = {}) => ({
    id,
    imagePath: `C:/cenas/${id}.png`,
    audioPath: `C:/cenas/${id}.mp3`,
    audioDuration: 21.4,
    prompt: 'Cantando',
    ...patch,
  })

  it('numera pela posição e calcula a duração com a folga', () => {
    const { scenes, problems } = planComfyScenes([ref('a'), ref('b', { audioDuration: 8.2 })], 1)
    expect(problems).toEqual([])
    expect(scenes.map((scene) => [scene.sceneNumber, scene.refId, scene.duration])).toEqual([
      [1, 'a', 22],
      [2, 'b', 9],
    ])
  })

  it('deixa de fora cenas incompletas sem mudar a numeração das outras', () => {
    const { scenes, problems } = planComfyScenes(
      [ref('a'), ref('b', { audioPath: '', audioDuration: null }), ref('c', { prompt: '  ' })],
      1,
    )
    expect(scenes.map((scene) => scene.sceneNumber)).toEqual([1])
    expect(problems).toEqual(['Cena 02: falta áudio', 'Cena 03: falta prompt'])
  })

  it('envia só as cenas pedidas, com o número original da fila', () => {
    const { scenes, problems } = planComfyScenes([ref('a'), ref('b'), ref('c')], 1, { refIds: ['b'] })
    expect(problems).toEqual([])
    expect(scenes.map((scene) => [scene.sceneNumber, scene.refId])).toEqual([[2, 'b']])
  })

  it('só aponta problema da cena pedida', () => {
    const { scenes, problems } = planComfyScenes(
      [ref('a'), ref('b', { prompt: '  ' }), ref('c')],
      1,
      { refIds: ['b'] },
    )
    expect(scenes).toEqual([])
    expect(problems).toEqual(['Cena 02: falta prompt'])
  })
})

describe('comfyOutputTrimSeconds', () => {
  it('corta a folga do Comfy no tempo real do áudio', () => {
    expect(comfyOutputTrimSeconds(22, 21.4)).toBe(21.4)
    expect(comfyOutputTrimSeconds(29, 28.9)).toBe(28.9)
  })

  it('não mexe quando o vídeo já está no tamanho do áudio', () => {
    expect(comfyOutputTrimSeconds(21.4, 21.4)).toBeNull()
    expect(comfyOutputTrimSeconds(21.42, 21.4)).toBeNull()
    expect(comfyOutputTrimSeconds(20.8, 21.4)).toBeNull()
  })

  it('sem duração de áudio não corta', () => {
    expect(comfyOutputTrimSeconds(22, null)).toBeNull()
    expect(comfyOutputTrimSeconds(22, 0)).toBeNull()
  })

  it('sem duração do vídeo ainda tenta cortar no áudio', () => {
    expect(comfyOutputTrimSeconds(null, 17.2)).toBe(17.2)
  })
})

describe('pickRunpodComfyPod', () => {
  it('escolhe o pod ligado na porta 8188', () => {
    const picked = pickRunpodComfyPod(
      [
        { id: 'old', name: 'Parado', desiredStatus: 'EXITED' },
        {
          id: 'cdde0r2vynph2r',
          name: 'ComfyUI',
          desiredStatus: 'RUNNING',
          runtime: { ports: [{ privatePort: 8188, type: 'http' }, { privatePort: 22, type: 'tcp' }] },
        },
      ],
      'old',
    )
    expect(picked).toEqual({ id: 'cdde0r2vynph2r', name: 'ComfyUI', port: 8188 })
    expect(comfyRunpodProxyUrl(picked!.id, picked!.port)).toBe(
      'https://cdde0r2vynph2r-8188.proxy.runpod.net',
    )
  })

  it('assume 8188 quando o pod já está RUNNING mas as portas ainda não vieram', () => {
    expect(
      pickRunpodComfyPod([{ id: 'abc123xyz', name: 'GPU', desiredStatus: 'RUNNING', runtime: null }]),
    ).toEqual({ id: 'abc123xyz', name: 'GPU', port: 8188 })
  })

  it('aceita ports configuradas no formato REST v2', () => {
    expect(
      pickRunpodComfyPod([
        {
          id: 'v2pod',
          name: 'Comfy',
          status: 'RUNNING',
          ports: ['8188/http', '22/tcp'],
        },
      ]),
    ).toEqual({ id: 'v2pod', name: 'Comfy', port: 8188 })
  })

  it('lê o id da URL antiga do proxy', () => {
    expect(podIdFromComfyUrl('https://cdde0r2vynph2r-8188.proxy.runpod.net/')).toBe('cdde0r2vynph2r')
  })
})

describe('normalizeComfyConfig', () => {
  it('limita a fila e a folga e corrige a URL', () => {
    expect(normalizeComfyConfig({ baseUrl: 'abc-8188.proxy.runpod.net/', queueSize: 50, durationPadding: -2 })).toMatchObject({
      baseUrl: 'https://abc-8188.proxy.runpod.net',
      queueSize: 10,
      durationPadding: 0,
    })
    expect(normalizeComfyConfig(null)).toMatchObject({
      queueSize: 5,
      durationPadding: 1,
      trimToAudio: false,
      runpodAutoInfraEnabled: false,
      runpodDryRunStarts: true,
      runpodPreferredPodId: '',
    })
    expect(normalizeComfyConfig({ trimToAudio: true }).trimToAudio).toBe(true)
    expect(normalizeComfyConfig({ runpodAutoInfraEnabled: true }).runpodAutoInfraEnabled).toBe(true)
    expect(normalizeComfyConfig({ runpodDryRunStarts: false }).runpodDryRunStarts).toBe(false)
    expect(normalizeComfyConfig({ workflowPreset: 'ltx-2.3-hq-a' })).toMatchObject({
      workflowPreset: 'ltx-2.3-hq-a',
      workflowName: 'LTX-2.3 High Quality HQ-A (IA2V · 1600×896)',
      workflowMapping: expect.objectContaining({
        imageNode: '269',
        audioNode: '276',
        promptNode: '340:319',
        durationNode: '340:331',
        saveNode: '341',
      }),
    })
    // Migração não-destrutiva de configurações legadas com ltx-2.5 → ltx-2.3-hq-a
    expect(normalizeComfyConfig({ workflowPreset: 'ltx-2.5' as unknown as 'ltx-2.3-hq-a' })).toMatchObject({
      workflowPreset: 'ltx-2.3-hq-a',
      workflowName: 'LTX-2.3 High Quality HQ-A (IA2V · 1600×896)',
    })
    expect(normalizeComfyConfig({ workflowPreset: 'ltx-2.3' })).toMatchObject({
      workflowPreset: 'ltx-2.3',
      workflowName: 'LTX-2.3 Original (IA2V · 1280×704)',
      workflowMapping: expect.objectContaining({
        imageNode: '269',
        audioNode: '276',
        promptNode: '340:319',
        durationNode: '340:331',
        saveNode: '341',
      }),
    })
    expect(normalizeComfyBaseUrl('http://localhost:8188//')).toBe('http://localhost:8188')
  })
})

describe('sceneOutputFileName', () => {
  it('grava o vídeo com o mesmo número da imagem e do áudio', () => {
    expect(sceneOutputFileName(1, '.mp4')).toBe('1.mp4')
    expect(sceneOutputFileName(15, '.MP4')).toBe('15.mp4')
  })
})

describe('uniqueSceneOutputFileName', () => {
  it('usa o número da cena quando a pasta ainda não tem esse arquivo', () => {
    expect(uniqueSceneOutputFileName(1, '.mp4', [])).toBe('1.mp4')
    expect(uniqueSceneOutputFileName(15, '.MP4', ['1.mp4'])).toBe('15.mp4')
  })

  it('coloca 1, 2, 3 no final em vez de sobrescrever', () => {
    expect(uniqueSceneOutputFileName(1, '.mp4', ['1.mp4'])).toBe('1 1.mp4')
    expect(uniqueSceneOutputFileName(1, '.mp4', ['1.mp4', '1 1.mp4'])).toBe('1 2.mp4')
    expect(uniqueSceneOutputFileName(1, '.mp4', ['1.mp4', '1 1.mp4', '1 2.mp4'])).toBe('1 3.mp4')
  })

  it('não reaproveita o mesmo nome com outra capitalização', () => {
    expect(uniqueSceneOutputFileName(1, '.mp4', ['1.MP4'])).toBe('1 1.mp4')
  })

  it('reserva o destino de um download .part em andamento', () => {
    expect(uniqueOutputFileName('1', '.mp4', reservedOutputFileNames(['1.mp4.part']))).toBe('1 1.mp4')
  })
})

describe('COMFY_DOWNLOAD_SUBDIR', () => {
  it('é a pasta lipsync dentro do projeto vinculado', () => {
    expect(COMFY_DOWNLOAD_SUBDIR).toBe('lipsync')
  })
})

describe('estimateComfyTiming', () => {
  const job = (status: ComfyJobStatus, updatedAt: string) => ({ status, updatedAt })

  it('estima o restante pela média das cenas prontas', () => {
    const createdAt = '2026-10-28T12:00:00.000Z'
    const timing = estimateComfyTiming(
      { createdAt, updatedAt: createdAt, status: 'running' },
      [
        job('done', '2026-10-28T12:02:00.000Z'),
        job('done', '2026-10-28T12:04:00.000Z'),
        job('queued', createdAt),
        job('pending', createdAt),
      ],
      Date.parse('2026-10-28T12:04:00.000Z'),
    )
    expect(timing.elapsedMs).toBe(4 * 60_000)
    expect(timing.remainingMs).toBe(4 * 60_000)
    expect(formatComfyDuration(timing.elapsedMs)).toBe('4 min')
  })

  it('mostra só o decorrido antes da primeira cena pronta', () => {
    const createdAt = '2026-10-28T12:00:00.000Z'
    const timing = estimateComfyTiming(
      { createdAt, updatedAt: createdAt, status: 'running' },
      [job('queued', createdAt)],
      Date.parse('2026-10-28T12:03:00.000Z'),
    )
    expect(timing.remainingMs).toBeNull()
    expect(formatComfyDuration(timing.elapsedMs)).toBe('3 min')
  })
})

describe('comfyBatchesJustFinished', () => {
  const view = (id: string, status: 'running' | 'paused' | 'done' | 'canceled') => ({
    batch: { id, status },
  })

  it('avisa só o lote que estava gerando e agora está pronto', () => {
    const finished = comfyBatchesJustFinished(['a', 'b'], [view('a', 'done'), view('b', 'running')])
    expect(finished.map((entry) => entry.batch.id)).toEqual(['a'])
  })

  it('não avisa cancelamento nem lote que já estava pronto', () => {
    expect(comfyBatchesJustFinished(['a'], [view('a', 'canceled')])).toEqual([])
    expect(comfyBatchesJustFinished([], [view('b', 'done')])).toEqual([])
  })

  it('avisa o lote que saiu da lista depois de gerar (outro projeto segue)', () => {
    const finished = comfyBatchesJustFinished(['a', 'b'], [view('b', 'running')], [view('a', 'running')])
    expect(finished.map((entry) => entry.batch.id)).toEqual(['a'])
  })
})
