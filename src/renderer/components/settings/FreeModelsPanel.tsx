import { useRef, useState, type FormEvent } from 'react'
import { ExternalLink, Layers, Loader2, RefreshCw } from 'lucide-react'
import type { AiModelsSnapshot, AiProviderId, AiProviderView, AiUsageEntry, SaveKeyInput } from '@shared/aiModels/contracts'
import { cn } from '../../lib/utils'
import { Button } from '../Button'
import { Card } from '../Card'
import { Input } from '../Input'
import { ConfirmDialog } from '../Modal'
import { Toggle } from '../QuickPromptFields'
import { providerStatusView, shortDateTime, usageRow, type ProviderTone } from './freeModelsView'

/** Cada ação devolve se deu certo. */
export interface FreeModelsActions {
  setEnabled: (enabled: boolean) => Promise<boolean>
  setAutoRotate?: (autoRotate: boolean) => Promise<boolean>
  saveKey: (input: SaveKeyInput) => Promise<boolean>
  test: (provider: AiProviderId) => Promise<boolean>
  clearKey: (provider: AiProviderId) => Promise<boolean>
  syncCatalog: () => Promise<boolean>
}

export type NoticePlace = AiProviderId | 'enabled' | 'catalog'

export interface FreeModelsNotice {
  /** Onde a ação foi pedida: o aviso aparece ali. */
  place: NoticePlace
  ok: boolean
  text: string
}

interface FreeModelsPanelProps {
  snapshot: AiModelsSnapshot
  usage: AiUsageEntry[]
  busy: string | null
  notice: FreeModelsNotice | null
  on: FreeModelsActions
}

const TONES: Readonly<Record<ProviderTone, string>> = {
  neutral: 'border-border-soft bg-input text-muted',
  success: 'border-success/30 bg-success-subtle text-success',
  caution: 'border-caution/30 bg-caution-subtle text-caution',
  danger: 'border-danger/30 bg-danger-subtle text-danger',
}
const LINK = 'inline-flex items-center gap-1.5 rounded text-xs font-medium text-text underline underline-offset-4 hover:text-muted'

export function FreeModelsPanel({ snapshot, usage, busy, notice, on }: FreeModelsPanelProps) {
  const { enabled, encryptionAvailable, providers, catalog } = snapshot
  const autoRotate = snapshot.autoRotate !== false
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-soft pb-3.5">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-elevated text-muted"><Layers aria-hidden className="h-[18px] w-[18px]" /></div>
          <h3 className="text-base font-semibold text-ivory">Modelos gratuitos</h3>
        </div>
        <Toggle label="Usar modelos gratuitos" checked={enabled} disabled={busy !== null} onChange={(next) => void on.setEnabled(next)} />
      </div>

      <p className="mt-4 max-w-[70ch] text-sm leading-relaxed text-muted">
        Provedores sem custo para qualquer operação do Atlas (títulos, thumbs, capas, Shorts, chat, Editor e mais). Conecte quantos quiser para somar cotas diárias.
      </p>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-soft bg-elevated/50 px-3.5 py-2.5">
        <div className="min-w-0 space-y-0.5">
          <p className="text-xs font-medium text-text">Trocar automaticamente ao acabar a cota</p>
          <p className="text-xs text-muted">
            Quando um provedor gratuito atingir o limite diário ou pausar, o Atlas continua sozinho no próximo conectado.
          </p>
        </div>
        <Toggle
          label="Trocar automaticamente"
          checked={autoRotate}
          disabled={!enabled || busy !== null || !on.setAutoRotate}
          onChange={(next) => void on.setAutoRotate?.(next)}
        />
      </div>
      <Notice notice={notice} place="enabled" />
      {encryptionAvailable ? null : (
        <p role="alert" className="mt-3 max-w-[70ch] text-sm leading-relaxed text-danger">
          O Windows não liberou a proteção de senhas, então o Atlas não salva chaves. Reinicie o computador e tente de novo.
        </p>
      )}

      <div className="mt-4 divide-y divide-border-soft border-y border-border-soft">
        {providers.map((provider) => (
          <ProviderSection key={provider.id} provider={provider} canSave={encryptionAvailable} busy={busy} notice={notice} on={on} />
        ))}
      </div>

      <UsageTable usage={usage} />

      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted">
        <span>{catalog.syncedAt ? `Catálogo atualizado em ${shortDateTime(catalog.syncedAt)}` : 'Catálogo ainda não obtido'}</span>
        <Button
          variant="secondary"
          aria-label="Atualizar catálogo"
          disabled={!enabled || busy !== null}
          onClick={() => void on.syncCatalog()}
          icon={<RefreshCw aria-hidden className={cn('h-4 w-4', busy === 'catalog' && 'animate-spin motion-reduce:animate-none')} />}
        >
          Atualizar catálogo
        </Button>
        {enabled ? null : <span>Ligue os modelos gratuitos para atualizar.</span>}
      </div>
      <Notice notice={notice} place="catalog" />
    </Card>
  )
}

