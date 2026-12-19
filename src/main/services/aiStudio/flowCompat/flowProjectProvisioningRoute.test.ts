import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FLOW_PROJECT_PROVISIONING_ROUTE } from './flowProjectProvisioningRoute'
import { transformFlowPilotModuleSource } from '../flowPilotSelectorCompatHooks'

// Execute the exact injected JS, never a real Chrome/Flow session.
const require = createRequire(import.meta.url)
const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }) })

function fixture() {
  const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-flow-project-receipt-'))
  roots.push(configDir)
  // A native Node module gives dynamic import the same loader as the actual
  // injected FlowPilot server. Vitest's VM-created AsyncFunction has no loader.
  const modulePath = path.join(configDir, 'route.cjs')
  fs.writeFileSync(modulePath, 'module.exports = async function(is, b, readJson, req, res, badRequest, send, deps, driver, store, queue) {\n' + FLOW_PROJECT_PROVISIONING_ROUTE + '\n}')
  const route = require(modulePath)
  const projects: Array<{ id: string; name: string }> = []
  let url = 'https://labs.google/fx/tools/flow'
  let jobs: Array<{ status: string }> = []
  const page = { url: () => url }
  const driver = {
    listProjects: vi.fn(async () => [...projects]),
    onPage: async (run: () => Promise<unknown>) => run(),
    session: { page: async () => page },
    openProjectFor: vi.fn(async (_page: unknown, _project: undefined, title: string) => {
      const id = 'flow-id-' + (projects.length + 1)
      projects.push({ id, name: title })
      url = 'https://labs.google/fx/tools/flow/project/' + id
    }),
  }
  const request = (requestId = 'atlas-id-1', title = 'O Velho Ficou Prá Trás') => route(
    (method: string, count: number, resource: string) => method === 'POST' && count === 2 && resource === 'projects',
    'atlas-create', async () => ({ requestId, title }), {}, {}, (message: string) => new Error(message),
    (_res: unknown, _status: number, body: unknown) => body, { configDir }, driver,
    { list: () => jobs }, { exclusive: async (run: () => Promise<unknown>) => ({ value: await run(), queued: false }) },
  )
  return { request, driver, projects, setJobs: (next: typeof jobs) => { jobs = next } }
}

describe('criação independente de mídia no FlowPilot', () => {
  it('injeta a rota independente no servidor FlowPilot sem remover o download normal', () => {
    const source = `        if (is("POST", 2, "media") && b === "download") {
            const body = MediaDownloadRequest.omit({ type: true }).parse(await readJson(req));
            const outDir = body.outDir ?? loadConfig(deps.configDir).outputDir;
            return send(res, 201, queue.enqueue({ ...body, type: "download", outDir }));
        }`
    const patched = transformFlowPilotModuleSource('/flowpilot/dist/server/http.js', source)
    expect(patched).toContain('b === "atlas-create"')
    expect(patched).toContain('b === "download"')
  })
  it('abre e nomeia um projeto uma vez, deduplica cliques concorrentes e recupera recibo persistido', async () => {
    const f = fixture()
    const results = await Promise.all([f.request(), f.request(), f.request()])
    for (const result of results) expect(result).toEqual({ status: 'linked', id: 'flow-id-1', title: 'O Velho Ficou Prá Trás' })
    expect(await f.request()).toEqual(results[0])
    expect(f.driver.openProjectFor).toHaveBeenCalledTimes(1)
    expect(f.projects).toHaveLength(1)
  })

  it('aguarda fila ocupada ou sessão desconectada sem clicar; conecta e cria após liberação', async () => {
    const f = fixture()
    f.setJobs([{ status: 'running' }])
    expect(await f.request()).toMatchObject({ status: 'pending', reason: 'busy' })
    f.setJobs([])
    f.driver.listProjects.mockRejectedValueOnce(new Error('signed_out'))
    expect(await f.request()).toMatchObject({ status: 'pending' })
    expect(f.driver.openProjectFor).not.toHaveBeenCalled()
    expect(await f.request()).toMatchObject({ status: 'linked' })
  })

  it('não presume identidade por nome nem cria outra cópia de um projeto existente', async () => {
    const f = fixture()
    f.projects.push({ id: 'another-flow-id', name: 'O Velho Ficou Prá Trás' })
    expect(await f.request()).toMatchObject({ status: 'review', reason: 'same_title_exists' })
    expect(f.driver.openProjectFor).not.toHaveBeenCalled()
  })

  it('falha fechada após clique incerto e não duplica ao repetir a solicitação', async () => {
    const f = fixture()
    f.driver.openProjectFor.mockImplementationOnce(async () => {
      f.projects.push({ id: 'orphan-possible', name: 'O Velho Ficou Prá Trás' })
      throw new Error('timeout after navigation')
    })
    expect(await f.request()).toMatchObject({ status: 'review', reason: 'uncertain_create' })
    expect(await f.request()).toMatchObject({ status: 'review' })
    expect(f.driver.openProjectFor).toHaveBeenCalledTimes(1)
  })

  it('recupera UUID criado quando a verificação do título falha temporariamente', async () => {
    const f = fixture()
    f.driver.listProjects.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('timeout verifying title'))
    expect(await f.request()).toMatchObject({ status: 'pending' })
    expect(await f.request()).toMatchObject({ status: 'linked', id: 'flow-id-1' })
    expect(f.driver.openProjectFor).toHaveBeenCalledTimes(1)
  })
})
