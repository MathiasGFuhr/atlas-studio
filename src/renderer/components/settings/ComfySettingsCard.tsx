import { ComfyModelSyncCard } from './ComfyModelSyncCard'
import { useCallback, useEffect, useState } from 'react'
import { Clapperboard, Copy, FileJson, HardDrive, PlugZap, Save, ShieldCheck } from 'lucide-react'
import type {
  ComfyBuiltInPreset,
  ComfyConfig,
  ComfyConnectionInfo,
  ComfyCredentialsValidationReport,
  IntegrationCredentialStatus,
} from '@shared/comfy'
import {
  COMFY_BUILT_IN_PRESETS,
  COMFY_DURATION_PADDING_MAX,
  COMFY_QUEUE_SIZE_MAX,
  COMFY_WORKFLOW_PRESET_LABELS,
  DEFAULT_COMFY_CONFIG,
  INTEGRATION_CREDENTIAL_STATUS_LABELS,
  normalizeRunpodConcurrentPods, normalizeRunpodAggregateUsd, runpodAutomaticSlotLimit,
} from '@shared/comfy'
import { buildLtx23RunpodStartCommand } from '@shared/ltx25Provisioning'
import {
  clampRunpodMaxUsdPerHour,
  type RunpodSelectionStrategy,
} from '@shared/runpodGpuSelection'
import { Button } from '../Button'
import { Card } from '../Card'
import { Input } from '../Input'
import { RunpodGpuSelectionPanel } from './RunpodGpuSelectionPanel'
import { SettingsTabs, SettingsTabPanel } from './SettingsTabs'
import { getAtlasApi } from '../../lib/api'
import { useToast } from '../Toast'
import { useComfyQueue } from '../../hooks/useComfyQueue'
import { cn } from '../../lib/utils'

function credentialBadgeClass(status: IntegrationCredentialStatus): string {
  switch (status) {
    case 'connected_authorized':
      return 'border-success/35 bg-success-subtle text-success'
    case 'license_pending':
    case 'insufficient_permissions':
      return 'border-caution/35 bg-caution-subtle text-caution'
    case 'invalid_token':
    case 'service_unavailable':
      return 'border-danger/35 bg-danger-subtle text-danger'
    default:
      return 'border-border-soft bg-elevated text-muted'
  }
}

const RUNPOD_SECTIONS = [
  { id: 'connection', label: 'Conexão' }, { id: 'automation', label: 'Automação' },
  { id: 'gpus', label: 'GPUs e custos' }, { id: 'storage', label: 'Modelos e armazenamento' },
  { id: 'generation', label: 'Geração' },
] as const

