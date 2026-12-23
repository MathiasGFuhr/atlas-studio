import { describe, expect, it, vi } from 'vitest'
import { normalizeComfyConfig, getBuiltInComfyWorkflow, pickRunpodComfyPod } from '../../../../shared/comfy'
import { calculateRequiredPodDiskPlan } from '../../../../shared/runpodGpuSelection'
import { getVerifiedLtxModelManifest } from '../../../../shared/aiStudio/ltx23Provisioning'
import type { ComfyBatchSetup } from '../comfyStore'
import type { ComfyClient } from '../ComfyClient'
import { RunpodApiError, type RunpodV2Pod } from './RunpodClientV2'
import { LipsyncRunpodAutoService, type ManagedLipsyncLease } from './LipsyncRunpodAutoService'

vi.mock('../../aiStudio/Ltx23PodProvisioningService', () => ({ inspectAndProvisionLtxPod: vi.fn() }))

function fixture() {
  const config = normalizeComfyConfig({ lipsyncRunpodAutomatic: true, runpodUseGlobalVolume: true, runpodGlobalVolumeId: 'models', runpodMaxUsdPerHour: 0.9, runpodMaxConcurrentPods: 3, runpodMaxAggregateUsdPerHour: 2, workflowPreset: 'ltx-2.3-hq-a' })
  let leases: ManagedLipsyncLease[] = []
  let nextPodId = 0
  const remote = new Map<string, RunpodV2Pod>()
  const catalog = [
    { id: 'NVIDIA L40S', memory: 48, price: { secure: 0.7 }, availability: 'High' },
    { id: 'NVIDIA RTX 6000 Ada Generation', memory: 48, price: { secure: 0.6 }, availability: 'High' },
    { id: 'NVIDIA RTX 4090', memory: 24, price: { secure: 0.2 }, availability: 'High' },
  ]
  const rp = {
    listGlobalVolumes: vi.fn(async () => { throw new Error('Global Volume indisponível') }),
    listGpuTypes: vi.fn(async () => catalog),
    listDataCenters: vi.fn(async () => ['DC-A', 'DC-B'].map(id => ({ id, globalNetwork: false, gpuAvailability: catalog.map(g => ({ id:g.id, availability:'High' })) }))),
    listPods: vi.fn(async () => [...remote.values()]),
    createPod: vi.fn(async (req: import('./RunpodClientV2').RunpodCreatePodRequest) => {
      const pod: RunpodV2Pod = { id: 'pod-' + (++nextPodId), name: req.name, status:'RUNNING', gpu:{ id:req.gpu.id, count:1, memory:48 }, cost:0.7, mounts:req.mounts }
      remote.set(pod.id, pod); return pod
    }),
    getPod: vi.fn(async (id: string) => { const pod = remote.get(id); if (!pod) throw new RunpodApiError('404', 404); return pod }),
    terminatePod: vi.fn(async (id: string) => { const pod = remote.get(id)!; remote.delete(id); return { ...pod, status:'TERMINATED' } }),
    setPodStopAt: vi.fn(async (id: string) => remote.get(id)!),
    execPod: vi.fn(async () => ({ stdout: getVerifiedLtxModelManifest('ltx-2.3-hq-a').map(m => `READY:${m.folder}/${m.filename}`).join('\n'), stderr:'', exitCode:0 })),
    getPodLogs: vi.fn(async (): Promise<import('./RunpodClientV2').RunpodPodLogEntry[]> => []),
  }
  const provision = vi.fn(async (_input: Parameters<typeof import('../../aiStudio/Ltx23PodProvisioningService').inspectAndProvisionLtxPod>[0]) => ({ ok:true, message:'ready' }))
  const createComfy = vi.fn((_url: string) => ({systemStatsRaw:async()=>({})}) as ComfyClient)
  const builtIn = getBuiltInComfyWorkflow('ltx-2.3-hq-a')
  const setup: ComfyBatchSetup = {baseUrl:'', workflow:builtIn.workflow, mapping:builtIn.mapping, queueSize:5, trimToAudio:false, managedRunpod:{preset:'ltx-2.3-hq-a'}}
  const service = new LipsyncRunpodAutoService({
    getConfig:()=>config, getApiKey:()=> 'test-key', getHfToken:()=>'', canStoreAuth:()=>true,
    readLeases:()=>leases, writeLeases: l=>{leases=l}, createClient:()=>rp as never,
    createComfy, provision:provision as never, wait:async()=>{},
  })
  return {service, config, rp, provision, createComfy, setup, remote, leases:()=>leases, prepare:(id='a')=>service.prepare(id,setup,new AbortController().signal,()=>{})}
}

