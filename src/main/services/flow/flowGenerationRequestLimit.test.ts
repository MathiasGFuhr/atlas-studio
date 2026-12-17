import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_VIDEO_GENERATION_SETTINGS } from '../../../shared/flowVideo'
import type { FlowImageSubmitRequest } from './video/FlowProvider'
import { FlowPilotHttpProvider } from './video/FlowPilotHttpProvider'

const submission: FlowImageSubmitRequest = {
  idempotencyKey: 'repeated-request-id',
  projectId: 'local-project',
  flowProjectId: 'remote-project',
  batchId: 'batch-1',
  sceneId: 'scene-1',
  sceneNumber: 1,
  prompt: 'Cena de teste',
  variants: 1,
  references: [],
  settings: DEFAULT_VIDEO_GENERATION_SETTINGS,
}

function makeTransport() {
  const generationRoutes: string[] = []
  const redirects: Array<RequestRedirect | undefined> = []
  const transport = {
    generationRoutes,
    redirects,
    failNextPost: false,
    createProvider() {
      return new FlowPilotHttpProvider(() => ({ httpUrl: 'http://127.0.0.1:47820', authToken: 'local-test' }), {
        fetchImpl: async (input, init) => {
          const route = new URL(String(input)).pathname
          if (route === '/config') return Response.json({ acceptUploadRights: false })
          if (route === '/media/download') {
            const { outDir } = JSON.parse(String(init?.body)) as { outDir: string }
            const file = path.join(outDir, 'image.png')
            fs.writeFileSync(file, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
            return Response.json({ type: 'image', path: file })
          }
          if (init?.method === 'POST' && (route === '/jobs' || route === '/media/edit')) {
            generationRoutes.push(route)
            redirects.push(init.redirect)
            if (transport.failNextPost) {
              transport.failNextPost = false
              throw new DOMException('Tempo excedido', 'AbortError')
            }
          }
          if (init?.method === 'GET' && route.startsWith('/jobs/')) {
            return Response.json({ id: decodeURIComponent(route.split('/').at(-1)!), status: 'queued' })
          }
          return Response.json({ id: `job-${generationRoutes.length}`, status: 'queued' })
        },
      })
    },
  }
  return transport
}

describe('Limite de solicitações HTTP Atlas → FlowPilot', () => {
  let profile: string
  let root: string

  beforeEach(() => {
    profile = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-flow-requests-test-'))
    root = path.join(profile, 'flow-generation-limits')
    vi.stubEnv('ATLAS_USER_DATA_DIR', profile)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    fs.rmSync(profile, { recursive: true, force: true })
  })

  function configureLimit(maxRequests: number) {
    fs.mkdirSync(root, { recursive: true })
    fs.writeFileSync(path.join(root, 'policy.json'), JSON.stringify([
      { projectId: submission.projectId, flowProjectId: submission.flowProjectId, maxRequests },
    ]))
  }

  it('reserva só uma vaga restante entre clientes concorrentes e bloqueia após reiniciar', async () => {
    configureLimit(25)
    const transport = makeTransport()
    const first = transport.createProvider()
    for (let index = 0; index < 23; index += 1) await first.submitImage(submission)
    await first.submitVideo({ ...submission, mode: 'direct_video', sourceImagePath: null })

    const second = transport.createProvider()
    const concurrent = await Promise.allSettled([
      first.submitImage(submission),
      second.submitImageEdit({ ...submission, flowProjectId: submission.flowProjectId!, sourceMediaId: 'image' }),
    ])
    expect(concurrent.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    expect(concurrent).toContainEqual(expect.objectContaining({ status: 'rejected', reason: expect.objectContaining({
      code: 'FLOW_GENERATION_LIMIT_REACHED',
    }) }))

    const restarted = transport.createProvider()
    await expect(restarted.submitImage(submission)).rejects.toMatchObject({ code: 'FLOW_GENERATION_LIMIT_REACHED' })
    await expect(restarted.submitImage({ ...submission, projectId: 'alias-project' })).rejects.toMatchObject({ code: 'FLOW_GENERATION_LIMIT_PROJECT_MISMATCH' })
    await expect(restarted.getJob('existing-job')).resolves.toMatchObject({ status: 'queued' })
    await expect(restarted.downloadExistingMedia('existing-image', submission.flowProjectId!, path.join(profile, 'download.png'), 'original'))
      .resolves.toMatchObject({ mimeType: 'image/png' })
    expect(transport.generationRoutes).toHaveLength(25)
    expect(transport.redirects).toEqual(Array(25).fill('error'))

    await restarted.submitImage({ ...submission, projectId: 'other-project', flowProjectId: 'other-remote', batchId: submission.projectId })
    expect(transport.generationRoutes).toHaveLength(26)
    expect(transport.redirects.at(-1)).toBe('error')
  })

  it('conserva a vaga de um envio sem resposta e conta a nova tentativa', async () => {
    configureLimit(2)
    const transport = makeTransport()
    transport.failNextPost = true
    await expect(transport.createProvider().submitImage(submission)).rejects.toMatchObject({ name: 'AbortError' })

    const restarted = transport.createProvider()
    await restarted.submitImageEdit({ ...submission, flowProjectId: submission.flowProjectId!, sourceMediaId: 'image' })
    await expect(restarted.submitImage(submission)).rejects.toMatchObject({ code: 'FLOW_GENERATION_LIMIT_REACHED' })
    expect(transport.generationRoutes).toEqual(['/jobs', '/media/edit'])
  })

  it('bloqueia antes do envio quando política, vínculo ou persistência falham', async () => {
    const transport = makeTransport()
    const provider = transport.createProvider()
    configureLimit(26)
    await expect(provider.submitImage(submission)).rejects.toMatchObject({ code: 'FLOW_GENERATION_LIMIT_INVALID_POLICY' })
    configureLimit(25)
    await expect(provider.submitImage({ ...submission, flowProjectId: 'unexpected-remote' })).rejects.toMatchObject({
      code: 'FLOW_GENERATION_LIMIT_PROJECT_MISMATCH',
    })
    await expect(provider.submitImage({ ...submission, flowProjectId: null, flowNewProjectTitle: 'Novo projeto' })).rejects.toMatchObject({
      code: 'FLOW_GENERATION_LIMIT_PROJECT_MISMATCH',
    })
    const write = vi.spyOn(fs, 'fsyncSync').mockImplementationOnce(() => { throw new Error('Disco de teste indisponível') })
    try {
      await expect(provider.submitImage(submission)).rejects.toMatchObject({ code: 'FLOW_GENERATION_LIMIT_STORAGE_ERROR' })
    } finally {
      write.mockRestore()
    }
    expect(transport.generationRoutes).toEqual([])
  })

  it('deixa projetos sem política no fluxo existente sem criar arquivos', async () => {
    const transport = makeTransport()
    const provider = transport.createProvider()
    transport.failNextPost = true
    await expect(provider.submitImage(submission)).rejects.toMatchObject({ name: 'AbortError' })
    await provider.submitImage(submission)
    expect(transport.generationRoutes).toEqual(['/jobs', '/jobs'])
    expect(transport.redirects).toEqual(['error', 'error'])
    expect(fs.existsSync(root)).toBe(false)
  })
})
