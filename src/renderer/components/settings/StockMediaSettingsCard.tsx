import { useCallback, useEffect, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  Film,
  FolderPlus,
  Globe,
  HardDrive,
  KeyRound,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react'
import type { StockSourceId } from '@shared/creativeEngine/stockAndResearch'
import type {
  StockApiProviderId,
  StockConnectionSample,
  StockConnectionState,
  StockConnectionTestResult,
  StockMediaSettingsSnapshot,
  StockProviderPublicSummary,
} from '@shared/creativeEngine/stockMediaConfig'
import { toUserFacingError } from '@shared/userFacingError'
import { getAtlasApi } from '../../lib/api'
import { cn } from '../../lib/utils'
import { Button } from '../Button'
import { Card } from '../Card'
import { Input } from '../Input'
import { ConfirmDialog } from '../Modal'
import { useToast } from '../Toast'

function connectionBadgeMeta(
  state: StockConnectionState | null,
  configured: boolean,
): { label: string; tone: string } {
  if (!state) {
    return configured
      ? { label: 'Chave salva · testar', tone: 'border-info/35 bg-info-subtle text-info' }
      : { label: 'Não configurado', tone: 'border-border-soft bg-input text-muted' }
  }
  switch (state) {
    case 'valid':
      return { label: 'Conectado', tone: 'border-accent/40 bg-accent-subtle text-accent' }
    case 'invalid_key':
      return { label: 'Credencial inválida', tone: 'border-danger/40 bg-danger-subtle text-danger' }
    case 'rate_limited':
      return { label: 'Limite atingido (429)', tone: 'border-warning/40 bg-warning-subtle text-warning' }
    case 'service_unavailable':
      return { label: 'Serviço indisponível', tone: 'border-warning/40 bg-warning-subtle text-warning' }
    case 'network_error':
      return { label: 'Falha de conexão', tone: 'border-danger/40 bg-danger-subtle text-danger' }
    case 'disabled':
      return { label: 'Desativado', tone: 'border-border-soft bg-input text-muted' }
    case 'not_configured':
    default:
      return { label: 'Não configurado', tone: 'border-border-soft bg-input text-muted' }
  }
}

function formatResetTime(iso: string | null): string | null {
  if (!iso) return null
  try {
    const dt = new Date(iso)
    if (Number.isNaN(dt.getTime())) return null
    return dt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
  } catch {
    return null
  }
}

function ProviderEmblem({ provider }: { provider: StockSourceId }) {
  if (provider === 'pexels') {
    return (
      <div
        aria-hidden="true"
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-accent/35 bg-accent-subtle text-accent"
      >
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none">
          <path
            d="M7 4h6.2a4.8 4.8 0 0 1 0 9.6H11v6.4H7V4Zm4 3.2v3.2h2.2a1.6 1.6 0 1 0 0-3.2H11Z"
            fill="currentColor"
          />
        </svg>
      </div>
    )
  }
  if (provider === 'pixabay') {
    return (
      <div
        aria-hidden="true"
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-info/35 bg-info-subtle text-info"
      >
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none">
          <rect x="4" y="4" width="6.5" height="6.5" rx="1.5" fill="currentColor" />
          <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5" fill="currentColor" opacity="0.65" />
          <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" fill="currentColor" opacity="0.65" />
          <circle cx="16.75" cy="16.75" r="3.25" fill="currentColor" />
        </svg>
      </div>
    )
  }
  if (provider === 'wikimedia_commons') {
    return (
      <div
        aria-hidden="true"
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border-strong bg-elevated text-text"
      >
        <Globe className="h-4.5 w-4.5 text-muted" />
      </div>
    )
  }
  return (
    <div
      aria-hidden="true"
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border-strong bg-elevated text-text"
    >
      <HardDrive className="h-4.5 w-4.5 text-muted" />
    </div>
  )
}

function isRenderablePreviewImageUrl(url: string | null | undefined): boolean {
  if (!url) return false
  const clean = url.trim()
  if (!/^https?:\/\//i.test(clean)) return false
  if (/\.(mp4|webm|mov|m4v|ogv|avi)(\?|#|$)/i.test(clean)) return false
  return true
}

function SamplePreviewCard({ sample }: { sample: StockConnectionSample }) {
  const [imgFailed, setImgFailed] = useState(false)

  useEffect(() => {
    setImgFailed(false)
  }, [sample.previewUrl])

  const showImg = isRenderablePreviewImageUrl(sample.previewUrl) && !imgFailed

  return (
    <a
      href={sample.url || undefined}
      target="_blank"
      rel="noreferrer"
      className="group flex flex-col overflow-hidden rounded-lg border border-border-soft bg-input transition-colors hover:border-border-strong"
    >
      <div className="relative aspect-video w-full overflow-hidden bg-bg">
        {showImg ? (
          <img
            src={sample.previewUrl}
            alt={sample.title}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-muted">
            <Film className="h-5 w-5 opacity-70" />
            <span className="text-xs text-muted">Prévia indisponível</span>
          </div>
        )}
        <span className="absolute bottom-1.5 right-1.5 rounded bg-overlay/85 px-1.5 py-0.5 text-xs font-medium tabular-nums text-text">
          {sample.width}×{sample.height}
          {sample.durationSec ? ` · ${Math.round(sample.durationSec)}s` : ''}
        </span>
      </div>
      <div className="space-y-0.5 px-2.5 py-2">
        <div className="truncate text-xs font-medium text-text" title={sample.title}>
          {sample.title}
        </div>
        <div className="truncate text-xs text-muted">
          {sample.author} · {sample.attributionRequired ? 'Atribuição obrig.' : 'Uso comercial OK'}
        </div>
      </div>
    </a>
  )
}

function SamplePreviewStrip({ samples }: { samples: StockConnectionSample[] }) {
  if (!samples || samples.length === 0) return null
  return (
    <div className="mt-3 space-y-2">
      <p className="text-xs font-medium text-muted">Amostra real retornada pela API oficial:</p>
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        {samples.slice(0, 3).map((sample) => (
          <SamplePreviewCard key={`${sample.origin}-${sample.id}`} sample={sample} />
        ))}
      </div>
    </div>
  )
}

function ApiProviderBlock({
  summary,
  encryptionAvailable,
  busyAction,
  onSaveKey,
  onTest,
  onRequestRemove,
}: {
  summary: StockProviderPublicSummary
  encryptionAvailable: boolean
  busyAction: string | null
  onSaveKey: (provider: StockApiProviderId, rawKey: string) => Promise<boolean>
  onTest: (source: StockSourceId) => Promise<void>
  onRequestRemove: (provider: StockApiProviderId) => void
}) {
  const [inputKey, setInputKey] = useState('')
  const [showKey, setShowKey] = useState(false)

  const badge = connectionBadgeMeta(summary.lastTest?.state ?? null, summary.configured)
  const saving = busyAction === `save:${summary.provider}`
  const testing = busyAction === `test:${summary.provider}`
  const clearing = busyAction === `clear:${summary.provider}`
  const rate = summary.lastTest?.rateLimit ?? null
  const resetTime = formatResetTime(rate?.resetAtIso ?? null)

  async function submitKey() {
    const ok = await onSaveKey(summary.provider, inputKey)
    if (ok) {
      setInputKey('')
      setShowKey(false)
    }
  }

  return (
    <div
      data-testid={`stock-provider-card-${summary.provider}`}
      className="rounded-xl border border-border-soft bg-bg/50 p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <ProviderEmblem provider={summary.provider} />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h4 className="text-sm font-semibold text-text">{summary.name}</h4>
              <span
                data-testid={`stock-status-${summary.provider}`}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium',
                  badge.tone,
                )}
              >
                {summary.lastTest?.state === 'valid' ? (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                ) : summary.lastTest?.state === 'invalid_key' || summary.lastTest?.state === 'network_error' ? (
                  <XCircle className="h-3.5 w-3.5" />
                ) : summary.lastTest?.state === 'rate_limited' || summary.lastTest?.state === 'service_unavailable' ? (
                  <AlertTriangle className="h-3.5 w-3.5" />
                ) : null}
                {badge.label}
              </span>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-muted">{summary.licenseSummary}</p>
          </div>
        </div>

        <a
          href={summary.officialKeyUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-border-soft bg-elevated px-3 py-1.5 text-xs font-medium text-text transition-colors hover:border-border-strong hover:bg-hover"
        >
          Obter API Key oficial
          <ExternalLink className="h-3.5 w-3.5 text-muted" />
        </a>
      </div>

      {/* Estado atual da credencial + entrada protegida */}
      <div className="mt-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
          <span className="inline-flex items-center gap-1.5">
            <KeyRound className="h-3.5 w-3.5 text-muted" />
            {summary.configured ? (
              <span>
                Credencial criptografada salva:{' '}
                <strong className="font-mono text-text">{summary.maskedHint || '••••'}</strong>
              </span>
            ) : (
              <span>Nenhuma API Key configurada ainda.</span>
            )}
          </span>
          {summary.cachePolicy ? <span className="text-muted">{summary.cachePolicy}</span> : null}
        </div>

        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="relative flex-1">
            <Input
              type={showKey ? 'text' : 'password'}
              value={inputKey}
              onChange={(e) => setInputKey(e.target.value)}
              autoComplete="off"
              spellCheck={false}
              disabled={!encryptionAvailable || saving || clearing}
              data-testid={`stock-apikey-input-${summary.provider}`}
              placeholder={
                summary.configured
                  ? `Cole uma nova chave para substituir (${summary.maskedHint || 'salva'})`
                  : `Cole sua ${summary.name} API Key oficial`
              }
              className="pr-10 font-mono text-xs"
            />
            <button
              type="button"
              onClick={() => setShowKey((prev) => !prev)}
              aria-label={showKey ? `Ocultar chave ${summary.name}` : `Mostrar chave ${summary.name}`}
              title={showKey ? 'Ocultar chave' : 'Mostrar chave'}
              data-testid={`stock-apikey-toggle-${summary.provider}`}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-muted transition-colors hover:text-text"
            >
              {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="primary"
              className="h-11 px-3.5 text-xs"
              data-testid={`stock-apikey-save-${summary.provider}`}
              disabled={!encryptionAvailable || !inputKey.trim() || saving || clearing}
              onClick={() => void submitKey()}
              icon={saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />}
            >
              {summary.configured ? 'Substituir' : 'Salvar'}
            </Button>

            <Button
              variant="secondary"
              className="h-11 px-3.5 text-xs"
              data-testid={`stock-test-btn-${summary.provider}`}
              disabled={testing || saving || clearing}
              onClick={() => void onTest(summary.provider)}
              icon={<RefreshCw className={cn('h-3.5 w-3.5', testing && 'animate-spin')} />}
            >
              Testar conexão
            </Button>

            {summary.configured ? (
              <Button
                variant="danger"
                className="h-11 px-3 text-xs"
                data-testid={`stock-apikey-clear-${summary.provider}`}
                disabled={saving || testing || clearing}
                onClick={() => onRequestRemove(summary.provider)}
                icon={<Trash2 className="h-3.5 w-3.5" />}
              >
                Remover
              </Button>
            ) : null}
          </div>
        </div>

        {/* Limites reais retornados pela API (quando fornecidos) */}
        {rate ? (
          <div
            data-testid={`stock-ratelimit-${summary.provider}`}
            className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-border-soft bg-elevated/60 px-3 py-2 text-xs text-muted"
          >
            <span className="tabular-nums">
              Restantes:{' '}
              <strong className="text-text">
                {rate.remaining != null ? rate.remaining.toLocaleString('pt-BR') : '—'}
              </strong>
              {rate.limit != null ? ` / ${rate.limit.toLocaleString('pt-BR')}` : ''}
            </span>
            {resetTime ? <span className="tabular-nums">Reset previsto: {resetTime}</span> : null}
            {rate.windowNote ? <span>{rate.windowNote}</span> : null}
          </div>
        ) : null}

        {/* Feedback do último teste real */}
        {summary.lastTest ? (
          <div
            data-testid={`stock-lasttest-${summary.provider}`}
            className={cn(
              'rounded-lg border px-3 py-2 text-xs leading-relaxed',
              summary.lastTest.ok
                ? 'border-success/30 bg-success-subtle/40 text-text'
                : 'border-danger/35 bg-danger-subtle/50 text-danger',
            )}
          >
            {summary.lastTest.message}
          </div>
        ) : null}

        {summary.lastTest?.ok && summary.lastTest.samples.length > 0 ? (
          <SamplePreviewStrip samples={summary.lastTest.samples} />
        ) : null}
      </div>
    </div>
  )
}

export function StockMediaSettingsCard({ highlight = false }: { highlight?: boolean }) {
  const api = getAtlasApi()
  const { push, pushError } = useToast()
  const [snapshot, setSnapshot] = useState<StockMediaSettingsSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [confirmRemoveProvider, setConfirmRemoveProvider] = useState<StockApiProviderId | null>(null)
  const [newLibName, setNewLibName] = useState('')
  const [newLibAuthor, setNewLibAuthor] = useState('')
  const [newLibLicense, setNewLibLicense] = useState('Acervo Pessoal Licenciado (Comercial)')

  const loadSnapshot = useCallback(async () => {
    if (!api.stockMedia?.getSnapshot) {
      setLoading(false)
      return
    }
    try {
      const snap = await api.stockMedia.getSnapshot()
      setSnapshot(snap)
    } catch (error) {
      pushError(error, 'Não foi possível carregar as configurações de Bancos de mídia.')
    } finally {
      setLoading(false)
    }
  }, [api, pushError])

  useEffect(() => {
    void loadSnapshot()
  }, [loadSnapshot])

  async function handleSaveApiKey(provider: StockApiProviderId, rawKey: string): Promise<boolean> {
    if (!api.stockMedia?.saveApiKey) return false
    setBusyAction(`save:${provider}`)
    try {
      const res = await api.stockMedia.saveApiKey({ provider, apiKey: rawKey })
      setSnapshot(res.snapshot)
      push(`API Key de ${res.summary.name} salva com criptografia segura (DPAPI).`, 'success')
      return true
    } catch (error) {
      pushError(error, toUserFacingError(error, 'Não foi possível salvar a API Key com segurança.'))
      return false
    } finally {
      setBusyAction(null)
    }
  }

  async function handleClearApiKey(provider: StockApiProviderId) {
    setConfirmRemoveProvider(null)
    if (!api.stockMedia?.clearApiKey) return
    setBusyAction(`clear:${provider}`)
    try {
      const res = await api.stockMedia.clearApiKey(provider)
      setSnapshot(res.snapshot)
      push(`Credencial de ${res.summary.name} removida.`, 'default')
    } catch (error) {
      pushError(error, 'Não foi possível remover a credencial.')
    } finally {
      setBusyAction(null)
    }
  }

  async function handleTestConnection(source: StockSourceId) {
    if (!api.stockMedia?.testConnection) return
    setBusyAction(`test:${source}`)
    try {
      const res = await api.stockMedia.testConnection({ source })
      setSnapshot(res.snapshot)
      const r: StockConnectionTestResult = res.result
      push(r.message, r.ok ? 'success' : 'error')
    } catch (error) {
      pushError(error, 'Não foi possível testar a conexão com a plataforma.')
    } finally {
      setBusyAction(null)
    }
  }

  async function handleToggleWikimedia(enabled: boolean) {
    if (!api.stockMedia?.setWikimediaEnabled) return
    setBusyAction('toggle:wikimedia')
    try {
      const next = await api.stockMedia.setWikimediaEnabled(enabled)
      setSnapshot(next)
      push(
        enabled
          ? 'Wikimedia Commons ativada para consultas públicas licenciadas.'
          : 'Wikimedia Commons desativada.',
        'default',
      )
    } catch (error) {
      pushError(error, 'Não foi possível atualizar a preferência da Wikimedia Commons.')
    } finally {
      setBusyAction(null)
    }
  }

  async function handlePickPersonalLibraryFolder() {
    if (!api.dialog?.selectFolder || !api.stockMedia?.addPersonalLibrary) return
    const folder = await api.dialog.selectFolder()
    if (!folder) return
    setBusyAction('add:personal')
    try {
      const next = await api.stockMedia.addPersonalLibrary({
        rootDir: folder,
        name: newLibName.trim() || undefined,
        defaultAuthor: newLibAuthor.trim() || undefined,
        defaultLicense: newLibLicense.trim() || undefined,
      })
      setSnapshot(next)
      setNewLibName('')
      setNewLibAuthor('')
      push('Pasta cadastrada no Acervo Pessoal para uso do Diretor Criativo.', 'success')
    } catch (error) {
      pushError(error, 'Não foi possível cadastrar a pasta no Acervo Pessoal.')
    } finally {
      setBusyAction(null)
    }
  }

  async function handleRemovePersonalLibrary(id: string) {
    if (!api.stockMedia?.removePersonalLibrary) return
    setBusyAction(`remove:${id}`)
    try {
      const next = await api.stockMedia.removePersonalLibrary(id)
      setSnapshot(next)
      push('Pasta removida do Acervo Pessoal.', 'default')
    } catch (error) {
      pushError(error, 'Não foi possível remover a pasta do Acervo Pessoal.')
    } finally {
      setBusyAction(null)
    }
  }

  const wikiBadge = snapshot
    ? connectionBadgeMeta(
        snapshot.wikimediaCommons.enabled ? (snapshot.wikimediaCommons.lastTest?.state ?? 'valid') : 'disabled',
        snapshot.wikimediaCommons.enabled,
      )
    : null

  return (
    <Card
      id="bancos-de-midia"
      data-testid="stock-media-settings-card"
      className={cn('scroll-mt-4', highlight && 'ring-1 ring-accent/40')}
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border-soft pb-4">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <Film className="h-4 w-4 text-muted" />
            <h3 className="text-sm font-semibold text-text">Bancos de mídia</h3>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-muted">
            Configure uma única vez as fontes externas licenciadas e seu acervo pessoal. O Diretor Criativo
            (Claude, Codex ou Antigravity) consulta, valida licenças comerciais, baixa com deduplicação e
            registra proveniência em todas as produções autorizadas.
          </p>
        </div>
        <Button
          variant="secondary"
          className="px-3 py-1.5 text-xs"
          icon={<RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />}
          disabled={loading || Boolean(busyAction)}
          onClick={() => void loadSnapshot()}
        >
          Atualizar status
        </Button>
      </div>

      {loading ? (
        <div className="flex items-center gap-2 py-8 text-xs text-muted">
          <Loader2 className="h-4 w-4 animate-spin text-accent" />
          Carregando configurações dos bancos de mídia...
        </div>
      ) : !snapshot ? (
        <div className="py-6 text-xs text-muted">
          Configurações de bancos de mídia indisponíveis neste modo de visualização.
        </div>
      ) : (
        <div className="mt-4 space-y-4">
          {/* Aviso de armazenamento seguro DPAPI / safeStorage */}
          <div
            className={cn(
              'flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed',
              snapshot.encryptionAvailable
                ? 'border-border-soft bg-elevated/50 text-muted'
                : 'border-danger/40 bg-danger-subtle/50 text-danger',
            )}
          >
            <ShieldCheck
              className={cn(
                'mt-0.5 h-4 w-4 shrink-0',
                snapshot.encryptionAvailable ? 'text-success' : 'text-danger',
              )}
            />
            <span>{snapshot.encryptionBackendNote}</span>
          </div>

          {/* PEXELS */}
          <ApiProviderBlock
            summary={snapshot.pexels}
            encryptionAvailable={snapshot.encryptionAvailable}
            busyAction={busyAction}
            onSaveKey={handleSaveApiKey}
            onTest={handleTestConnection}
            onRequestRemove={setConfirmRemoveProvider}
          />

          {/* PIXABAY */}
          <ApiProviderBlock
            summary={snapshot.pixabay}
            encryptionAvailable={snapshot.encryptionAvailable}
            busyAction={busyAction}
            onSaveKey={handleSaveApiKey}
            onTest={handleTestConnection}
            onRequestRemove={setConfirmRemoveProvider}
          />

          {/* WIKIMEDIA COMMONS */}
          <div
            data-testid="stock-provider-card-wikimedia_commons"
            className="rounded-xl border border-border-soft bg-bg/50 p-4"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex min-w-0 items-start gap-3">
                <ProviderEmblem provider="wikimedia_commons" />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="text-sm font-semibold text-text">Wikimedia Commons</h4>
                    {wikiBadge ? (
                      <span
                        data-testid="stock-status-wikimedia_commons"
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium',
                          wikiBadge.tone,
                        )}
                      >
                        {snapshot.wikimediaCommons.enabled ? 'Ativa · Sem API Key' : 'Desativada'}
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-muted">
                    Não exige API Key para consultas públicas. {snapshot.wikimediaCommons.licenseSummary}{' '}
                    {snapshot.wikimediaCommons.attributionPolicy}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-border-soft bg-elevated px-3 py-1.5 text-xs font-medium text-text">
                  <input
                    type="checkbox"
                    data-testid="stock-wikimedia-toggle"
                    checked={snapshot.wikimediaCommons.enabled}
                    disabled={Boolean(busyAction)}
                    onChange={(e) => void handleToggleWikimedia(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-border accent-accent"
                  />
                  {snapshot.wikimediaCommons.enabled ? 'Ativada' : 'Desativada'}
                </label>

                <Button
                  variant="secondary"
                  className="px-3 py-1.5 text-xs"
                  data-testid="stock-test-btn-wikimedia_commons"
                  disabled={!snapshot.wikimediaCommons.enabled || Boolean(busyAction)}
                  onClick={() => void handleTestConnection('wikimedia_commons')}
                  icon={
                    <RefreshCw
                      className={cn('h-3.5 w-3.5', busyAction === 'test:wikimedia_commons' && 'animate-spin')}
                    />
                  }
                >
                  Testar disponibilidade
                </Button>
              </div>
            </div>

            {snapshot.wikimediaCommons.lastTest ? (
              <div
                data-testid="stock-lasttest-wikimedia_commons"
                className={cn(
                  'mt-3 rounded-lg border px-3 py-2 text-xs leading-relaxed',
                  snapshot.wikimediaCommons.lastTest.ok
                    ? 'border-success/30 bg-success-subtle/40 text-text'
                    : 'border-danger/35 bg-danger-subtle/50 text-danger',
                )}
              >
                {snapshot.wikimediaCommons.lastTest.message}
              </div>
            ) : null}

            {snapshot.wikimediaCommons.lastTest?.ok && snapshot.wikimediaCommons.lastTest.samples.length > 0 ? (
              <SamplePreviewStrip samples={snapshot.wikimediaCommons.lastTest.samples} />
            ) : null}
          </div>

          {/* ACERVO PESSOAL */}
          <div
            data-testid="stock-provider-card-personal_library"
            className="rounded-xl border border-border-soft bg-bg/50 p-4"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex min-w-0 items-start gap-3">
                <ProviderEmblem provider="personal_library" />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="text-sm font-semibold text-text">Acervo pessoal</h4>
                    <span className="rounded-full border border-border-soft bg-elevated px-2.5 py-0.5 text-xs font-medium tabular-nums text-muted">
                      {snapshot.personalLibraries.length} pasta(s)
                    </span>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-muted">
                    Cadastre pastas locais com filmagens próprias, B-rolls, paisagens ou recursos licenciados
                    adquiridos por você. O Diretor Criativo indexa apenas as pastas autorizadas abaixo.
                  </p>
                </div>
              </div>
            </div>

            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
              <Input
                value={newLibName}
                onChange={(e) => setNewLibName(e.target.value)}
                placeholder="Nome da coleção (opcional)"
                className="text-xs"
              />
              <Input
                value={newLibAuthor}
                onChange={(e) => setNewLibAuthor(e.target.value)}
                placeholder="Autor padrão (opcional)"
                className="text-xs"
              />
              <Button
                variant="secondary"
                className="h-11 text-xs"
                data-testid="stock-add-personal-library-btn"
                disabled={Boolean(busyAction)}
                onClick={() => void handlePickPersonalLibraryFolder()}
                icon={<FolderPlus className="h-4 w-4 text-muted" />}
              >
                Adicionar pasta local
              </Button>
            </div>

            {snapshot.personalLibraries.length > 0 ? (
              <div className="mt-3 divide-y divide-border-soft rounded-lg border border-border-soft bg-input/60">
                {snapshot.personalLibraries.map((lib) => (
                  <div
                    key={lib.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-text">{lib.name}</span>
                        <span className="tabular-nums text-muted">
                          {lib.existsOnDisk === false
                            ? 'Pasta inacessível'
                            : `${lib.itemCount ?? 0} mídia(s) suportada(s)`}
                        </span>
                      </div>
                      <div className="mt-0.5 truncate font-mono text-xs text-muted" title={lib.rootDir}>
                        {lib.rootDir}
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      className="px-2.5 py-1.5 text-xs text-danger hover:bg-danger-subtle"
                      disabled={Boolean(busyAction)}
                      onClick={() => void handleRemovePersonalLibrary(lib.id)}
                      icon={<Trash2 className="h-3.5 w-3.5" />}
                    >
                      Remover
                    </Button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="mt-3 text-xs text-muted">
                Nenhuma pasta local cadastrada ainda. Use &quot;Adicionar pasta local&quot; para disponibilizar seu acervo ao Diretor Criativo.
              </p>
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmRemoveProvider)}
        title={`Remover credencial ${confirmRemoveProvider === 'pexels' ? 'Pexels' : 'Pixabay'}`}
        message="A API Key cifrada será removida permanentemente deste computador. O Diretor Criativo continuará operando com as demais fontes disponíveis."
        confirmLabel="Remover chave"
        onConfirm={() => {
          if (confirmRemoveProvider) void handleClearApiKey(confirmRemoveProvider)
        }}
        onClose={() => setConfirmRemoveProvider(null)}
      />
    </Card>
  )
}
