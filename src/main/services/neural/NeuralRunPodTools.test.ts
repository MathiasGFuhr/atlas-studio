import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
const mocks = vi.hoisted(() => ({ owner: vi.fn(), station: vi.fn() }))
let activeDb: AppDatabase
vi.mock('../../db/database', () => ({ getDb: () => activeDb, requestDatabasePersistSoon: () => true }))
vi.mock('./NeuralIdentity', () => ({ resolveNeuralOwner: mocks.owner }))
vi.mock('../security/ownerStationGate', () => ({ ownerStationGate: { assertAllowed: mocks.station } }))
import { createIsolatedTestDb } from '../aiStudio/aiStudioTestDb'
import { setNeuralEnabled } from './NeuralAccessPolicy'
import { planNeuralRunPodBudget, readNeuralRunPodStatus } from './NeuralRunPodTools'

const owner = 'owner-a'
const scope = { ownerUserId: owner, projectId: 'project-a' }
const now = '2026-12-23T08:00:00.000Z'
const future = '2099-12-23T08:00:00.000Z'
function text(lines: Array<{label:string;value:string}>): string { return lines.map(l => l.label + ': ' + l.value).join('\n') }
function project(projectId: string, runId: string, ownerId: string) {
  activeDb.prepare('INSERT INTO projects(id,name,channel_id,created_at,updated_at) VALUES (?,?,?,?,?)').run(projectId, projectId, null, now, now)
  activeDb.prepare('INSERT INTO ai_studio_runs(id,owner_user_id,project_id,channel_id,created_at,updated_at) VALUES (?,?,?,?,?,?)').run(runId, ownerId, projectId, null, now, now)
}
function binding(runId: string, projectId: string, ownerId: string, podId: string, price: number | null = 2) {
  activeDb.prepare(`INSERT INTO ai_studio_runpod_production_bindings
    (run_id,owner_user_id,project_id,pod_id,pod_name,cost_per_hr,environment_state,submitted_jobs_json,pending_jobs_json,comfy_endpoint,created_at,updated_at)
    VALUES (?,?,?,?,?,?, 'ready',?,?, ?,?,?)`).run(runId,ownerId,projectId,podId,'DO_NOT_RETURN_NAME',price,'[{"requestId":"DO_NOT_RETURN_JOB"}]','[]','https://DO_NOT_RETURN_HOST', now, now)
}
function temporary(state: string = 'running', expires = future) {
  activeDb.prepare(`INSERT INTO ai_studio_runpod_temp_pods
    (pod_name,pod_id,owner_user_id,project_id,run_id,state,created_at,last_activity_at,expires_at,estimated_usd,detail)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run('DO_NOT_RETURN_TEMP','DO_NOT_RETURN_POD',owner,scope.projectId,'run-a',state,now,now,expires,0.25,'DO_NOT_RETURN_DETAIL')
}

describe('Atlas Neural RunPod — diagnóstico local e plano, nenhum despacho', () => {
  beforeEach(async () => {
    activeDb = await createIsolatedTestDb()
    project(scope.projectId,'run-a',owner)
    project('project-other','run-other','owner-b')
    binding('run-a',scope.projectId,owner,'DO_NOT_RETURN_POD')
    temporary()
    binding('run-other','project-other','owner-b','OTHER_OWNER_POD',9999)
    setNeuralEnabled(owner,{expectedAccountId:owner,enabled:true})
    mocks.owner.mockReset().mockResolvedValue(owner)
    mocks.station.mockReset().mockResolvedValue(undefined)
  })
  it('somente sessão e produção de propriedade comprovada', async () => {
    await expect(readNeuralRunPodStatus({...scope,projectId:'project-other'})).rejects.toThrow()
    mocks.owner.mockResolvedValue('owner-b')
    await expect(readNeuralRunPodStatus(scope)).rejects.toThrow()
    mocks.owner.mockResolvedValue(owner)
    setNeuralEnabled(owner, { expectedAccountId: owner, enabled: false })
    await expect(readNeuralRunPodStatus(scope)).rejects.toThrow()
  })
  it('expõe só agregados limitados; não revela nomes, IDs, endpoint, linhas de outra conta ou suposto status remoto', async () => {
    const result = text(await readNeuralRunPodStatus(scope))
    expect(result).toContain('nenhuma consulta ao provedor')
    expect(result).toContain('1 Pod(s) com ID salvo')
    expect(result).toContain('US$ 2.0000')
    expect(result).toContain('US$ 0.2500')
    expect(result).not.toContain('DO_NOT_RETURN')
    expect(result).not.toContain('OTHER_OWNER_POD')
    expect(result).not.toContain('9999')
  })
  it('plano usa tarifa histórica, limite temporal e margem canônica de compute, não é autorização', async () => {
    const budgetBound = text(await planNeuralRunPodBudget(scope,{maxUsd:1,maxMinutes:90}))
    expect(budgetBound).toContain('26 min 24 s') // 1*0.88/2*60
    expect(budgetBound).toContain('US$ 0.8800')
    expect(budgetBound).toContain('Não é garantia')
    const timeBound = text(await planNeuralRunPodBudget(scope,{maxUsd:10,maxMinutes:15}))
    expect(timeBound).toContain('15 min 0 s')
    expect(timeBound).toContain('US$ 0.5000')
  })
  it('compartilhamento do Pod com outro run não expõe dono nem atribui custo/plano', async () => {
    activeDb.prepare('UPDATE ai_studio_runpod_production_bindings SET pod_id=? WHERE run_id=?').run('DO_NOT_RETURN_POD','run-other')
    const result = text(await readNeuralRunPodStatus(scope))
    expect(result).toContain('associações sobrepostas')
    expect(result).not.toContain('US$ 2.0000')
    expect(result).not.toContain('owner-b')
    expect(text(await planNeuralRunPodBudget(scope,{maxUsd:1,maxMinutes:45}))).not.toContain('Duração teórica')
  })
  it('tempo expirado e falha de encerramento exigem reconciliação, não reenvio', async () => {
    activeDb.prepare('UPDATE ai_studio_runpod_temp_pods SET expires_at=?,state=? WHERE owner_user_id=?').run(now,'termination_failed',owner)
    const result = text(await readNeuralRunPodStatus(scope))
    expect(result).toContain('1 registro(s) aberto(s)')
    expect(result).toContain('não reenviar automaticamente')
    expect(text(await planNeuralRunPodBudget(scope,{maxUsd:1,maxMinutes:45}))).not.toContain('Duração teórica')
  })
  it('recusa números não finitos, coerções e limites inválidos', async () => {
    for (const limits of [{maxUsd:NaN,maxMinutes:60},{maxUsd:0,maxMinutes:60},{maxUsd:1,maxMinutes:0},
      {maxUsd:1,maxMinutes:1.5},{maxUsd:10001,maxMinutes:60},{maxUsd:1,maxMinutes:1441}]) {
      await expect(planNeuralRunPodBudget(scope,limits)).rejects.toThrow()
    }
  })
  it('não escolhe outro run/pod ou tarifa ausente e nunca cria schema durante leitura', async () => {
    activeDb.prepare('UPDATE ai_studio_runpod_production_bindings SET cost_per_hr=NULL WHERE owner_user_id=?').run(owner)
    expect(text(await planNeuralRunPodBudget(scope,{maxUsd:1,maxMinutes:15}))).toContain('tarifa positiva')
    activeDb.exec('DROP TABLE ai_studio_runpod_production_bindings')
    expect(text(await readNeuralRunPodStatus(scope))).toContain('Registros locais ausentes')
    expect(activeDb.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='ai_studio_runpod_production_bindings'").get()).toBeUndefined()
  })
})