describe('GPU automática do LipSync (RunPod simulado)', () => {
  it('busca outra placa/datacenter quando a primeira perde disponibilidade, usando só disco local', async () => {
    const f=fixture()
    f.rp.createPod.mockRejectedValueOnce(new RunpodApiError('No GPUs available',400))
    const a=await f.prepare()
    expect(f.rp.createPod).toHaveBeenCalledTimes(2)
    const body=f.rp.createPod.mock.calls[1]![0]
    const diskPlan = calculateRequiredPodDiskPlan(getVerifiedLtxModelManifest('ltx-2.3-hq-a'))
    expect(body.disk).toBe(diskPlan.containerDiskGb)
    expect(body.mounts).toEqual({persistent:{size:diskPlan.workspaceVolumeGb,path:'/workspace'}})
    expect(f.rp.listGlobalVolumes).not.toHaveBeenCalled()
    expect(body.gpu.id).not.toContain('4090')
    expect(body.stopAt).toBeTruthy()
    expect(a.baseUrl).toContain('pod-1')
    expect(f.provision).toHaveBeenCalledExactlyOnceWith(expect.not.objectContaining({globalVolumeId:expect.anything()}))
    expect(f.provision.mock.calls[0]?.[0]).not.toHaveProperty('globalVolumeMountPath')
    expect(f.provision.mock.calls[0]?.[0]).not.toHaveProperty('networkVolumeId')
    expect(f.leases()[0]?.state).toBe('active')
    expect(await f.service.release('a')).toBe(true)
    expect(f.rp.terminatePod).toHaveBeenCalledWith('pod-1')
    expect(f.leases()).toHaveLength(0)
  })
  it('faz contratação exclusiva para dois projetos e respeita o teto agregado e a quantidade', async () => {
    const f=fixture()
    f.config.runpodMaxConcurrentPods=2
    const [a,b]=await Promise.all([f.prepare('a'),f.prepare('b')])
    expect(a.baseUrl).not.toBe(b.baseUrl)
    await expect(f.prepare('c')).rejects.toThrow('Limite de GPUs')
    expect(f.rp.createPod).toHaveBeenCalledTimes(2)
    await f.service.release('a'); await f.service.release('b')
  })
  it('não consulta volumes externos mesmo com configuração legada ou Network Volume ativo', async () => {
    const f=fixture()
    expect(f.config.runpodUseGlobalVolume).toBe(false)
    f.config.runpodUseGlobalVolume=true // Simula configuração antiga ainda em memória.
    f.config.runpodUseNetworkVolume=true
    f.config.runpodNetworkVolumeId='regional'
    f.config.runpodRequirePersistentModels=true
    expect((await f.prepare()).baseUrl).toContain('pod-1')
    expect(f.rp.listGlobalVolumes).not.toHaveBeenCalled()
    expect(f.rp.createPod.mock.calls[0]![0].mounts).not.toHaveProperty('global')
    expect(f.rp.createPod.mock.calls[0]![0].mounts).not.toHaveProperty('network')
    // A preparação não faz nenhuma sonda de montagem FUSE antes do provisionador.
    expect(f.rp.execPod).not.toHaveBeenCalled()
    expect(await f.service.release('a')).toBe(true)
  })
  it('não contrata quando o custo ativo esgota orçamento', async () => {
    const f=fixture()
    f.config.runpodMaxAggregateUsdPerHour=0.8
    f.remote.set('manual',{id:'manual',name:'manual',status:'RUNNING',cost:0.75})
    await expect(f.prepare()).rejects.toThrow('Orçamento')
    expect(f.rp.createPod).not.toHaveBeenCalled()
    expect(f.rp.terminatePod).not.toHaveBeenCalled()
  })
  it('bloqueia nova contratação após resposta ambígua, sem repetir POST', async () => {
    const f=fixture()
    f.rp.createPod.mockRejectedValueOnce(new Error('timeout após POST'))
    await expect(f.prepare()).rejects.toThrow('timeout')
    expect(f.leases()[0]?.state).toBe('uncertain')
    await expect(f.prepare('b')).rejects.toThrow('sem confirmação')
    expect(f.rp.createPod).toHaveBeenCalledTimes(1)
  })
  it('confirma custo real e encerra o Pod contratado se ultrapassar o teto', async () => {
    const f=fixture()
    const original=f.rp.getPod.getMockImplementation()!
    f.rp.getPod.mockImplementationOnce(async id => ({...await original(id),cost:1.1}))
    await expect(f.prepare()).rejects.toThrow('preço real')
    expect(f.rp.terminatePod).toHaveBeenCalledTimes(1)
    expect(f.leases()).toHaveLength(0)
  })
  it('detecta falha no armazenamento local do host e troca de datacenter só após encerrar o primeiro Pod', async () => {
    const f=fixture()
    f.config.runpodMaxConcurrentPods=1
    const get=f.rp.getPod.getMockImplementation()!
    f.rp.getPod.mockImplementationOnce(async id => ({...await get(id),status:'STARTING'}))
    f.rp.getPodLogs.mockResolvedValueOnce([{line:'error creating container: ContainerCreate: failed to mount volumes:'},{line:'not available on this machine'}])
    const a=await f.prepare()
    expect(a.baseUrl).toContain('pod-2')
    expect(f.rp.terminatePod).toHaveBeenCalledExactlyOnceWith('pod-1')
    expect(f.rp.terminatePod.mock.invocationCallOrder[0]).toBeLessThan(f.rp.createPod.mock.invocationCallOrder[1]!)
    expect(f.rp.createPod.mock.calls[0]![0].dataCenterIds).not.toEqual(f.rp.createPod.mock.calls[1]![0].dataCenterIds)
    expect(f.rp.createPod.mock.calls[0]![0].mounts).toEqual(f.rp.createPod.mock.calls[1]![0].mounts)
    expect(f.provision).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({podId:'pod-2'}))
    expect([...f.remote.keys()]).toEqual(['pod-2'])
    await f.service.release('a')
  })
  it('recupera um Pod que a API já marca ERROR durante o boot', async () => {
    const f=fixture()
    const get=f.rp.getPod.getMockImplementation()!
    f.rp.getPod.mockImplementationOnce(async id => ({...await get(id),status:'ERROR'}))
    expect((await f.prepare()).baseUrl).toContain('pod-2')
    expect(f.rp.terminatePod).toHaveBeenCalledExactlyOnceWith('pod-1')
    await f.service.release('a')
  })
  it('detecta erro de pull Docker TLS bad record MAC enquanto o Pod ainda consta STARTING e busca outro host', async () => {
    const f=fixture()
    const get=f.rp.getPod.getMockImplementation()!
    f.rp.getPod.mockImplementationOnce(async id => ({...await get(id),status:'STARTING'}))
    f.rp.getPodLogs.mockResolvedValueOnce([]).mockResolvedValueOnce([{line:'error creating container: failed to pull image: local error: tls:'},{line:'bad record MAC'}])
    expect((await f.prepare()).baseUrl).toContain('pod-2')
    expect(f.rp.terminatePod).toHaveBeenCalledExactlyOnceWith('pod-1')
    expect(f.rp.terminatePod.mock.invocationCallOrder[0]).toBeLessThan(f.rp.createPod.mock.invocationCallOrder[1]!)
    expect(f.rp.createPod.mock.calls[0]![0].image).toBe(f.rp.createPod.mock.calls[1]![0].image)
    expect(f.rp.createPod.mock.calls[0]![0].mounts).toEqual(f.rp.createPod.mock.calls[1]![0].mounts)
    expect(f.provision).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({podId:'pod-2'}))
    await f.service.release('a')
  })
  it('não repete contratação por imagem inexistente ou autenticação do registry', async () => {
    const f=fixture()
    const get=f.rp.getPod.getMockImplementation()!
    f.rp.getPod.mockImplementationOnce(async id => ({...await get(id),status:'ERROR'}))
    f.rp.getPodLogs.mockResolvedValueOnce([{line:'failed to pull image: manifest unknown'}])
    await expect(f.prepare()).rejects.toThrow('imagem Docker oficial')
    expect(f.rp.createPod).toHaveBeenCalledTimes(1)
    expect(f.rp.terminatePod).toHaveBeenCalledExactlyOnceWith('pod-1')
  })
  it('recupera status RUNNING sem container ComfyUI saudável mesmo se os logs não expõem a falha', async () => {
    const f=fixture()
    f.createComfy.mockImplementation(url => ({systemStatsRaw:async()=>{if(url.includes('pod-1'))throw new Error('proxy indisponível');return {}}}) as ComfyClient)
    expect((await f.prepare()).baseUrl).toContain('pod-2')
    expect(f.rp.terminatePod).toHaveBeenCalledExactlyOnceWith('pod-1')
    expect(f.provision).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({podId:'pod-2'}))
    await f.service.release('a')
  })
  it('recupera uma partida que permanece em STARTING até o timeout', async () => {
    const f=fixture()
    const get=f.rp.getPod.getMockImplementation()!
    f.rp.getPod.mockImplementation(async id => ({...await get(id), ...(id==='pod-1'?{status:'STARTING'}:{})}))
    expect((await f.prepare()).baseUrl).toContain('pod-2')
    expect(f.rp.createPod).toHaveBeenCalledTimes(2)
    expect(f.provision).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({podId:'pod-2'}))
    await f.service.release('a')
  })
  it('rejeita montagem externa inesperada devolvida pelo provedor antes de provisionar modelos', async () => {
    const f=fixture()
    const get=f.rp.getPod.getMockImplementation()!
    f.rp.getPod.mockImplementationOnce(async id => ({...await get(id),mounts:{global:[{volumeId:'inesperado',path:'/workspace-global'}]}}))
    expect((await f.prepare()).baseUrl).toContain('pod-2')
    expect(f.provision).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({podId:'pod-2'}))
    expect(f.rp.terminatePod).toHaveBeenCalledExactlyOnceWith('pod-1')
    await f.service.release('a')
  })
  it('não contrata outra GPU se não consegue confirmar a identidade e o encerramento da anterior', async () => {
    const f=fixture()
    const get=f.rp.getPod.getMockImplementation()!
    f.rp.getPod.mockImplementationOnce(async id => ({...await get(id),status:'ERROR'}))
      .mockImplementationOnce(async id => ({...await get(id),name:'outro-pod'}))
    await expect(f.prepare()).rejects.toThrow('encerramento do Pod não foi confirmado')
    expect(f.rp.createPod).toHaveBeenCalledTimes(1)
    expect(f.rp.terminatePod).not.toHaveBeenCalled()
    expect(f.leases()[0]?.state).toBe('cleanup')
    expect(f.provision).not.toHaveBeenCalled()
    await f.service.release('a')
  })
  it('limita a três partidas pagas que falham, sempre sem volumes externos', async () => {
    const f=fixture()
    const get=f.rp.getPod.getMockImplementation()!
    f.rp.getPod.mockImplementation(async id => ({...await get(id),status:'ERROR'}))
    await expect(f.prepare()).rejects.toThrow('Limite de três tentativas')
    expect(f.rp.createPod).toHaveBeenCalledTimes(3)
    expect(f.rp.terminatePod).toHaveBeenCalledTimes(3)
    expect(f.rp.createPod.mock.calls.every(([req])=>Boolean(req.mounts?.persistent) && !req.mounts?.global && !req.mounts?.network)).toBe(true)
    expect(f.leases()).toHaveLength(0)
    expect(f.remote.size).toBe(0)
    expect(f.provision).not.toHaveBeenCalled()
  })
  it('não tenta outra GPU se a falha foi no provisionamento dos modelos após a partida', async () => {
    const f=fixture()
    f.provision.mockResolvedValueOnce({ok:false,message:'modelo inválido'})
    await expect(f.prepare()).rejects.toThrow('modelo inválido')
    expect(f.rp.createPod).toHaveBeenCalledTimes(1)
    expect(f.rp.terminatePod).toHaveBeenCalledExactlyOnceWith('pod-1')
  })
  it('respeita cancelamento durante a recuperação sem contratar substituta', async () => {
    const f=fixture()
    const controller=new AbortController()
    const get=f.rp.getPod.getMockImplementation()!
    const terminate=f.rp.terminatePod.getMockImplementation()!
    f.rp.getPod.mockImplementationOnce(async id => ({...await get(id),status:'ERROR'}))
    f.rp.terminatePod.mockImplementationOnce(async id => {controller.abort(); return terminate(id)})
    await expect(f.service.prepare('a',f.setup,controller.signal,()=>{})).rejects.toThrow()
    expect(f.rp.createPod).toHaveBeenCalledTimes(1)
    expect(f.leases()).toHaveLength(0)
  })
  it('não permite que a descoberta manual se aproprie de GPU exclusiva',()=>{
    expect(pickRunpodComfyPod([{id:'auto',name:'atlas-lipsync-auto-x',status:'RUNNING',ports:['8188/http']}])).toBeNull()
  })

  it('insiste em apagar a GPU quando a RunPod não confirma na primeira vez', async () => {
    const f=fixture()
    await f.prepare()
    vi.useFakeTimers()
    try {
      f.rp.terminatePod.mockRejectedValue(new Error('fetch failed'))
      f.rp.getPod.mockRejectedValue(new Error('fetch failed'))
      await expect(f.service.release('a').then(ok=>{ if(!ok) throw new Error('sem confirmação') })).rejects.toThrow()
      expect(f.leases()).toHaveLength(1)
      f.rp.terminatePod.mockImplementation(async (id:string)=>{ const pod=f.remote.get(id)!; f.remote.delete(id); return {...pod,status:'TERMINATED'} })
      f.rp.getPod.mockImplementation(async (id:string)=>{ const pod=f.remote.get(id); if(!pod) throw new RunpodApiError('404',404); return pod })
      await vi.advanceTimersByTimeAsync(61_000)
      expect(f.remote.size).toBe(0)
      expect(f.leases()).toHaveLength(0)
    } finally { vi.useRealTimers() }
  })
})
