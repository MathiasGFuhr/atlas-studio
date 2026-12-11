import { describe, expect, it } from 'vitest'
import { getBuiltInComfyWorkflow } from '../../../../shared/comfy'
import { ComfyUnreachableError } from '../ComfyClient'
import { inspectComfyPodReadOnly } from './comfyPodInventory'

describe('inspectComfyPodReadOnly', () => {
  it('lista pendências quando a URL está vazia', async () => {
    const result = await inspectComfyPodReadOnly('', null)
    expect(result.dryRun).toBe(true)
    expect(result.accessible).toBe(false)
    expect(result.pendingChecks.length).toBeGreaterThan(0)
  })

  it('inventaria system_stats e modelos sem mutação', async () => {
    const calls: string[] = []
    const result = await inspectComfyPodReadOnly(
      'https://comfy.example',
      {
        a: { class_type: 'TextGenerateLTX2Prompt', inputs: {} },
        b: {
          class_type: 'CheckpointLoaderSimple',
          inputs: { ckpt_name: 'ltx-2.3-22b-dev-fp8.safetensors' },
        },
      },
      {
        createClient: () => ({
          async systemStatsRaw() {
            calls.push('system_stats')
            return {
              system: {
                comfyui_version: '0.3.50',
                pytorch_version: '2.7.0',
                python_version: '3.12.0',
                os: 'linux',
              },
              devices: [{ name: 'cuda:0 NVIDIA GeForce RTX 4090', vram_total: 24 * 1024 ** 3 }],
            }
          },
          async listObjectInfoClassTypes() {
            calls.push('object_info')
            return ['TextGenerateLTX2Prompt', 'CheckpointLoaderSimple', 'LoadImage', 'LoadAudio', 'SaveVideo']
          },
          async listModelFolders() {
            calls.push('models')
            return ['checkpoints', 'loras', 'text_encoders', 'latent_upscale_models']
          },
          async listModels(folder: string) {
            calls.push(`models/${folder}`)
            if (folder === 'checkpoints') return ['ltx-2.3-22b-dev-fp8.safetensors']
            return []
          },
        }),
      },
    )

    expect(result.accessible).toBe(true)
    expect(result.mutationCalls).toBe(0)
    expect(result.system.comfyuiVersion).toBe('0.3.50')
    expect(result.system.pytorchVersion).toBe('2.7.0')
    expect(result.classTypes.hasLtxMarker).toBe(true)
    expect(result.models.find((row) => row.expectedFileName.includes('ltx-2.3-22b'))?.present).toBe(true)
    expect(calls.every((route) => !/prompt|upload|interrupt/i.test(route))).toBe(true)
  })

  it('inventaria modelos nativos do workflow LTX-2.3 HQ-A nas pastas corretas', async () => {
    const hqa = getBuiltInComfyWorkflow('ltx-2.3-hq-a')
    const result = await inspectComfyPodReadOnly('https://comfy.example', hqa.workflow, {
      createClient: () => ({
        async systemStatsRaw() {
          return {
            system: {
              comfyui_version: '0.44.0',
              pytorch_version: '2.7.0',
              python_version: '3.12.0',
              os: 'linux',
            },
            devices: [{ name: 'cuda:0 NVIDIA RTX PRO 4500', vram_total: 32 * 1024 ** 3 }],
          }
        },
        async listObjectInfoClassTypes() {
          return Object.values(hqa.workflow).map((n) => n.class_type)
        },
        async listModelFolders() {
          return ['checkpoints', 'loras', 'text_encoders', 'latent_upscale_models']
        },
        async listModels(folder: string) {
          if (folder === 'checkpoints') {
            return ['ltx-2.3-22b-dev-fp8.safetensors']
          }
          if (folder === 'loras') {
            return [
              'ltx_2.3_22b_distilled_1.1_lora_dynamic_fro09_avg_rank_111_bf16.safetensors',
              'gemma-3-12b-it-abliterated_lora_rank64_bf16.safetensors',
            ]
          }
          if (folder === 'text_encoders') {
            return ['gemma_3_12B_it_fp4_mixed.safetensors']
          }
          if (folder === 'latent_upscale_models') {
            return ['ltx-2.3-spatial-upscaler-x2-1.1.safetensors']
          }
          return []
        },
      }),
    })

    expect(result.accessible).toBe(true)
    expect(result.classTypes.requiredMissing).toEqual([])
    expect(result.models).toHaveLength(5)
    expect(result.models.every((row) => row.present === true)).toBe(true)
  })
})

describe('lista de nós que não chega (túnel com 502)', () => {
  it('trata como ComfyUI inacessível agora, e não como "nós nativos ausentes"', async () => {
    const result = await inspectComfyPodReadOnly('https://silly-bikes-bake.loca.lt', null, {
      createClient: () =>
        ({
          async systemStatsRaw() {
            return { system: { comfyui_version: '0.48.0' }, devices: [] }
          },
          async listObjectInfoClassTypes() {
            throw new ComfyUnreachableError('O ComfyUI respondeu 502 em /object_info.')
          },
        }) as never,
    })
    expect(result.accessible).toBe(false)
    expect(result.pendingChecks.join(' ')).toMatch(/502 em \/object_info/)
  })
})