export function ComfySettingsCard() {
  const api = getAtlasApi()
  const { push, pushError } = useToast()
  const queue = useComfyQueue()
  const [section, setSection] = useState<typeof RUNPOD_SECTIONS[number]['id']>('connection')
  const [maxPods, setMaxPods] = useState('3')
  const [aggregateUsd, setAggregateUsd] = useState('3.33')
  const [requirePersistent, setRequirePersistent] = useState(false)
  const [confirmLibrary, setConfirmLibrary] = useState(false)
  const [libraryBusy, setLibraryBusy] = useState(false)
  const [libraryStatus, setLibraryStatus] = useState('')
  const [config, setConfig] = useState<ComfyConfig>(DEFAULT_COMFY_CONFIG)
  const [baseUrl, setBaseUrl] = useState('')
  const [queueSize, setQueueSize] = useState(String(DEFAULT_COMFY_CONFIG.queueSize))
  const [padding, setPadding] = useState(String(DEFAULT_COMFY_CONFIG.durationPadding))
  const [trimToAudio, setTrimToAudio] = useState(DEFAULT_COMFY_CONFIG.trimToAudio)
  const [useNetworkVolume, setUseNetworkVolume] = useState(DEFAULT_COMFY_CONFIG.runpodUseNetworkVolume)
  const [networkVolumeName, setNetworkVolumeName] = useState(DEFAULT_COMFY_CONFIG.runpodNetworkVolumeName)
  const [networkVolumeId, setNetworkVolumeId] = useState(DEFAULT_COMFY_CONFIG.runpodNetworkVolumeId ?? '')
  const [useGlobalVolume, setUseGlobalVolume] = useState(DEFAULT_COMFY_CONFIG.runpodUseGlobalVolume)
  const [globalVolumeName, setGlobalVolumeName] = useState(DEFAULT_COMFY_CONFIG.runpodGlobalVolumeName)
  const [globalVolumeId, setGlobalVolumeId] = useState(DEFAULT_COMFY_CONFIG.runpodGlobalVolumeId ?? '')
  const [maxUsdPerHour, setMaxUsdPerHour] = useState(String(DEFAULT_COMFY_CONFIG.runpodMaxUsdPerHour))
  const [selectionStrategy, setSelectionStrategy] = useState<RunpodSelectionStrategy>(
    DEFAULT_COMFY_CONFIG.runpodSelectionStrategy,
  )
  const [connection, setConnection] = useState<ComfyConnectionInfo | null>(null)
  const [credStatus, setCredStatus] = useState<ComfyCredentialsValidationReport | null>(null)
  const [validatingCreds, setValidatingCreds] = useState(false)
  const [runpodApiKey, setRunpodApiKey] = useState('')
  const [comfyAuthToken, setComfyAuthToken] = useState('')
  const [hfToken, setHfToken] = useState('')
  const [busy, setBusy] = useState(false)

  function apply(next: ComfyConfig) {
    setConfig(next)
    setBaseUrl(next.baseUrl)
    setQueueSize(String(next.queueSize))
    setPadding(String(next.durationPadding))
    setTrimToAudio(next.trimToAudio)
    setUseNetworkVolume(next.runpodUseNetworkVolume)
    setNetworkVolumeName(next.runpodNetworkVolumeName)
    setNetworkVolumeId(next.runpodNetworkVolumeId ?? '')
    setUseGlobalVolume(next.runpodUseGlobalVolume)
    setGlobalVolumeName(next.runpodGlobalVolumeName)
    setGlobalVolumeId(next.runpodGlobalVolumeId ?? '')
    setMaxUsdPerHour(String(next.runpodMaxUsdPerHour))
    setSelectionStrategy(next.runpodSelectionStrategy)
    setMaxPods(String(normalizeRunpodConcurrentPods(next.runpodMaxConcurrentPods)))
    setAggregateUsd(String(normalizeRunpodAggregateUsd(next.runpodMaxAggregateUsdPerHour)))
    setRequirePersistent(Boolean(next.runpodRequirePersistentModels))
  }

  const refreshCredentials = useCallback(async () => {
    setValidatingCreds(true)
    try {
      const report = await api.comfy.validateCredentials()
      setCredStatus(report)
      return report
    } catch {
      return null
    } finally {
      setValidatingCreds(false)
    }
  }, [api])

  useEffect(() => {
    void api.comfy.getConfig().then((cfg) => {
      apply(cfg)
      if (cfg.hasRunpodApiKey || cfg.hasHfToken) {
        void refreshCredentials()
      }
    })
  }, [api, refreshCredentials])

  const parsedMaxUsdPerHour = clampRunpodMaxUsdPerHour(Number(maxUsdPerHour.replace(',', '.')))

  const dirty =
    baseUrl.trim() !== config.baseUrl ||
    Number(queueSize) !== config.queueSize ||
    Number(padding) !== config.durationPadding ||
    trimToAudio !== config.trimToAudio ||
    useNetworkVolume !== config.runpodUseNetworkVolume ||
    networkVolumeName.trim() !== config.runpodNetworkVolumeName ||
    networkVolumeId.trim() !== (config.runpodNetworkVolumeId ?? '') ||
    useGlobalVolume !== config.runpodUseGlobalVolume ||
    globalVolumeName.trim() !== config.runpodGlobalVolumeName ||
    globalVolumeId.trim() !== (config.runpodGlobalVolumeId ?? '') ||
    parsedMaxUsdPerHour !== config.runpodMaxUsdPerHour ||
    selectionStrategy !== config.runpodSelectionStrategy ||
    normalizeRunpodConcurrentPods(maxPods) !== normalizeRunpodConcurrentPods(config.runpodMaxConcurrentPods) ||
    normalizeRunpodAggregateUsd(aggregateUsd.replace(',', '.')) !== normalizeRunpodAggregateUsd(config.runpodMaxAggregateUsdPerHour) ||
    requirePersistent !== Boolean(config.runpodRequirePersistentModels)

  async function save(): Promise<ComfyConfig | null> {
    try {
      const next = await api.comfy.saveConfig({
        baseUrl,
        queueSize: Number(queueSize),
        durationPadding: Number(padding),
        trimToAudio,
        runpodUseNetworkVolume: useNetworkVolume,
        runpodNetworkVolumeName: networkVolumeName.trim() || DEFAULT_COMFY_CONFIG.runpodNetworkVolumeName,
        runpodNetworkVolumeId: networkVolumeId.trim(),
        runpodUseGlobalVolume: useGlobalVolume,
        runpodGlobalVolumeName: globalVolumeName.trim() || DEFAULT_COMFY_CONFIG.runpodGlobalVolumeName,
        runpodGlobalVolumeId: globalVolumeId.trim(),
        runpodMaxUsdPerHour: parsedMaxUsdPerHour,
        runpodSelectionStrategy: selectionStrategy,
        runpodMaxConcurrentPods: normalizeRunpodConcurrentPods(maxPods),
        runpodMaxAggregateUsdPerHour: normalizeRunpodAggregateUsd(aggregateUsd.replace(',', '.')),
        runpodRequirePersistentModels: requirePersistent,
        ...(runpodApiKey.trim() ? { runpodApiKey: runpodApiKey.trim() } : {}),
        ...(comfyAuthToken.trim() ? { comfyAuthToken: comfyAuthToken.trim() } : {}),
        ...(hfToken.trim() ? { hfToken: hfToken.trim() } : {}),
      })
      setRunpodApiKey('')
      setComfyAuthToken('')
      setHfToken('')
      apply(next)
      queue.setConfig(next)
      // Validação gratuita e automática de RunPod + Hugging Face (5/5 modelos públicos LTX-2.3) ao salvar
      void refreshCredentials()
      return next
    } catch (error) {
      pushError(error, 'Não foi possível salvar a configuração do ComfyUI.')
      return null
    }
  }

  async function clearComfyAuth() {
    setBusy(true)
    try {
      const next = await api.comfy.saveConfig({ comfyAuthToken: '' })
      setComfyAuthToken('')
      apply(next)
      queue.setConfig(next)
      push('Voltou para a senha padrão do ComfyUI.', 'success')
    } catch (error) {
      pushError(error, 'Não foi possível remover a senha/token do ComfyUI.')
    } finally {
      setBusy(false)
    }
  }

  async function testConnection() {
    setBusy(true)
    setConnection(null)
    try {
      const saved =
        dirty || runpodApiKey.trim() || comfyAuthToken.trim() || hfToken.trim() ? await save() : config
      if (!saved) return
      setConnection(await api.comfy.testConnection(saved.baseUrl))
    } finally {
      setBusy(false)
    }
  }

  async function setupLibrary() {
    setLibraryBusy(true)
    try {
      const saved = await save()
      if (!saved) return
      const result = await api.comfy.setupGlobalModelLibrary({ name: saved.runpodGlobalVolumeName, volumeId: saved.runpodGlobalVolumeId, acceptStorageCost: true })
      apply(result.config)
      queue.setConfig(result.config)
      setLibraryStatus(result.created ? 'Biblioteca criada; os modelos serão preenchidos na primeira geração autorizada.' : 'Biblioteca encontrada e vinculada. O Atlas verificará os modelos no próximo Pod.')
      setConfirmLibrary(false)
    } catch (error) {
      pushError(error, 'Não foi possível configurar a biblioteca RunPod.')
    } finally { setLibraryBusy(false) }
  }

  async function selectPreset(preset: ComfyBuiltInPreset) {
    if (config.workflowPreset === preset) return
    setBusy(true)
    try {
      const next = await api.comfy.saveConfig({ workflowPreset: preset })
      apply(next)
      queue.setConfig(next)
      push(`Workflow ${COMFY_WORKFLOW_PRESET_LABELS[preset]} selecionado.`, 'success')
    } catch (error) {
      pushError(error, 'Não foi possível trocar o workflow.')
    } finally {
      setBusy(false)
    }
  }

  async function importWorkflow() {
    setBusy(true)
    try {
      const next = await api.comfy.importWorkflow()
      if (!next) return
      apply(next)
      queue.setConfig(next)
      push(`Workflow ${next.workflowName} importado.`, 'success')
    } catch (error) {
      pushError(error, 'Não foi possível importar o workflow.')
    } finally {
      setBusy(false)
    }
  }

  const mapping = config.workflowMapping
  const durationSummary = mapping
    ? [mapping.durationNode, ...(mapping.extraDurationNodes ?? [])].join(' + ')
    : ''

  return (
    <Card id="comfy">
      <div className="mb-4 flex items-center gap-2">
        <Clapperboard className="h-4 w-4 text-muted" />
        <h3 className="text-sm font-semibold text-ivory">ComfyUI (RunPod)</h3>
      </div>

      <div className="space-y-4">
        <SettingsTabs id="runpod-settings" variant="compact" label="Configurações do RunPod" items={RUNPOD_SECTIONS} selected={section} onSelect={setSection} />
        <SettingsTabPanel group="runpod-settings" id="connection" active={section === 'connection'}>
          <div className="space-y-4">
        <Input
          label="Chave da API do RunPod"
          type="password"
          value={runpodApiKey}
          onChange={(event) => setRunpodApiKey(event.target.value)}
          placeholder={
            config.hasRunpodApiKey ? 'Chave salva — cole outra para trocar' : 'Cole uma vez; a URL passa a ser puxada sozinha'
          }
          autoComplete="off"
          spellCheck={false}
        />
        <Input
          label="URL do ComfyUI"
          value={baseUrl}
          onChange={(event) => setBaseUrl(event.target.value)}
          placeholder="https://<id-do-pod>-8188.proxy.runpod.net"
          spellCheck={false}
        />
        <div className="space-y-1.5">
          <div className="flex items-end gap-2">
            <div className="min-w-0 flex-1">
              <Input
                label="Senha ou Token do ComfyUI (opcional)"
                type="password"
                value={comfyAuthToken}
                onChange={(event) => setComfyAuthToken(event.target.value)}
                placeholder={
                  config.hasComfyAuth
                    ? 'Senha personalizada salva — cole outra para trocar'
                    : 'Padrão automático já ativo (admin:comfyui_password)'
                }
                autoComplete="off"
                spellCheck={false}
              />
            </div>
            {config.hasComfyAuth ? (
              <Button
                variant="secondary"
                className="h-10 shrink-0 px-3 text-xs"
                disabled={busy}
                onClick={() => void clearComfyAuth()}
              >
                Usar padrão
              </Button>
            ) : null}
          </div>
          <p className="text-xs leading-relaxed text-muted-2">
            O Atlas já autentica sozinho com <span className="font-mono">admin:comfyui_password</span> (padrão dos
            templates ComfyUI LTX-2.3) e também funciona em Pods sem senha. Só preencha se usar outro template com senha diferente.
          </p>
        </div>
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-[14rem] flex-1">
              <Input
                label="Token Hugging Face (HF_TOKEN — opcional para LTX-2.3)"
                type="password"
                value={hfToken}
                onChange={(event) => setHfToken(event.target.value)}
                placeholder={
                  config.hasHfToken
                    ? 'Token HF salvo — opcional (cole outro para trocar)'
                    : 'Opcional: os 5 modelos LTX-2.3 são públicos e não exigem HF_TOKEN'
                }
                autoComplete="off"
                spellCheck={false}
              />
            </div>
            <Button
              variant="secondary"
              className="h-10 shrink-0 px-3 text-xs"
              icon={<Copy className="h-3.5 w-3.5" />}
              disabled={busy}
              title="Copia o Container Start Command para baixar os 5 modelos públicos LTX-2.3 automaticamente no boot do Template RunPod"
              onClick={() => {
                void api.system.copyText(buildLtx23RunpodStartCommand()).then(() => {
                  push('Start Command de auto-download LTX-2.3 copiado.', 'success')
                })
              }}
            >
              Copiar Start Command
            </Button>
          </div>
          <p className="text-xs leading-relaxed text-muted-2">
            Todos os 5 modelos oficiais do LTX-2.3 (compartilhados por <strong>LTX-2.3 HQ-A</strong> e <strong>LTX-2.3 Original</strong>)
            são públicos. Ao clicar em <strong>Gerar no Comfy</strong> o Atlas verifica se falta algum modelo
            no Pod e inicia o download automaticamente. Opcionalmente, você pode colar o <strong>Start Command</strong> no Template RunPod.
          </p>
        </div>

        {/* Status real e gratuito das integrações RunPod e Hugging Face (sem criar Pods nem gastar créditos) */}
        <div className="space-y-2.5 rounded-xl border border-border-soft bg-surface p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-success" />
              <p className="text-xs font-semibold text-ivory">
                Validação automática das credenciais (sem criar Pods ou consumir créditos)
              </p>
            </div>
            <Button
              variant="secondary"
              className="h-8 px-2.5 py-0 text-xs"
              disabled={busy || validatingCreds}
              onClick={() => void refreshCredentials()}
            >
              {validatingCreds ? 'Validando…' : 'Validar credenciais'}
            </Button>
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            <div className="rounded-lg border border-border-soft bg-card p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-ivory">RunPod API</span>
                <span
                  className={cn(
                    'rounded-full border px-2 py-0.5 text-xs font-semibold',
                    credentialBadgeClass(credStatus?.runpod.status ?? (config.hasRunpodApiKey ? 'service_unavailable' : 'not_configured')),
                  )}
                >
                  {validatingCreds && !credStatus
                    ? 'Verificando…'
                    : credStatus?.runpod.statusLabel ??
                      INTEGRATION_CREDENTIAL_STATUS_LABELS[config.hasRunpodApiKey ? 'not_configured' : 'not_configured']}
                </span>
              </div>
              <p className="mt-1 text-xs leading-snug text-muted-2">
                {credStatus?.runpod.message ??
                  (config.hasRunpodApiKey
                    ? 'Clique em "Validar credenciais" ou "Salvar" para verificar a chave RunPod.'
                    : 'Nenhuma chave RunPod salva.')}
              </p>
            </div>

            <div className="rounded-lg border border-border-soft bg-card p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-ivory">
                  Hugging Face (LTX-2.3
                  {credStatus?.huggingFace.modelsCheckedCount
                    ? ` · ${credStatus.huggingFace.modelsAuthorizedCount}/${credStatus.huggingFace.modelsCheckedCount}`
                    : ''}
                  )
                </span>
                <span
                  className={cn(
                    'rounded-full border px-2 py-0.5 text-xs font-semibold',
                    credentialBadgeClass(credStatus?.huggingFace.status ?? 'not_configured'),
                  )}
                >
                  {validatingCreds && !credStatus
                    ? 'Verificando…'
                    : credStatus?.huggingFace.statusLabel ?? INTEGRATION_CREDENTIAL_STATUS_LABELS.not_configured}
                </span>
              </div>
              <p className="mt-1 text-xs leading-snug text-muted-2">
                {credStatus?.huggingFace.message ??
                  'Clique em "Validar credenciais" ou "Salvar" para conferir os 5 modelos públicos LTX-2.3 (HF_TOKEN opcional).'}
              </p>
            </div>
          </div>
        </div>

          </div>
        </SettingsTabPanel>
        <SettingsTabPanel group="runpod-settings" id="automation" active={section === 'automation'}>
          <div className="space-y-4">
            <div className="rounded-lg border border-border-soft p-4">
              <p className="text-sm font-semibold text-text">Proteção das GPUs automáticas</p>
              <p className="mt-2 text-sm text-muted">O Atlas programa o desligamento remoto dos Pods gerenciados em até 30 minutos, renovando o prazo enquanto houver execução autorizada. O limite absoluto de orçamento e duração permanece ativo. Pods já ligados manualmente não são desligados por esta regra.</p>
              <p className="mt-2 text-xs text-muted">Após a geração, os Pods temporários são encerrados somente com confirmação do provedor; falhas de comunicação ficam pendentes de verificação.</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Input label="Máximo de projetos com GPU automática" type="number" min={1} max={10} value={maxPods} onChange={event => setMaxPods(event.target.value)} />
              <Input label="Limite combinado (US$/hora)" type="number" min={0.1} max={11.1} step={0.01} value={aggregateUsd} onChange={event => setAggregateUsd(event.target.value)} />
            </div>
            <p className="text-xs text-muted">Capacidade reservada: {runpodAutomaticSlotLimit({runpodMaxConcurrentPods: normalizeRunpodConcurrentPods(maxPods),runpodMaxAggregateUsdPerHour: normalizeRunpodAggregateUsd(aggregateUsd.replace(',', '.')),runpodMaxUsdPerHour: parsedMaxUsdPerHour})} GPU(s), considerando o teto por GPU. Aplica-se às novas produções automáticas, sem interromper jobs existentes.</p>
          </div>
        </SettingsTabPanel>
        <SettingsTabPanel group="runpod-settings" id="storage" active={section === 'storage'}>
          <div className="space-y-4">
          <ComfyModelSyncCard apiKeyConfigured={config.hasRunpodApiKey} onUseVolume={volume => {
            setUseNetworkVolume(true); setUseGlobalVolume(false); setNetworkVolumeId(volume.id); setNetworkVolumeName(volume.name); setRequirePersistent(true)
          }} />
        {/* Armazenamento do RunPod automático: Global Volume (padrão) ou Network Volume regional */}
        <div className="space-y-3 rounded-xl border border-border-soft bg-surface p-3.5">
          <div className="flex items-center gap-1.5">
            <HardDrive className="h-3.5 w-3.5 text-muted" />
            <p className="text-xs font-semibold text-ivory">Armazenamento automatizado LTX-2.3 (RunPod)</p>
          </div>
          <label className="flex cursor-pointer items-start gap-2 text-xs text-text">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 shrink-0 accent-accent"
              checked={useGlobalVolume}
              onChange={(event) => setUseGlobalVolume(event.target.checked)}
            />
            <span>
              Utilizar Global Volume da RunPod para reutilizar os modelos LTX-2.3 (recomendado · franquia de 100 GB por conta)
              <span className="mt-0.5 block text-xs font-normal leading-relaxed text-muted-2">
                Ligado por padrão: detecta automaticamente o volume global (ex.: AtlasStudio-LTX23-Global), monta em
                /workspace-global como cache frio e copia os 5 modelos .safetensors (~43 GB) uma única vez para o SSD
                local NVMe do Pod (sem leitura direta por FUSE) em qualquer datacenter com GPUs ≥ 48 GB + FP8 ou RTX PRO 4500 SE.
              </span>
            </span>
          </label>
          {useGlobalVolume ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <Input
                label="Nome do Global Volume (RunPod)"
                value={globalVolumeName}
                onChange={(event) => setGlobalVolumeName(event.target.value)}
                placeholder="AtlasStudio-LTX23-Global"
                spellCheck={false}
              />
              <Input
                label="ID do Global Volume (opcional — auto pelo nome)"
                value={globalVolumeId}
                onChange={(event) => setGlobalVolumeId(event.target.value)}
                placeholder="Auto pelo nome se vazio"
                spellCheck={false}
              />
            </div>
          ) : null}

          <label className="flex cursor-pointer items-start gap-2 border-t border-border-soft pt-2.5 text-xs text-text">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 shrink-0 accent-accent"
              checked={useNetworkVolume}
              onChange={(event) => setUseNetworkVolume(event.target.checked)}
            />
            <span>
              Utilizar Network Volume regional fixo nas execuções do AI Studio (opcional)
              <span className="mt-0.5 block text-xs font-normal leading-relaxed text-muted-2">
                Desligado por padrão: fixa o Pod no datacenter específico do Network Volume configurado (com custo
                mensal por GB). Se desligado, o Atlas usa Global Volume (quando existente) ou disco local efêmero em
                qualquer datacenter disponível.
              </span>
            </span>
          </label>
          {useNetworkVolume ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <Input
                label="Nome do Network Volume persistente"
                value={networkVolumeName}
                onChange={(event) => setNetworkVolumeName(event.target.value)}
                placeholder="AtlasStudio-LTX23"
                spellCheck={false}
              />
              <Input
                label="ID do Network Volume (opcional — vínculo exato)"
                value={networkVolumeId}
                onChange={(event) => setNetworkVolumeId(event.target.value)}
                placeholder="Ex.: c05obl06ss (auto pelo nome se vazio)"
                spellCheck={false}
              />
            </div>
          ) : null}
        </div>

          <div className="rounded-lg border border-border-soft p-4 space-y-3">
            <label className="flex items-start gap-2 text-sm text-text">
              <input type="checkbox" checked={requirePersistent} onChange={event => setRequirePersistent(event.target.checked)} className="mt-1 accent-accent" />
              <span>Exigir biblioteca persistente<span className="block text-xs text-muted">Impede que produções automáticas contratem GPUs com disco temporário se o volume não estiver disponível.</span></span>
            </label>
            <Button variant="secondary" disabled={!useGlobalVolume || (!config.hasRunpodApiKey && !runpodApiKey.trim()) || libraryBusy} onClick={() => setConfirmLibrary(!confirmLibrary)}>Vincular ou criar biblioteca global</Button>
            {confirmLibrary && <div className="space-y-2 rounded-lg border border-border-soft bg-bg p-3">
              <p className="text-sm text-muted">A RunPod oferece 100 GB de armazenamento global por conta; operações de acesso são cobradas. Criar o volume não contrata GPU nem baixa os modelos. O LipSync automático preenche os modelos ausentes na primeira execução. O Atlas tentará reutilizar o volume existente primeiro.</p>
              <div className="flex gap-2"><Button disabled={libraryBusy} onClick={() => void setupLibrary()}>{libraryBusy ? 'Verificando…' : 'Confirmar biblioteca'}</Button><Button variant="secondary" disabled={libraryBusy} onClick={() => setConfirmLibrary(false)}>Cancelar</Button></div>
            </div>}
            {libraryStatus && <p role="status" className="text-sm text-success">{libraryStatus}</p>}
          </div>
          </div>
        </SettingsTabPanel>
        <SettingsTabPanel group="runpod-settings" id="gpus" active={section === 'gpus'}>
          <div className="space-y-4">
        {/* Seleção Inteligente de GPU RunPod (teto ≤ US$ 1,11/h, prioridades 1→2→3, progresso real) */}
        <RunpodGpuSelectionPanel
          mode="settings"
          workflowPreset={config.workflowPreset === 'ltx-2.3' ? 'ltx-2.3' : 'ltx-2.3-hq-a'}
          maxUsdPerHourValue={maxUsdPerHour}
          onMaxUsdPerHourChange={setMaxUsdPerHour}
          strategyValue={selectionStrategy}
          onStrategyChange={setSelectionStrategy}
          useNetworkVolumeValue={useNetworkVolume}
          preferredStorageNameValue={networkVolumeName}
          useGlobalVolumeValue={useGlobalVolume}
          preferredGlobalVolumeNameValue={globalVolumeName}
        />

          </div>
        </SettingsTabPanel>
        <SettingsTabPanel group="runpod-settings" id="generation" active={section === 'generation'}>
          <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Input
            label="Cenas na fila"
            type="number"
            min={1}
            max={COMFY_QUEUE_SIZE_MAX}
            value={queueSize}
            onChange={(event) => setQueueSize(event.target.value)}
          />
          <Input
            label="Folga na duração (s)"
            type="number"
            min={0}
            max={COMFY_DURATION_PADDING_MAX}
            value={padding}
            onChange={(event) => setPadding(event.target.value)}
          />
        </div>
        <label className="flex cursor-pointer items-start gap-2 text-sm text-text">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 shrink-0 accent-accent"
            checked={trimToAudio}
            onChange={(event) => setTrimToAudio(event.target.checked)}
          />
          <span>
            Cortar o vídeo no tempo do áudio ao baixar
            <span className="mt-0.5 block text-xs font-normal text-muted-2">
              O Comfy continua recebendo a duração com folga. Ligado, o arquivo gravado fica no tempo
              exato da cena (28,9 s em vez de 29 s).
            </span>
          </span>
        </label>
        <p className="text-xs leading-relaxed text-muted-2">
          A chave fica em Settings → API Keys no site do RunPod e não muda quando o pod reinicia. Com ela, a
          aba Lipsync puxa sozinha o endereço <span className="font-mono">…-8188.proxy.runpod.net</span>. Com
          uma GPU, o ComfyUI renderiza 1 cena por vez. A duração enviada é a parte inteira do áudio mais a
          folga (21,4 s com folga 1 → 22), para nada ficar de fora.
        </p>

        <div className="rounded-xl border border-border-soft bg-surface p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-medium text-muted">Workflow LTX (imagem + áudio → vídeo)</p>
              <p className="truncate text-sm font-medium text-ivory">{config.workflowName || 'Nenhum selecionado'}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div
                role="group"
                aria-label="Versão do workflow LTX"
                className="inline-flex h-9 items-center gap-0.5 rounded-xl border border-border-soft bg-card p-1"
              >
                {COMFY_BUILT_IN_PRESETS.map((preset) => {
                  const active = config.workflowPreset === preset
                  return (
                    <button
                      key={preset}
                      type="button"
                      disabled={busy}
                      onClick={() => void selectPreset(preset)}
                      className={cn(
                        'h-7 rounded-lg px-2.5 text-xs font-semibold transition-colors disabled:opacity-50',
                        active ? 'bg-accent/15 text-accent' : 'text-muted hover:bg-hover hover:text-text',
                      )}
                    >
                      {COMFY_WORKFLOW_PRESET_LABELS[preset]}
                    </button>
                  )
                })}
              </div>
              <Button
                variant="secondary"
                className="h-9 px-3 py-0 text-xs"
                icon={<FileJson className="h-3.5 w-3.5" />}
                disabled={busy}
                onClick={() => void importWorkflow()}
              >
                Importar JSON
              </Button>
            </div>
          </div>
          {mapping ? (
            <ul className="mt-2 space-y-0.5 text-xs text-muted">
              <li>Imagem → nó {mapping.imageNode} · Áudio → nó {mapping.audioNode}</li>
              <li>Prompt → nó {mapping.promptNode} · Duração → nó {durationSummary}</li>
              <li>
                Vídeo → nó {mapping.saveNode} · {mapping.seedNodes.length} seed(s) por cena
                {mapping.enhanceNode ? ' · Prompt Enhance sempre desligado' : ''}
              </li>
            </ul>
          ) : (
            <p className="mt-2 text-xs text-muted-2">
              Selecione LTX-2.3 HQ-A ou LTX-2.3 Original acima, ou importe um JSON personalizado do ComfyUI.
            </p>
          )}
        </div>

          </div>
        </SettingsTabPanel>

        {connection ? (
          <p className={connection.ok ? 'text-xs text-success' : 'text-xs text-danger'}>
            {connection.ok
              ? [
                  connection.message,
                  connection.gpu,
                  connection.vramTotalGb ? `${connection.vramTotalGb} GB` : '',
                  connection.comfyVersion ? `ComfyUI ${connection.comfyVersion}` : '',
                ]
                  .filter(Boolean)
                  .join(' · ')
              : connection.message}
          </p>
        ) : null}

        <div className="flex justify-end gap-2">
          <Button
            variant="secondary"
            icon={<PlugZap className="h-4 w-4" />}
            disabled={busy || !baseUrl.trim()}
            onClick={() => void testConnection()}
          >
            Testar conexão
          </Button>
          <Button
            icon={<Save className="h-4 w-4" />}
            disabled={busy || (!dirty && !runpodApiKey.trim() && !comfyAuthToken.trim() && !hfToken.trim())}
            onClick={() => {
              void save().then((next) => {
                if (next) push('Configuração do ComfyUI salva.', 'success')
              })
            }}
          >
            Salvar
          </Button>
        </div>
      </div>
    </Card>
  )
}
