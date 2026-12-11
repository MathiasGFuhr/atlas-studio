import { describe, expect, it } from 'vitest'
import { withRunpodDeadline } from './ComfyLipsyncExecutionService'

describe('withRunpodDeadline', () => {
  it('rejeita com RUNPOD_API_STALLED quando a RunPod não responde no prazo, sem prender o provisionamento', async () => {
    const never = new Promise<string[]>(() => undefined)
    await expect(withRunpodDeadline(never, 'revalidação de preço', 20)).rejects.toThrow(
      /RUNPOD_API_STALLED: revalidação de preço/,
    )
  })

  it('devolve a resposta e o erro originais quando a RunPod responde a tempo', async () => {
    await expect(withRunpodDeadline(Promise.resolve(['L40S']), 'catálogo', 1_000)).resolves.toEqual(['L40S'])
    await expect(withRunpodDeadline(Promise.reject(new Error('HTTP 500')), 'catálogo', 1_000)).rejects.toThrow('HTTP 500')
  })
})
