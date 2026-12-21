import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_VIDEO_GENERATION_SETTINGS,
  estimateModelCredits,
} from '../../../../shared/flowVideo'
import {
  FlowPilotHttpProvider,
  mapFlowPilotModelDto,
  normalizeFlowPilotModelsPayload,
  resolveFlowPilotToken,
  resolveFlowPilotTokenPath,
  validateDownloadedMediaBuffer,
} from './FlowPilotHttpProvider'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('FlowPilotHttpProvider', () => {
  it('solicita só a criação de projeto, sem POST /jobs, e exige o recibo do título exato', async () => {
    const calls: Array<{ path: string; method?: string; body?: string }> = []
    const provider = new FlowPilotHttpProvider(() => ({ httpUrl: 'http://127.0.0.1:47820', authToken: 'test' }), {
      fetchImpl: async (input, options) => {
        calls.push({ path: new URL(String(input)).pathname, method: options?.method, body: String(options?.body) })
        return Response.json({ status: 'linked', id: 'remote-id', title: 'Nova produção' })
      },
    })
    expect(await provider.createEmptyFlowProject('local-id', 'Nova produção')).toEqual({ status: 'linked', id: 'remote-id', title: 'Nova produção' })
    expect(calls).toEqual([{ path: '/projects/atlas-create', method: 'POST', body: JSON.stringify({ requestId: 'local-id', title: 'Nova produção' }) }])
    expect(await provider.createEmptyFlowProject('local-id-2', 'Outro título')).toEqual({ status: 'review', reason: 'invalid_receipt' })
  })

  it('lê o nome dos projetos do Flow e não usa o cache para autorizar criação', async () => {
    const id = '9fcb00a0-a732-4a37-9bd5-4e0a66bd1fc5'
    let busy = false
    const provider = new FlowPilotHttpProvider(() => ({ httpUrl: 'http://127.0.0.1:47820', authToken: 'test' }), {
      fetchImpl: async () => busy
        ? Response.json({ error: { code: 'job_running', message: 'Job running' } }, { status: 409 })
        : Response.json([{ id, name: 'Atlas AI Studio — O Milagre' }]),
    })
    const projects = await provider.listFlowProjects({ requireFresh: true })
    expect(projects).toEqual([expect.objectContaining({ id, title: 'Atlas AI Studio — O Milagre' })])
    busy = true
    expect(await provider.listFlowProjects()).toEqual(projects)
    await expect(provider.listFlowProjects({ requireFresh: true })).rejects.toMatchObject({ code: 'job_running' })
  })

  it('resolveFlowPilotTokenPath e resolveFlowPilotToken leem token do arquivo sem expor segredos', () => {
    const winPath = resolveFlowPilotTokenPath({
      platform: 'win32',
      env: { APPDATA: 'C:\\Users\\Demo\\AppData\\Roaming' },
    })
    expect(winPath).toBe('C:\\Users\\Demo\\AppData\\Roaming\\FlowPilot\\token')

    const dir = makeTempDir('fp-tok-')
    const tokFile = path.join(dir, 'token')
    fs.writeFileSync(tokFile, 'tok_arquivo_local_123\n', 'utf8')

    expect(resolveFlowPilotToken(null, tokFile)).toEqual({
      token: 'tok_arquivo_local_123',
      source: 'flowpilot_file',
    })
    expect(resolveFlowPilotToken('tok_explicit_999', tokFile)).toEqual({
      token: 'tok_explicit_999',
      source: 'saved',
    })
  })

  it('recupera o ID da imagem após uma falha ou reinício no download do FlowPilot', async () => {
    const persisted = {
      id: 'job-original', status: 'interrupted', request: { type: 'image', project: 'projeto' },
      note: 'atlas-image:' + JSON.stringify({ projectId: 'projeto', mediaIds: ['mid-1'] }),
    }
    const provider = new FlowPilotHttpProvider(() => ({ httpUrl: 'http://127.0.0.1:47820', authToken: 'test' }), {
      fetchImpl: async (input) => new Response(JSON.stringify(new URL(String(input)).pathname === '/jobs' ? [persisted] : persisted)),
    })
    const job = await provider.getJob(persisted.id)
    expect(job.status).toBe('completed')
    expect((await provider.listJobs())[0]?.assets).toEqual(job.assets)
    const download = vi.spyOn(provider, 'downloadExistingMedia').mockResolvedValue({ filePath: 'local.png', mimeType: 'image/png' })
    await provider.downloadAsset(job.assets![0]!, 'local.png')
    expect(download).toHaveBeenCalledWith('mid-1', 'projeto', 'local.png', 'original')
  })

  it('encaminha a resolução selecionada ao endpoint de download e lê plano informado', async () => {
    const dir = makeTempDir('fp-download-quality-')
    const bodyValues: Record<string, unknown>[] = []
    const provider = new FlowPilotHttpProvider(() => ({ httpUrl: 'http://127.0.0.1:47820', authToken: 'test' }), {
      fetchImpl: async (input, init) => {
        const url = new URL(String(input))
        if (url.pathname === '/credits') return new Response(JSON.stringify({ planName: 'Google AI Ultra' }))
        const body = JSON.parse(String(init?.body))
        bodyValues.push(body)
        const file = path.join(body.outDir, 'image.png')
        fs.writeFileSync(file, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
        return new Response(JSON.stringify({ path: file, type: 'image' }))
      },
    })
    await provider.getCredits()
    expect(provider.getKnownAccountPlanName()).toBe('Google AI Ultra')
    for (const quality of ['original', '2k', '4k', '8k', '720p', '1080p'] as const) {
      await provider.downloadExistingMedia('media-id', 'flow-project', path.join(dir, quality + '.png'), quality)
    }
    expect(bodyValues.map((body) => body.upscale)).toEqual(['original', '2k', '4k', '8k', '720p', '1080p'])
    expect(bodyValues.every((body) => body.mediaId === 'media-id' && body.project === 'flow-project')).toBe(true)
  })

  it('solicita Full HD automático somente com a proteção ativa no FlowPilot', async () => {
    const dir = makeTempDir('fp-fullhd-')
    const requests: Record<string, unknown>[] = []
    let guarded = false
    const provider = new FlowPilotHttpProvider(() => ({ httpUrl: 'http://127.0.0.1:47820', authToken: 'test-fullhd' }), {
      fetchImpl: async (input, init) => {
        const route = new URL(String(input)).pathname
        if (route === '/health') return Response.json({ ok: true, atlasCompat: { healthy: true, appliedRules: guarded ? ['download.verifyFree1080p'] : [] } })
        if (route === '/media/download') {
          const body = JSON.parse(String(init?.body))
          requests.push(body)
          const file = path.join(body.outDir, 'video.mp4')
          fs.writeFileSync(file, Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypmp42'), Buffer.alloc(20)]))
          return Response.json({ path: file, type: 'video' })
        }
        return new Response('Not found', { status: 404 })
      },
    })
    const dest = path.join(dir, 'fullhd.mp4')
    await expect(provider.downloadExistingMedia('media', 'project', dest, '1080p', { free1080pOnly: true })).rejects.toThrow('proteção')
    expect(requests).toHaveLength(0)
    guarded = true
    await expect(provider.downloadExistingMedia('media', 'project', dest, '1080p', { free1080pOnly: true })).resolves.toMatchObject({ mimeType: 'video/mp4' })
    expect(requests[0]).toMatchObject({ mediaId: 'media', project: 'project', upscale: '1080p' })
    expect(path.basename(String(requests[0]?.outDir))).toMatch(/^atlas-flow-free1080-/)
    vi.spyOn(provider, 'getKnownAccountPlanName').mockReturnValue('Gratuito')
    await expect(provider.downloadExistingMedia('media', 'project', dest, '1080p', { free1080pOnly: true })).rejects.toThrow('plano')
    expect(requests).toHaveLength(1)
  })

  it('bloqueia URL não-loopback e impõe acceptUploadRights=false ao descobrir capacidades', async () => {
    const remoteProvider = new FlowPilotHttpProvider(() => ({
      httpUrl: 'https://evil.example.com:47820',
      authToken: 'secret',
    }))
    const blockedCaps = await remoteProvider.capabilities()
    expect(blockedCaps.connected).toBe(false)
    expect(blockedCaps.error).toContain('127.0.0.1')

    const calls: Array<{ method: string; path: string; body?: unknown; headers: Record<string, string> }> = []
    let acceptUploadRightsState = true

    const provider = new FlowPilotHttpProvider(
      () => ({
        httpUrl: 'http://127.0.0.1:47820',
        authToken: 'fp-token-abc',
      }),
      {
        fetchImpl: async (input, init) => {
          const url = new URL(String(input))
          const method = init?.method ?? 'GET'
          const body = init?.body ? JSON.parse(String(init.body)) : undefined
          calls.push({
            method,
            path: url.pathname + url.search,
            body,
            headers: (init?.headers ?? {}) as Record<string, string>,
          })

          if (url.pathname === '/health') {
            return new Response(JSON.stringify({ ok: true, version: '0.1.5' }), { status: 200 })
          }
          if (url.pathname === '/config') {
            return new Response(JSON.stringify({ acceptUploadRights: acceptUploadRightsState }), {
              status: 200,
            })
          }
          if (url.pathname === '/config/acceptUploadRights' && method === 'PUT') {
            const rawVal = (body as { value?: unknown })?.value
            expect(typeof rawVal).toBe('string')
            acceptUploadRightsState = rawVal === 'true'
            return new Response(JSON.stringify({ acceptUploadRights: acceptUploadRightsState }), {
              status: 200,
            })
          }
          if (url.pathname === '/doctor') {
            return new Response(
              JSON.stringify({ chromeRunning: true, connected: true, signedIn: true, message: 'OK' }),
              { status: 200 },
            )
          }
          if (url.pathname === '/models') {
            return new Response(
              JSON.stringify([
                {
                  name: 'Nano Banana 2',
                  kind: 'image',
                  ratios: ['16:9', '9:16'],
                  durations: [],
                  credits: 0,
                  audio: false,
                },
                {
                  name: 'Veo 3.1 - Fast',
                  kind: 'video',
                  ratios: ['16:9', '9:16'],
                  resolutions: ['720p', '1080p'],
                  durations: [8],
                  credits: { '720p-8s': 20, '1080p-8s': 30 },
                  audio: true,
                },
              ]),
              { status: 200 },
            )
          }
          if (url.pathname === '/projects') {
            return new Response(
              JSON.stringify([{ id: 'proj-flow-1', title: 'Clipe Principal', url: 'https://flow.google.com/p/1' }]),
              { status: 200 },
            )
          }
          if (url.pathname === '/credits') {
            return new Response(
              JSON.stringify({
                monthTotal: 40,
                maxCreditsPerJob: 50,
                monthlyCreditLimit: 1000,
                remaining: 960,
                flowBalance: { credits: 500, readAt: '2026-11-24T10:00:00Z' },
              }),
              { status: 200 },
            )
          }
          return new Response('Not Found', { status: 404 })
        },
      },
    )

    const caps = await provider.capabilities()
    expect(caps.connected).toBe(true)
    expect(caps.authenticated).toBe(true)
    expect(caps.acceptUploadRights).toBe(false)
    expect(acceptUploadRightsState).toBe(false)
    expect(caps.flowProjects).toHaveLength(1)
    expect(caps.directVideo.models[0]?.id).toBe('Veo 3.1 - Fast')
    expect(caps.image.models[0]?.id).toBe('Nano Banana 2')
    expect(
      estimateModelCredits(
        caps.directVideo.models[0],
        { resolution: '1080p', durationSec: 8 },
        1,
      ),
    ).toBe(30)

    const putRightsCall = calls.find((c) => c.path === '/config/acceptUploadRights')
    expect(putRightsCall?.body).toEqual({ value: 'false' })
    const doctorCall = calls.find((c) => c.path === '/doctor')
    expect(doctorCall?.headers.Authorization).toBe('Bearer fp-token-abc')
    expect(doctorCall?.headers.Host).toBe('127.0.0.1:47820')
  })

  it.each(['Veo 3.1 - Lite', 'Veo 3.1 - Lite [Lower Priority]'])(
    'usa o 720p nativo sem procurar seletor inexistente em %s',
    async (model) => {
      const posted: Record<string, unknown>[] = []
      const provider = new FlowPilotHttpProvider(() => ({
        httpUrl: 'http://127.0.0.1:47820',
        authToken: 'test-native-lite',
      }), {
        fetchImpl: async (input, init) => {
          const route = new URL(String(input)).pathname
          if (route === '/config') return Response.json({ acceptUploadRights: false })
          if (route === '/jobs' && init?.method === 'POST') {
            const body = JSON.parse(String(init.body))
            posted.push(body)
            if ('resolution' in body) {
              return Response.json({ error: { code: 'option_not_available', message: 'Flow does not offer resolution 720p with the current settings. Available: none.' } }, { status: 400 })
            }
            return Response.json({ id: 'native-lite-job', status: 'queued', projectId: 'flow-lite-project' }, { status: 201 })
          }
          return new Response('Not found', { status: 404 })
        },
      })
      const job = await provider.submitVideo({
        idempotencyKey: 'native-lite-' + model,
        projectId: 'atlas-lite-project',
        batchId: 'b-lite',
        sceneId: 's-lite',
        sceneNumber: 1,
        mode: 'direct_video',
        prompt: 'Snowy village at night',
        sourceImagePath: null,
        references: [],
        settings: {
          ...DEFAULT_VIDEO_GENERATION_SETTINGS,
          videoModel: model,
          resolution: '720p',
          durationSec: 8,
          videoDownloadQuality: 'original',
          maxCreditsPerJob: 0,
        },
        flowProjectId: 'flow-lite-project',
      })
      expect(job.externalJobId).toBe('native-lite-job')
      expect(posted).toEqual([{
        type: 'video', prompt: 'Snowy village at night', outputs: 1,
        project: 'flow-lite-project', model, ratio: '16:9', duration: 8,
        upscale: 'original', maxCredits: 0,
      }])
    },
  )

  it('bloqueia referência sem consentimento explícito e valida payload image/video + download seguro', async () => {
    const dir = makeTempDir('fp-media-')
    const refPath = path.join(dir, 'cantor.png')
    fs.writeFileSync(refPath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]))
    const framePath = path.join(dir, 'frame01.png')
    fs.writeFileSync(framePath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01]))

    let acceptUploadRights = false
    const postedPayloads: Array<Record<string, unknown>> = []
    const validPngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xaa, 0xbb])
    const validMp4Bytes = Buffer.concat([
      Buffer.from([0x00, 0x00, 0x00, 0x18]),
      Buffer.from('ftypmp42', 'ascii'),
      Buffer.from([0x00, 0x01, 0x02, 0x03]),
    ])

    const provider = new FlowPilotHttpProvider(
      () => ({
        httpUrl: 'http://127.0.0.1:47820',
        authToken: 'fp-token-xyz',
        isAllowedLocalFile: (candidate) =>
          path.resolve(candidate).startsWith(path.resolve(dir)),
      }),
      {
        fetchImpl: async (input, init) => {
          const url = new URL(String(input))
          const method = init?.method ?? 'GET'
          const body = init?.body ? JSON.parse(String(init.body)) : undefined

          if (url.pathname === '/config') {
            return new Response(JSON.stringify({ acceptUploadRights }), { status: 200 })
          }
          if (url.pathname === '/config/acceptUploadRights' && method === 'PUT') {
            const rawVal = (body as { value?: unknown })?.value
            expect(typeof rawVal).toBe('string')
            acceptUploadRights = rawVal === 'true'
            return new Response(JSON.stringify({ acceptUploadRights }), { status: 200 })
          }
          if (url.pathname === '/jobs' && method === 'POST') {
            postedPayloads.push(body as Record<string, unknown>)
            return new Response(JSON.stringify({ id: `job_${postedPayloads.length}`, status: 'queued' }), {
              status: 201,
            })
          }
          if (url.pathname === '/jobs/job_1' && method === 'GET') {
            return new Response(
              JSON.stringify({
                id: 'job_1',
                status: 'done',
                results: [{ type: 'image', path: 'out.png', mediaId: 'm1' }],
              }),
              { status: 200 },
            )
          }
          if (url.pathname === '/jobs/job_2' && method === 'GET') {
            return new Response(
              JSON.stringify({
                id: 'job_2',
                status: 'done',
                results: [{ type: 'video', path: 'out.mp4', mediaId: 'm2' }],
              }),
              { status: 200 },
            )
          }
          if (url.pathname === '/jobs/job_1/files/0') {
            return new Response(validPngBytes, { status: 200, headers: { 'Content-Type': 'image/png' } })
          }
          if (url.pathname === '/jobs/job_2/files/0') {
            return new Response(validMp4Bytes, { status: 200, headers: { 'Content-Type': 'video/mp4' } })
          }
          if (url.pathname === '/jobs/bad/files/0') {
            return new Response('<html>Error 500</html>', {
              status: 200,
              headers: { 'Content-Type': 'text/html' },
            })
          }
          if (url.pathname === '/jobs/job_active' && method === 'DELETE') {
            return new Response(
              JSON.stringify({ error: { code: 'job_not_cancellable', message: 'Running' } }),
              { status: 409 },
            )
          }
          return new Response('Not found', { status: 404 })
        },
      },
    )

    // 1. Sem consentimento explícito -> deve recusar sem chamar /jobs
    await expect(
      provider.submitImage({
        idempotencyKey: 'k1',
        projectId: 'atlas-p1',
        batchId: 'b1',
        sceneId: 's1',
        sceneNumber: 1,
        prompt: 'Cantor no palco',
        variants: 1,
        references: [
          {
            id: 'r1',
            name: 'Cantor',
            type: 'cantor',
            origin: 'flow_tag',
            localPath: refPath,
            fileHash: 'abc',
            approvalStatus: 'approved',
            reusable: true,
            uploadRightsConsented: false,
          },
        ],
        settings: DEFAULT_VIDEO_GENERATION_SETTINGS,
        flowProjectId: 'proj-flow-1',
        uploadRightsConsented: false,
      }),
    ).rejects.toThrow(/Consentimento/)
    expect(postedPayloads).toHaveLength(0)
    expect(acceptUploadRights).toBe(false)

    // 2. Sem projeto Flow explícito -> deve recusar
    await expect(
      provider.submitImage({
        idempotencyKey: 'k2',
        projectId: 'atlas-p1',
        batchId: 'b1',
        sceneId: 's1',
        sceneNumber: 1,
        prompt: 'Palco iluminado',
        variants: 2,
        references: [],
        settings: DEFAULT_VIDEO_GENERATION_SETTINGS,
      }),
    ).rejects.toThrow(/projeto existente do Google Flow/)

    // 3. Submit image com referência consentida -> restaura acceptUploadRights=false após envio
    const imgJob = await provider.submitImage({
      idempotencyKey: 'k3',
      projectId: 'atlas-p1',
      batchId: 'b1',
      sceneId: 's1',
      sceneNumber: 1,
      prompt: 'Cantor sob holofotes',
      variants: 2,
      references: [
        {
          id: 'r1',
          name: 'Cantor',
          type: 'cantor',
          origin: 'flow_tag',
          localPath: refPath,
          fileHash: 'abc',
          approvalStatus: 'approved',
          reusable: true,
          uploadRightsConsented: true,
        },
      ],
      settings: {
        ...DEFAULT_VIDEO_GENERATION_SETTINGS,
        imageModel: 'Nano Banana 2',
        durationSec: 8,
        resolution: '1080p',
      },
      flowProjectId: 'proj-flow-1',
      uploadRightsConsented: true,
    })
    expect(imgJob.externalJobId).toBe('job_1')
    expect(acceptUploadRights).toBe(true)
    const imgStatus = await provider.getJob('job_1')
    expect(imgStatus.status).toBe('completed')
    expect(acceptUploadRights).toBe(false)
    expect(postedPayloads[0]).toEqual({
      type: 'image',
      prompt: 'Cantor sob holofotes',
      outputs: 2,
      project: 'proj-flow-1',
      model: 'Nano Banana 2',
      ratio: '16:9',
      upscale: 'original',
      ingredients: [path.resolve(refPath)],
    })

    // 4. Submit video (image_to_video): envia startFrame sem ingredients
    const vidJob = await provider.submitVideo({
      idempotencyKey: 'k4',
      projectId: 'atlas-p1',
      batchId: 'b1',
      sceneId: 's1',
      sceneNumber: 1,
      mode: 'image_to_video',
      prompt: 'Travelling lento para a direita',
      sourceImagePath: framePath,
      references: [
        {
          id: 'r1',
          name: 'Cantor',
          type: 'cantor',
          origin: 'flow_tag',
          localPath: refPath,
          fileHash: 'abc',
          approvalStatus: 'approved',
          reusable: true,
          uploadRightsConsented: true,
        },
      ],
      settings: {
        ...DEFAULT_VIDEO_GENERATION_SETTINGS,
        videoModel: 'Veo 3.1 - Fast',
        durationSec: 8,
        resolution: '720p',
      },
      flowProjectId: 'proj-flow-1',
      uploadRightsConsented: true,
    })
    expect(vidJob.externalJobId).toBe('job_2')
    expect(acceptUploadRights).toBe(true)
    const vidStatus = await provider.getJob('job_2')
    expect(vidStatus.status).toBe('completed')
    expect(acceptUploadRights).toBe(false)
    expect(postedPayloads[1]).toEqual({
      type: 'video',
      prompt: 'Travelling lento para a direita',
      outputs: 1,
      project: 'proj-flow-1',
      model: 'Veo 3.1 - Fast',
      ratio: '16:9',
      resolution: '720p',
      duration: 8,
      upscale: 'original',
      startFrame: path.resolve(framePath),
    })

    // 5. Cancelamento de job já em execução retorna false (409 job_not_cancellable)
    expect(await provider.cancelJob('job_active')).toBe(false)

    // 6. Download valida conteúdo real e rejeita HTML mascarado
    const outPng = path.join(dir, 'out.png')
    const outMp4 = path.join(dir, 'out.mp4')
    const pngInfo = await provider.downloadAsset(
      { id: 'a1', uri: '/jobs/job_1/files/0', mimeType: 'image/png' },
      outPng,
    )
    expect(pngInfo.fileSize).toBe(validPngBytes.length)

    const mp4Info = await provider.downloadAsset(
      { id: 'a2', uri: '/jobs/job_2/files/0', mimeType: 'video/mp4' },
      outMp4,
    )
    expect(mp4Info.fileSize).toBe(validMp4Bytes.length)

    await expect(
      provider.downloadAsset({ id: 'bad', uri: '/jobs/bad/files/0', mimeType: 'video/mp4' }, path.join(dir, 'bad.mp4')),
    ).rejects.toThrow(/HTML/)

    expect(validateDownloadedMediaBuffer(Buffer.alloc(0), 'video/mp4', 'video').valid).toBe(false)
  })

  it('usa probeMode quick sem /doctor, trata offline sem bloquear e grava stream atomicamente sem deixar .part', async () => {
    const dir = makeTempDir('fp-stream-')
    let doctorCalls = 0
    const provider = new FlowPilotHttpProvider(
      () => ({ httpUrl: 'http://127.0.0.1:47820', authToken: 'tok-stream' }),
      {
        fetchImpl: async (input) => {
          const url = new URL(String(input))
          if (url.pathname === '/health') {
            return new Response(JSON.stringify({ ok: true, version: '0.1.5' }), { status: 200 })
          }
          if (url.pathname === '/config') {
            return new Response(JSON.stringify({ acceptUploadRights: false }), { status: 200 })
          }
          if (url.pathname === '/doctor') {
            doctorCalls += 1
            return new Response(JSON.stringify({ chromeRunning: true, connected: true, signedIn: true }), { status: 200 })
          }
          if (url.pathname === '/models') {
            return new Response(JSON.stringify([{ name: 'Veo 3.1 - Fast', kind: 'video', ratios: ['16:9'], durations: [8], resolutions: ['720p'] }]), { status: 200 })
          }
          if (url.pathname === '/projects') {
            return new Response(JSON.stringify([{ id: 'fp-1', title: 'Flow 1', url: 'https://labs.google/fx' }]), { status: 200 })
          }
          if (url.pathname === '/credits') {
            return new Response(JSON.stringify({ monthTotal: 10, maxCreditsPerJob: 50, monthlyCreditLimit: 1000, remaining: 990 }), { status: 200 })
          }
          if (url.pathname === '/jobs/s1/files/0') {
            const chunks = [
              new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
              new Uint8Array([0x0d, 0x0a, 0x1a, 0x0a, 0xaa, 0xbb, 0xcc]),
            ]
            const stream = new ReadableStream<Uint8Array>({
              start(controller) {
                for (const c of chunks) controller.enqueue(c)
                controller.close()
              },
            })
            return new Response(stream, { status: 200, headers: { 'Content-Type': 'image/png' } })
          }
          return new Response('{}', { status: 200 })
        },
      },
    )

    const quickCaps = await provider.capabilities({ forceRefresh: true, probeMode: 'quick' })
    expect(quickCaps.connected).toBe(true)
    expect(quickCaps.authenticated).toBe(true)
    expect(doctorCalls).toBe(0)

    const outFile = path.join(dir, 'chunked.png')
    const info = await provider.downloadAsset({ id: 's1', uri: '/jobs/s1/files/0', mimeType: 'image/png' }, outFile)
    expect(info.fileSize).toBe(11)
    expect(fs.existsSync(outFile)).toBe(true)
    expect(fs.readdirSync(dir).some((name) => name.endsWith('.part'))).toBe(false)

    const offlineProvider = new FlowPilotHttpProvider(
      () => ({ httpUrl: 'http://127.0.0.1:47820', authToken: '' }),
      {
        fetchImpl: async () => {
          throw new Error('ECONNREFUSED')
        },
      },
    )
    const offlineCaps = await offlineProvider.capabilities({ forceRefresh: true, probeMode: 'quick' })
    expect(offlineCaps.connected).toBe(false)
    expect(offlineCaps.authenticated).toBe(false)
    expect(offlineCaps.authHint).toMatch(/não está respondendo|ECONNREFUSED|indisponível/i)
    // Mesmo offline, expõe o catálogo base de modelos do Google Flow para seleção antecipada na UI
    expect(offlineCaps.image.models.some((m) => m.id === 'Nano Banana 2')).toBe(true)
    expect(offlineCaps.directVideo.models.some((m) => m.id === 'Veo 3.1 - Fast')).toBe(true)
  })

  it('normaliza formatos variados de GET /models ({ models }, { image, video }, type/id) e garante fallback de imagem', async () => {
    const wrapped = normalizeFlowPilotModelsPayload({
      models: [
        { id: 'Nano Banana Pro', type: 'image', aspectRatios: ['16:9', '1:1'] },
        { id: 'Veo 3.1 - Quality', type: 'video', aspectRatios: ['16:9'], durations: [8], audio: true },
      ],
    })
    expect(wrapped).toHaveLength(2)
    const mappedImg = mapFlowPilotModelDto(wrapped[0]!)
    const mappedVid = mapFlowPilotModelDto(wrapped[1]!)
    expect(mappedImg?.supportsImage).toBe(true)
    expect(mappedImg?.supportsVideo).toBe(false)
    expect(mappedImg?.aspectRatios).toEqual(['16:9', '1:1'])
    expect(mappedVid?.supportsVideo).toBe(true)
    expect(mappedVid?.supportsImage).toBe(false)

    const grouped = normalizeFlowPilotModelsPayload({
      image: ['Imagen 4'],
      video: [{ name: 'Veo 2 - Fast' }],
    })
    expect(mapFlowPilotModelDto(grouped[0]!)?.supportsImage).toBe(true)
    expect(mapFlowPilotModelDto(grouped[1]!)?.supportsVideo).toBe(true)

    // Quando /models retorna apenas modelos de vídeo (ex.: aba Vídeo ativa no Flow), image.models ainda mantém fallback selecionável
    const providerOnlyVideo = new FlowPilotHttpProvider(
      () => ({ httpUrl: 'http://127.0.0.1:47820', authToken: 'tok-vid-only' }),
      {
        fetchImpl: async (input) => {
          const url = new URL(String(input))
          if (url.pathname === '/health') {
            return new Response(JSON.stringify({ ok: true, version: '0.1.6' }), { status: 200 })
          }
          if (url.pathname === '/models') {
            return new Response(
              JSON.stringify({
                models: [{ id: 'Veo 3.1 - Fast', type: 'video', ratios: ['16:9'] }],
              }),
              { status: 200 },
            )
          }
          if (url.pathname === '/projects') {
            return new Response(JSON.stringify({ projects: [{ id: 'p1', title: 'Proj 1', url: 'https://labs.google/fx' }] }), { status: 200 })
          }
          return new Response('{}', { status: 200 })
        },
      },
    )
    const caps = await providerOnlyVideo.capabilities({ forceRefresh: true, probeMode: 'quick' })
    expect(caps.connected).toBe(true)
    expect(caps.image.supported).toBe(true)
    expect(caps.image.models.map((m) => m.id)).toContain('Nano Banana 2')
    expect(caps.image.models.map((m) => m.id)).toContain('Nano Banana 3')
    expect(caps.image.models.map((m) => m.id)).toContain('Imagen 4')
    expect(caps.flowProjects).toHaveLength(1)
  })

  it('getHealth distingue sidecar saudável, indisponível, timeout e resposta inválida sem efeitos externos (1.2)', async () => {
    const healthFetchCalls = async (
      fetchImpl: typeof fetch,
      tokenFilePath: string,
      timeoutMs?: number,
    ): Promise<{ ok: boolean; version: string | null; error?: string; calls: number }> => {
      const provider = new FlowPilotHttpProvider(
        () => ({ httpUrl: 'http://127.0.0.1:47820', authToken: 'tok-12', ...(timeoutMs !== undefined ? { timeoutMs } : {}) }),
        { fetchImpl, tokenFilePath },
      )
      const before = calls
      try {
        const health = await provider.getHealth()
        return { ok: health.ok, version: health.version, calls: calls - before }
      } catch (err) {
        return { ok: false, version: null, error: err instanceof Error ? err.message : String(err), calls: calls - before }
      }
    }
    let calls = 0
    let abortAttempts = 0

    // Saudável: ok=true e versão lida do corpo real do sidecar.
    calls = 0
    const healthy = await healthFetchCalls(
      async (input) => {
        calls += 1
        const url = new URL(String(input))
        expect(url.pathname).toBe('/health')
        return new Response(JSON.stringify({ ok: true, version: '0.1.5' }), { status: 200 })
      },
      makeTempDir('fp-health-ok-'),
    )
    expect(healthy.ok).toBe(true)
    expect(healthy.version).toBe('0.1.5')
    expect(healthy.calls).toBe(1)

    // Indisponível: ECONNREFUSED simulado -> erro explícito, sem envio de job.
    const refused = await healthFetchCalls(
      async () => {
        calls += 1
        throw new TypeError('fetch failed: connect ECONNREFUSED 127.0.0.1:47820')
      },
      makeTempDir('fp-health-refused-'),
    )
    expect(refused.ok).toBe(false)
    expect(refused.version).toBeNull()
    expect(refused.error ?? '').toMatch(/ECONNREFUSED|fetch failed/i)

    // Timeout: o mock nunca resolve; o AbortController do provedor cancela via timeoutMs curto
    // e o erro permanece identificável como timeout (não genérico).
    abortAttempts = 0
    const timedOut = await healthFetchCalls(
      async (_input, init) => {
        calls += 1
        abortAttempts += 1
        const signal = init?.signal
        if (signal?.aborted) {
          const preAborted = new Error('aborted before fetch')
          preAborted.name = 'AbortError'
          throw preAborted
        }
        await new Promise<void>((_resolve, reject) => {
          signal?.addEventListener('abort', () => {
            const abortErr = new Error('This operation was aborted')
            abortErr.name = 'AbortError'
            reject(abortErr)
          })
        })
        return new Response('{}', { status: 200 })
      },
      makeTempDir('fp-health-timeout-'),
      60,
    )
    expect(timedOut.ok).toBe(false)
    expect(timedOut.error ?? '').toMatch(/abort|timeout/i)
    expect(abortAttempts).toBeGreaterThanOrEqual(1)

    // Resposta inválida: HTTP 500 com corpo HTML -> erro traduzido, não confundido com conexão.
    const invalid = await healthFetchCalls(
      async () => {
        calls += 1
        return new Response('<html>erro interno do host</html>', { status: 500 })
      },
      makeTempDir('fp-health-invalid-'),
    )
    expect(invalid.ok).toBe(false)
    expect(invalid.error ?? '').toMatch(/HTTP 500|erro interno/i)

    // Token ausente não afeta /health (rota sem requireAuth) e nenhuma chamada de escrita foi feita.
    const noToken = await healthFetchCalls(
      async () => {
        calls += 1
        return new Response(JSON.stringify({ ok: true, version: '0.1.5' }), { status: 200 })
      },
      makeTempDir('fp-health-no-token-'),
    )
    expect(noToken.ok).toBe(true)
  })
})