/** A região existe sempre, para o leitor de tela anunciar o texto quando ele chega. */
function Notice({ notice, place }: { notice: FreeModelsNotice | null; place: NoticePlace }) {
  const shown = notice?.place === place ? notice : null
  return <p role="status" className={cn('text-sm', shown && 'mt-3', shown && !shown.ok ? 'text-danger' : 'text-text')}>{shown?.text}</p>
}

function ProviderSection({ provider, canSave, busy, notice, on }: {
  provider: AiProviderView
  canSave: boolean
  busy: string | null
  notice: FreeModelsNotice | null
  on: FreeModelsActions
}) {
  const { id, name } = provider
  const [editing, setEditing] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const section = useRef<HTMLElement>(null)
  const status = providerStatusView(provider)
  const StatusIcon = status.icon
  const hasKey = provider.keyHint !== null
  const testing = busy === `test:${id}`

  // O botão usado some da tela; o foco fica no provedor em vez de se perder.
  function closeForm() {
    setEditing(false)
    section.current?.focus()
  }

  return (
    <section ref={section} tabIndex={-1} aria-labelledby={`free-models-${id}`} className="py-4 focus:outline-none">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h4 id={`free-models-${id}`} className="text-sm font-semibold text-text">{name}</h4>
        <span className={cn('inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium', TONES[status.tone])}>
          <StatusIcon aria-hidden className="h-3.5 w-3.5" />
          {status.label}
        </span>
      </div>
      {hasKey ? (
        <p className="mt-2 text-xs tabular-nums text-muted">{`Chave termina em ${provider.keyHint} · ${provider.usedToday} de ${provider.dailyLimit} pedidos hoje`}</p>
      ) : null}
      <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
        Pode receber: conteúdo público e interno
        <a href={provider.privacyUrl} target="_blank" rel="noreferrer" className={LINK}>
          {`Privacidade na ${name}`}
          <ExternalLink aria-hidden className="h-3.5 w-3.5" />
        </a>
      </p>
      {provider.privacyNote ? (
        <p className="mt-1 text-xs leading-relaxed text-muted">{provider.privacyNote}</p>
      ) : null}

      {hasKey ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button
            variant="secondary"
            aria-label={`Testar ${name}`}
            disabled={busy !== null}
            onClick={() => void on.test(id)}
            icon={testing ? <Loader2 aria-hidden className="h-4 w-4 animate-spin motion-reduce:animate-none" /> : undefined}
          >
            {testing ? 'Testando…' : 'Testar'}
          </Button>
          {editing ? null : (
            <Button variant="secondary" aria-label={`Trocar chave da ${name}`} disabled={busy !== null} onClick={() => setEditing(true)}>Trocar chave</Button>
          )}
          <Button variant="danger" aria-label={`Remover chave da ${name}`} disabled={busy !== null} onClick={() => setConfirming(true)}>Remover</Button>
        </div>
      ) : null}

      <Notice notice={notice} place={id} />

      {!hasKey || editing ? (
        <KeyForm
          provider={provider}
          canSave={canSave}
          busy={busy}
          autoFocus={editing}
          onSave={async (input) => {
            const saved = await on.saveKey(input)
            if (saved) closeForm()
            return saved
          }}
          onCancel={hasKey ? closeForm : undefined}
        />
      ) : null}

      <ConfirmDialog
        open={confirming}
        title={`Remover a chave da ${name}?`}
        message="A chave é apagada deste computador na hora. Para usar de novo, será preciso colá-la outra vez."
        confirmLabel="Remover chave"
        tone="danger"
        onClose={() => setConfirming(false)}
        onConfirm={async () => {
          await on.clearKey(id)
          setConfirming(false)
          closeForm()
        }}
      />
    </section>
  )
}

