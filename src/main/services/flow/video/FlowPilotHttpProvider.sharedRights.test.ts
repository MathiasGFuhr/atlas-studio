import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_VIDEO_GENERATION_SETTINGS } from '../../../../shared/flowVideo'
import {
  FlowPilotHttpProvider,
  hasPendingConsentedFlowJobs,
  resetSharedConsentedFlowJobsForTests,
} from './FlowPilotHttpProvider'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

describe('FlowPilotHttpProvider — proteção compartilhada de acceptUploadRights e resiliência 409', () => {
  beforeEach(() => {
    resetSharedConsentedFlowJobsForTests()
  })

  afterEach(() => {
    resetSharedConsentedFlowJobsForTests()
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('NUNCA reseta acceptUploadRights=false (mesmo com force=true) enquanto OUTRA instância tem job consentido ativo no mesmo endpoint', async () => {
    const dir = makeTempDir('fp-shared-rights-')
    const refPath = path.join(dir, 'cantor.png')
    fs.writeFileSync(refPath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01]))

    let acceptUploadRights = false
    const putHistory: Array<{ value: string }> = []
    let jobSeq = 0

    const sharedFetch: typeof fetch = async (input, init) => {
      const url = new URL(String(input))
      const method = init?.method ?? 'GET'
      const body = init?.body ? JSON.parse(String(init.body)) : undefined

      if (url.pathname === '/config') {
        return new Response(JSON.stringify({ acceptUploadRights }), { status: 200 })
      }
      if (url.pathname === '/config/acceptUploadRights' && method === 'PUT') {
        const val = String((body as { value?: unknown })?.value ?? 'false')
        putHistory.push({ value: val })
        acceptUploadRights = val === 'true'
        return new Response(JSON.stringify({ acceptUploadRights }), { status: 200 })
      }
      if (url.pathname === '/jobs' && method === 'POST') {
        jobSeq += 1
        return new Response(JSON.stringify({ id: `shared-job-${jobSeq}`, status: 'queued' }), {
          status: 201,
        })
      }
      if (url.pathname === '/jobs/shared-job-1' && method === 'GET') {
        return new Response(
          JSON.stringify({
            id: 'shared-job-1',
            status: 'done',
            credits: 0,
            results: [{ type: 'image', path: 'out.png', mediaId: 'm-shared-1' }],
          }),
          { status: 200 },
        )
      }
      return new Response('{}', { status: 200 })
    }

    // Instância A usa 127.0.0.1 e Instância B usa localhost (mesmo endpoint normalizado!)
    const providerA = new FlowPilotHttpProvider(
      () => ({
        httpUrl: 'http://127.0.0.1:47820',
        authToken: 'tok-shared',
        isAllowedLocalFile: () => true,
      }),
      { fetchImpl: sharedFetch },
    )
    const providerB = new FlowPilotHttpProvider(
      () => ({
        httpUrl: 'http://localhost:47820/',
        authToken: 'tok-shared',
        isAllowedLocalFile: () => true,
      }),
      { fetchImpl: sharedFetch },
    )

    // Instância A envia job com ingrediente consentido -> acceptUploadRights=true
    const sub = await providerA.submitImage({
      idempotencyKey: 'shared-req-1',
      projectId: 'p1',
      batchId: 'b1',
      sceneId: 'ref-1',
      sceneNumber: 1,
      prompt: 'Cantor no palco',
      variants: 1,
      flowProjectId: 'flow-proj-A',
      uploadRightsConsented: true,
      references: [
        {
          id: 'r1',
          name: 'Cantor',
          type: 'cantor',
          origin: 'project_folder',
          localPath: refPath,
          fileHash: 'sha1',
          approvalStatus: 'approved',
          reusable: true,
          uploadRightsConsented: true,
        },
      ],
      settings: DEFAULT_VIDEO_GENERATION_SETTINGS,
    })

    expect(sub.externalJobId).toBe('shared-job-1')
    expect(acceptUploadRights).toBe(true)
    expect(hasPendingConsentedFlowJobs('http://127.0.0.1:47820')).toBe(true)
    expect(hasPendingConsentedFlowJobs('http://localhost:47820')).toBe(true)

    // Instância B tenta resetar para false (inclusive com force=true!) enquanto o job de A ainda está ativo:
    const resNormal = await providerB.ensureSafeAcceptUploadRightsFalse(false)
    const resForced = await providerB.ensureSafeAcceptUploadRightsFalse(true)
    expect(resNormal).toBe(true)
    expect(resForced).toBe(true)
    expect(acceptUploadRights).toBe(true)
    expect(putHistory).toEqual([{ value: 'true' }])

    // Assim que o job da Instância A conclui, o reset para false é permitido e executado
    const done = await providerA.getJob('shared-job-1')
    expect(done.status).toBe('completed')
    expect(hasPendingConsentedFlowJobs('http://127.0.0.1:47820')).toBe(false)
    expect(acceptUploadRights).toBe(false)
    expect(putHistory).toEqual([{ value: 'true' }, { value: 'false' }])
  })

  it('runDoctor evita 2º GET /config redundante e capabilities(full) trata 409 job_running como busyWithRunningJob', async () => {
    const paths: string[] = []
    let doctorStatus = 200
    const provider = new FlowPilotHttpProvider(
      () => ({ httpUrl: 'http://127.0.0.1:47820', authToken: 'tok-doc' }),
      {
        fetchImpl: async (input) => {
          const url = new URL(String(input))
          paths.push(url.pathname)
          if (url.pathname === '/health') {
            return new Response(JSON.stringify({ ok: true, version: '0.1.5' }), { status: 200 })
          }
          if (url.pathname === '/config') {
            return new Response(JSON.stringify({ acceptUploadRights: false }), { status: 200 })
          }
          if (url.pathname === '/doctor') {
            if (doctorStatus === 409) {
              return new Response(
                JSON.stringify({ error: { code: 'job_running', message: 'A job is using Flow' } }),
                { status: 409 },
              )
            }
            return new Response(
              JSON.stringify({ chromeRunning: true, connected: true, signedIn: true, message: 'OK' }),
              { status: 200 },
            )
          }
          if (url.pathname === '/models') {
            return new Response(
              JSON.stringify({ error: { code: 'job_running', message: 'A job is using Flow' } }),
              { status: 409 },
            )
          }
          if (url.pathname === '/credits') {
            return new Response(JSON.stringify({ flowBalance: { credits: 500 } }), { status: 200 })
          }
          return new Response('[]', { status: 200 })
        },
      },
    )

    await provider.runDoctor()
    expect(paths.filter((p) => p === '/config')).toHaveLength(1)

    doctorStatus = 409
    const caps = await provider.capabilities({ forceRefresh: true, probeMode: 'full', skipProjects: true })
    expect(caps.busyWithRunningJob).toBe(true)
    expect(caps.connected).toBe(true)
  })
})