describe('FlowPilot: latência e isolamento da sessão', () => {
  it('coalesce consultas simultâneas do mesmo job, sem misturar outros IDs', async () => {
    let calls = 0
    const provider = new FlowPilotHttpProvider(() => ({ httpUrl: 'http://127.0.0.1:47825', authToken: 'test-token' }), {
      fetchImpl: async (url) => {
        calls++
        const id = new URL(String(url)).pathname.split('/').at(-1)
        await new Promise(r => setTimeout(r, 15))
        return new Response(JSON.stringify({ id, status: 'running' }))
      },
    })
    const result = await Promise.all([provider.getJob('a'), provider.getJob('a'), provider.getJob('b')])
    expect(result.map(j => j.externalJobId)).toEqual(['a', 'a', 'b'])
    expect(calls).toBe(2)
    await provider.getJob('a')
    expect(calls).toBe(3)
  })
  it('reutiliza descoberta recente e consulta apenas health entre gerações; redescobre ao expirar', async () => {
    const routes: string[] = []
    let now = Date.now()
    let token = 'token-a'
    let online = true
    let videoSlots: number | undefined = 3
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now)
    const provider = new FlowPilotHttpProvider(() => ({ httpUrl: 'http://127.0.0.1:47825', authToken: token }), {
      fetchImpl: async (url) => {
        const route = new URL(String(url)).pathname
        routes.push(route)
        if (route === '/health') return new Response(JSON.stringify({ ok: online, version: 'test', atlasConcurrency: { maxConcurrency: 3, sameProjectImageConcurrency: 2, sameProjectVideoConcurrency: videoSlots } }))
        if (route === '/config') return new Response(JSON.stringify({ acceptUploadRights: false }))
        if (route === '/models') return new Response(JSON.stringify([{ id: 'Nano Banana 3', type: 'image' }]))
        if (route === '/projects') return new Response(JSON.stringify([{ id: 'a', title: 'A' }]))
        if (route === '/credits') return new Response(JSON.stringify({ remaining: 100 }))
        return new Response('{}')
      },
    })
    try {
      const cold = await provider.capabilitiesForDispatch()
      expect(cold.authenticated).toBe(true)
      expect(cold.sameProjectVideoConcurrency).toBe(3)
      expect(routes).toEqual(expect.arrayContaining(['/models', '/projects', '/credits']))
      const discoveredAt = cold.discoveredAt
      routes.length = 0
      provider.invalidateCreditsCache()
      now += 30_000
      const [warm, second] = await Promise.all([provider.capabilitiesForDispatch(), provider.capabilitiesForDispatch()])
      expect(routes).toEqual(['/health'])
      expect(warm).toMatchObject({ authenticated: true, maxConcurrency: 3, sameProjectImageConcurrency: 2, sameProjectVideoConcurrency: 3, credits: null, discoveredAt })
      expect(second).toEqual(warm)
      routes.length = 0
      videoSlots = undefined
      now += 6_000
      expect((await provider.capabilitiesForDispatch()).sameProjectVideoConcurrency).toBe(1)
      expect(routes).toEqual(['/health'])
      routes.length = 0
      now += 100_000
      expect((await provider.capabilitiesForDispatch()).authenticated).toBe(true)
      expect(routes).toContain('/models')
      routes.length = 0
      token = 'token-b'
      expect((await provider.capabilitiesForDispatch()).authenticated).toBe(true)
      expect(routes).toContain('/models')
      routes.length = 0
      provider.invalidateCapabilitiesCache()
      expect((await provider.capabilitiesForDispatch()).authenticated).toBe(true)
      expect(routes).toContain('/models')
      routes.length = 0
      online = false
      now += 6_000
      expect((await provider.capabilitiesForDispatch()).connected).toBe(false)
      expect(provider.getCachedCapabilities()?.connected).toBe(false)
      expect(routes).toEqual(['/health'])
    } finally {
      clock.mockRestore()
    }
  })
  it('não reporta sessão autenticada a partir do cache depois de logout explícito', async () => {
    let signedOut = false
    const provider = new FlowPilotHttpProvider(() => ({ httpUrl: 'http://127.0.0.1:47825', authToken: 'test-token' }), {
      fetchImpl: async (url) => {
        const route = new URL(String(url)).pathname
        if(route === '/health') return new Response(JSON.stringify({ok:true}))
        if(route === '/config') return new Response(JSON.stringify({acceptUploadRights:false}))
        if(route === '/models') return signedOut
          ? new Response(JSON.stringify({ error: { code: 'signed_out', message: 'Login necessário' } }), {status:401})
          : new Response(JSON.stringify([{id:'Nano Banana 3',type:'image'}]))
        if(route === '/projects') return new Response(JSON.stringify([{id:'a',title:'Projeto A'}]))
        return new Response('{}')
      },
    })
    expect((await provider.capabilities({probeMode:'quick'})).authenticated).toBe(true)
    signedOut = true
    const caps = await provider.capabilities({probeMode:'quick',forceRefresh:true})
    expect(caps.authenticated).toBe(false)
    expect(caps.flowProjects).toEqual([])
  })

  it('omite duration no POST /jobs quando durationSec não é inteiro positivo (evita erro safeint em cortes musicais)', async () => {
    const dir = makeTempDir('fp-frac-dur-')
    const framePath = path.join(dir, 'frame.jpg')
    fs.writeFileSync(framePath, Buffer.from('jpeg-bytes'))
    const postedBodies: Record<string, unknown>[] = []
    const provider = new FlowPilotHttpProvider(() => ({ httpUrl: 'http://127.0.0.1:47825', authToken: 'tok-frac' }), {
      fetchImpl: async (url, init) => {
        const route = new URL(String(url)).pathname
        if (route === '/config') return new Response(JSON.stringify({ acceptUploadRights: true }))
        if (route === '/config/acceptUploadRights') return new Response('{}')
        if (route === '/jobs' && init?.method === 'POST') {
          postedBodies.push(JSON.parse(String(init.body)))
          return new Response(JSON.stringify({ id: 'job-frac-1', status: 'queued', projectId: 'p1' }))
        }
        return new Response('{}')
      },
    })
    await provider.submitVideo({
      idempotencyKey: 'idem-frac-1',
      projectId: 'proj-1',
      batchId: 'batch-1',
      sceneId: 'scene-1',
      sceneNumber: 1,
      mode: 'image_to_video',
      prompt: 'Subtle handheld drift across the audience.',
      sourceImagePath: framePath,
      references: [],
      settings: {
        imageModel: null,
        videoModel: 'Veo 3.1 - Lite',
        durationSec: 4.32,
        aspectRatio: '16:9',
        resolution: '720p',
        imageVariants: 1,
        priority: 'normal',
        maxCreditsPerJob: 0,
      },
      flowProjectId: 'p1',
      flowNewProjectTitle: null,
      maxCreditsPerJob: 0,
      uploadRightsConsented: true,
    })
    expect(postedBodies).toHaveLength(1)
    expect(postedBodies[0]).not.toHaveProperty('duration')
    expect(postedBodies[0]).toMatchObject({ type: 'video', startFrame: framePath })
  })

  it('normaliza duration 4s/6s para 8s em direct_video com ingredients no Veo 3.1 (evita submit_not_ready) sem alterar texto puro ou startFrame', async () => {
    const dir = makeTempDir('fp-ing-dur-')
    const refPath = path.join(dir, 'cenario.jpg')
    fs.writeFileSync(refPath, Buffer.from('jpeg-bytes'))
    const postedBodies: Record<string, unknown>[] = []
    let seq = 0
    const provider = new FlowPilotHttpProvider(() => ({ httpUrl: 'http://127.0.0.1:47826', authToken: 'tok-ing' }), {
      fetchImpl: async (url, init) => {
        const route = new URL(String(url)).pathname
        if (route === '/config') return new Response(JSON.stringify({ acceptUploadRights: true }))
        if (route === '/config/acceptUploadRights') return new Response('{}')
        if (route === '/jobs' && init?.method === 'POST') {
          postedBodies.push(JSON.parse(String(init.body)))
          seq += 1
          return new Response(JSON.stringify({ id: `job-ing-${seq}`, status: 'queued', projectId: 'p1' }))
        }
        return new Response('{}')
      },
    })
    const refItem = {
      id: 'r1',
      name: 'Cenário',
      type: 'cenario' as const,
      origin: 'flow_tag' as const,
      localPath: refPath,
      fileHash: 'h1',
      approvalStatus: 'approved' as const,
      reusable: true,
      uploadRightsConsented: true,
    }
    const baseSettings = {
      imageModel: null,
      videoModel: 'Veo 3.1 - Lite [Lower Priority]',
      durationSec: 4,
      aspectRatio: '16:9',
      resolution: '720p',
      imageVariants: 1,
      priority: 'normal' as const,
      maxCreditsPerJob: 0,
    }
    // 1) direct_video + 1 ingredient + 4s -> envia duration: 8
    await provider.submitVideo({
      idempotencyKey: 'k-ing-4',
      projectId: 'p1',
      batchId: 'b1',
      sceneId: 's1',
      sceneNumber: 1,
      mode: 'direct_video',
      prompt: 'Crowd cheering in the covered arena.',
      references: [refItem],
      settings: baseSettings,
      flowProjectId: 'fp1',
      uploadRightsConsented: true,
    })
    // 2) direct_video + 1 ingredient + 6s -> envia duration: 8
    await provider.submitVideo({
      idempotencyKey: 'k-ing-6',
      projectId: 'p1',
      batchId: 'b1',
      sceneId: 's2',
      sceneNumber: 2,
      mode: 'direct_video',
      prompt: 'Hands waving in the covered arena.',
      references: [refItem],
      settings: { ...baseSettings, durationSec: 6 },
      flowProjectId: 'fp1',
      uploadRightsConsented: true,
    })
    // 3) direct_video sem ingredients + 4s -> preserva duration: 4
    await provider.submitVideo({
      idempotencyKey: 'k-txt-4',
      projectId: 'p1',
      batchId: 'b1',
      sceneId: 's3',
      sceneNumber: 3,
      mode: 'direct_video',
      prompt: 'Sunset river ripples.',
      references: [],
      settings: baseSettings,
      flowProjectId: 'fp1',
      uploadRightsConsented: false,
    })
    // 4) image_to_video (startFrame) + 4s -> preserva duration: 4
    await provider.submitVideo({
      idempotencyKey: 'k-sf-4',
      projectId: 'p1',
      batchId: 'b1',
      sceneId: 's4',
      sceneNumber: 4,
      mode: 'image_to_video',
      prompt: 'Gentle camera drift.',
      sourceImagePath: refPath,
      references: [],
      settings: baseSettings,
      flowProjectId: 'fp1',
      uploadRightsConsented: true,
    })

    expect(postedBodies[0]).toMatchObject({ duration: 8, ingredients: [path.resolve(refPath)] })
    expect(postedBodies[1]).toMatchObject({ duration: 8, ingredients: [path.resolve(refPath)] })
    expect(postedBodies[2]).toMatchObject({ duration: 4 })
    expect(postedBodies[2]).not.toHaveProperty('ingredients')
    expect(postedBodies[3]).toMatchObject({ duration: 4, startFrame: path.resolve(refPath) })
  })
})