function KeyForm({ provider, canSave, busy, autoFocus, onSave, onCancel }: {
  provider: AiProviderView
  canSave: boolean
  busy: string | null
  autoFocus: boolean
  onSave: (input: SaveKeyInput) => Promise<boolean>
  onCancel?: () => void
}) {
  const { id, name } = provider
  const cloudflare = id === 'cloudflare'
  const [accountId, setAccountId] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const filled = apiKey.trim() !== '' && (!cloudflare || accountId.trim() !== '')
  const saving = busy === `save:${id}`
  const locked = !canSave || busy !== null

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (locked || !filled || !confirmed) return
    const payload: SaveKeyInput =
      id === 'cloudflare'
        ? { provider: 'cloudflare', accountId, apiKey, noBillingConfirmed: confirmed }
        : { provider: id, apiKey, noBillingConfirmed: confirmed }
    const saved = await onSave(payload)
    if (!saved) return
    setAccountId('')
    setApiKey('')
    setConfirmed(false)
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="mt-4 max-w-xl space-y-3">
      {provider.keyHelp ? (
        <p className="text-xs leading-relaxed text-muted">{provider.keyHelp}</p>
      ) : cloudflare ? (
        <p className="text-xs leading-relaxed text-muted">No painel, abra Workers AI, Use REST API e crie o token. O ID da conta aparece no mesmo lugar.</p>
      ) : null}
      {cloudflare ? (
        <Input id="free-models-account" label="ID da conta" value={accountId} maxLength={512} autoComplete="off" spellCheck={false} autoFocus={autoFocus} disabled={locked} onChange={(event) => setAccountId(event.target.value)} />
      ) : null}
      <Input id={`free-models-key-${id}`} label={cloudflare ? 'Token' : 'Chave'} type="password" value={apiKey} maxLength={512} autoComplete="off" spellCheck={false} autoFocus={autoFocus && !cloudflare} disabled={locked} onChange={(event) => setApiKey(event.target.value)} />
      <a href={provider.keyUrl} target="_blank" rel="noreferrer" className={LINK}>
        {cloudflare ? 'Criar conta e token' : 'Criar conta e chave'}
        <ExternalLink aria-hidden className="h-3.5 w-3.5" />
      </a>
      <label className="flex min-h-10 items-center gap-2.5 text-sm text-text">
        <input type="checkbox" className="h-4 w-4 shrink-0 accent-accent" checked={confirmed} disabled={locked} onChange={(event) => setConfirmed(event.target.checked)} />
        Esta conta não tem cartão nem plano pago
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="submit"
          aria-label={`Salvar chave da ${name}`}
          disabled={locked || !filled || !confirmed}
          icon={saving ? <Loader2 aria-hidden className="h-4 w-4 animate-spin motion-reduce:animate-none" /> : undefined}
        >
          {saving ? 'Salvando…' : 'Salvar'}
        </Button>
        {onCancel ? <Button variant="ghost" disabled={busy !== null} onClick={onCancel}>Cancelar</Button> : null}
        {filled && !confirmed ? <span className="text-xs text-muted">Marque a confirmação acima para salvar.</span> : null}
      </div>
    </form>
  )
}

const COLUMNS = ['Quando', 'O quê', 'Provedor', 'Modelo', 'Tokens', 'Tempo', 'Resultado'] as const

function UsageTable({ usage }: { usage: AiUsageEntry[] }) {
  return (
    <div className="mt-4">
      <h4 id="free-models-usage" className="text-sm font-semibold text-text">Uso</h4>
      {usage.length === 0 ? <p className="mt-2 text-sm text-muted">Nenhuma chamada ainda.</p> : (
        <div role="region" aria-labelledby="free-models-usage" tabIndex={0} className="mt-2 max-h-72 overflow-auto rounded-lg border border-border-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
          <table className="w-full text-left text-xs tabular-nums">
            <thead className="sticky top-0 bg-elevated text-muted">
              <tr>{COLUMNS.map((column) => <th key={column} scope="col" className="whitespace-nowrap px-2.5 py-2 font-medium">{column}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-border-soft text-text">
              {usage.map((entry) => {
                const row = usageRow(entry)
                return (
                  <tr key={entry.id}>
                    {[row.when, row.what, row.provider, row.model, row.tokens, row.time].map((cell, index) => (
                      <td key={COLUMNS[index]} className="whitespace-nowrap px-2.5 py-2">{cell}</td>
                    ))}
                    <td className={cn('min-w-36 px-2.5 py-2', entry.outcome !== 'ok' && 'text-muted')}>{row.result}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
