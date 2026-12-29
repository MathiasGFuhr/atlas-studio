import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { CalendarDays, Music2, Smartphone, Sparkles } from 'lucide-react'
import type { ShortsPublicationDraft } from '@shared/shorts'
import type { Channel } from '@shared/types'
import { channelCalendarPath, todayDateKey } from '@shared/channelVideos'
import { contentLanguageLabel, SHORTS_CONTENT_LANGUAGE_OPTIONS } from '@shared/shortsLanguage'
import { buildShortPublicationDraft } from '@shared/shortsPublication'
import { AtlasAiSelect } from '../AtlasAiSelect'
import { Button } from '../Button'
import { Input } from '../Input'
import { Textarea } from '../Textarea'
import { Select } from '../Select'
import { Modal } from '../Modal'
import { PublicationDatePicker } from '../production/PublicationDatePicker'
import { ShortsTitleStrategiesList } from './ShortsTitleStrategiesList'
import { useToast } from '../Toast'
import { useAtlasAiProviders } from '../../hooks/useAtlasAiProviders'
import { getAtlasApi } from '../../lib/api'
import { notifyVideosChanged } from '../../lib/videoEvents'

/** A rota abre o formulário no calendário; só cria a publicação após confirmação. */
export function ShortPublicationRoute() {
  const [params, setParams] = useSearchParams()
  const jobId = params.get('shortJob')
  const clipId = params.get('shortClip')
  if (!jobId || !clipId) return null

  function close() {
    setParams((current) => {
      const next = new URLSearchParams(current)
      next.delete('shortJob')
      next.delete('shortClip')
      return next
    }, { replace: true })
  }

  return <ShortPublicationDialog key={JSON.stringify([jobId, clipId])} jobId={jobId} clipId={clipId} onClose={close} />
}

function ShortPublicationDialog({ jobId, clipId, onClose }: { jobId: string; clipId: string; onClose: () => void }) {
  const api = getAtlasApi()
  const navigate = useNavigate()
  const { push, pushError } = useToast()
  const copyAi = useAtlasAiProviders({ scopeKey: 'shorts-copy' })
  const [draft, setDraft] = useState<ShortsPublicationDraft | null>(null)
  const [channels, setChannels] = useState<Channel[]>([])
  const [channelId, setChannelId] = useState('')
  const [date, setDate] = useState(todayDateKey())
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [relatedYoutubeUrl, setRelatedYoutubeUrl] = useState('')
  const [languageOverride, setLanguageOverride] = useState<string | null>(null)
  const [detectedLanguage, setDetectedLanguage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [regenerating, setRegenerating] = useState(false)
  const [copyError, setCopyError] = useState<string | null>(null)
  const autoAttempted = useRef(new Set<string>())
  const actionRef = useRef(false)
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    let active = true
    setError(null)
    void Promise.all([api.shorts.publicationDraft(jobId, clipId), api.channels.list({ channelType: 'music' })])
      .then(([next, list]) => {
        if (!active) return
        setDraft(next)
        setChannels(list)
        setChannelId(next.channelId ?? '')
        setDate(next.existing?.scheduledDate ?? todayDateKey())
        setTitle(next.title)
        setDescription(next.description)
        setRelatedYoutubeUrl(next.relatedVideo?.youtubeUrl ?? '')
        setLanguageOverride(next.languageOverride ?? null)
        setDetectedLanguage(next.detectedLanguage || next.contentLanguage || null)
      })
      .catch((reason) => {
        if (active) setError(reason instanceof Error ? reason.message : 'Não foi possível carregar os dados do Short.')
      })
    return () => { active = false }
  }, [api, jobId, clipId, revision])

  const artist = channels.find((channel) => channel.id === channelId)
  const published = draft?.existing?.status === 'publicado'
  const busy = saving || regenerating
  const disabled = !draft || busy || published

  const regenerate = useCallback(async (overrideUpdate?: { hasValue: true; value: string | null }) => {
    if (!draft || !channelId || actionRef.current || published) return
    actionRef.current = true
    setRegenerating(true)
    setCopyError(null)
    try {
      if (overrideUpdate?.hasValue) {
        const updated = await api.shorts.updateSettings(jobId, { languageOverride: overrideUpdate.value })
        if (updated) {
          setLanguageOverride(updated.languageOverride ?? null)
          setDetectedLanguage(updated.detectedLanguage || updated.contentLanguage || null)
        }
      }
      const job = await api.shorts.regenerateCopy({ jobId, clipId, fields: 'all', channelId, ...(copyAi.provider ? { provider: copyAi.provider } : {}) })
      const clip = job.clips.find((item) => item.id === clipId)
      if (!clip) throw new Error('Short não encontrado.')
      setLanguageOverride(job.languageOverride ?? null)
      setDetectedLanguage(job.detectedLanguage || job.contentLanguage || null)
      const next = buildShortPublicationDraft({
        job,
        clip,
        channel: artist ?? null,
        songTitle: draft.songTitle,
        existing: null,
        relatedVideo: clip.metadata?.relatedVideo ?? draft.relatedVideo ?? null,
      })
      setDraft((current) => (current ? { ...current, ...next, existing: current.existing } : next))
      setTitle(next.title)
      setDescription(next.description)
      if (next.relatedVideo?.youtubeUrl) {
        setRelatedYoutubeUrl((current) => current || next.relatedVideo?.youtubeUrl || '')
      }
    } catch (reason) {
      setCopyError(reason instanceof Error ? reason.message : 'Não foi possível gerar textos com IA. Tente novamente.')
    } finally {
      actionRef.current = false
      setRegenerating(false)
    }
  }, [api, artist, channelId, clipId, copyAi.provider, draft, jobId, published])

  async function handleLanguageChange(value: string) {
    const nextOverride = value === 'auto' ? null : value
    setLanguageOverride(nextOverride)
    if (!draft || published) return
    if (channelId) {
      await regenerate({ hasValue: true, value: nextOverride })
      return
    }
    try {
      const updated = await api.shorts.updateSettings(jobId, { languageOverride: nextOverride })
      if (updated) {
        setLanguageOverride(updated.languageOverride ?? null)
        setDetectedLanguage(updated.detectedLanguage || updated.contentLanguage || null)
      }
    } catch (reason) {
      setCopyError(reason instanceof Error ? reason.message : 'Não foi possível atualizar o idioma do Short.')
    }
  }

  // O calendário abre imediatamente. Só os textos ainda sem autoria editorial
  // confirmada são gerados automaticamente; agendamentos salvos não são alterados.
  useEffect(() => {
    if (!draft || draft.existing || !channelId || draft.copySource === 'manual' ||
        (draft.channelId && draft.copySource === 'ai') || autoAttempted.current.has(channelId)) return
    autoAttempted.current.add(channelId)
    void regenerate()
  }, [draft, channelId, regenerate])

  async function save() {
    if (disabled || actionRef.current || !channelId || !date || !title.trim() || !description.trim() || title.length > 100) return
    actionRef.current = true
    setSaving(true)
    try {
      const publicationDescription = !draft?.channelId && artist && !description.toLowerCase().includes(artist.name.toLowerCase())
        ? [description.trim(), artist.name].join('\n\n')
        : description
      const saved = await api.shorts.schedulePublication({
        jobId,
        clipId,
        channelId,
        scheduledDate: date,
        title,
        description: publicationDescription,
        ...(relatedYoutubeUrl.trim() ? { relatedVideoYoutubeUrl: relatedYoutubeUrl.trim() } : {}),
      })
      notifyVideosChanged()
      push(draft?.existing ? 'Agendamento do Short atualizado.' : 'Short adicionado ao calendário.', 'success')
      navigate(`${channelCalendarPath(saved.channelId)}?data=${encodeURIComponent(saved.scheduledDate)}`, { replace: true })
    } catch (reason) {
      pushError(reason, 'Não foi possível agendar o Short.')
    } finally {
      actionRef.current = false
      setSaving(false)
    }
  }

  return (
    <Modal open title={published ? 'Short publicado' : draft?.existing ? 'Editar agendamento do Short' : 'Agendar Short'} size="lg"
      onClose={() => { if (!saving) onClose() }}
      footer={<>
        <Button variant="secondary" disabled={saving} onClick={onClose}>{published ? 'Fechar' : 'Cancelar'}</Button>
        {!published && <Button icon={<CalendarDays className="h-4 w-4" />} disabled={disabled || !channelId || !date || !title.trim() || !description.trim() || title.length > 100} onClick={() => void save()}>
          {saving ? 'Salvando…' : draft?.existing ? 'Salvar alterações' : 'Agendar Short'}
        </Button>}
      </>}>
      {error ? (
        <div role="alert" className="space-y-3 text-sm text-muted"><p>{error}</p><Button variant="secondary" onClick={() => setRevision((n) => n + 1)}>Tentar novamente</Button></div>
      ) : !draft ? (
        <p role="status" className="text-sm text-muted">Carregando título, descrição e cantor…</p>
      ) : (
        <div className="space-y-4">
          <div className="flex items-center gap-3 rounded-xl border border-border-soft bg-elevated/75 p-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-accent/25 bg-accent/10 text-accent"><Music2 className="h-5 w-5" /></div>
            <div className="min-w-0 flex-1">
              <p className="break-words text-sm font-semibold text-text">{draft.songTitle || 'Música do Short'}</p>
              <p className="mt-0.5 break-words text-xs text-muted">{draft.artistName || artist?.name || 'Selecione o cantor abaixo'}</p>
            </div>
            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-accent/25 bg-accent/10 px-2.5 py-1.5 text-xs font-medium text-accent"><Smartphone className="h-3.5 w-3.5" /> Shorts</span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Select label="Cantor / canal" value={channelId} disabled={disabled || Boolean(draft.channelId)}
              onChange={(event) => setChannelId(event.target.value)}
              options={[{ value: '', label: 'Selecione um cantor' }, ...channels.map((channel) => ({ value: channel.id, label: channel.name }))]} />
            <PublicationDatePicker
              label="Data de publicação"
              value={date}
              onChange={setDate}
              channelId={channelId}
              channelName={artist?.name ?? draft.artistName}
              currentVideoId={draft.existing?.id}
              disabled={saving || published}
            />
          </div>
          {!draft.channelId && <p className="text-xs text-muted">Não foi possível identificar o cantor com segurança. Selecione o canal deste Short.</p>}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <h3 className="text-sm font-semibold text-text">Título e descrição</h3>
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Idioma dos textos do Short"
                title="Idioma usado para gerar título e descrição deste Short"
                className="h-8 rounded-lg border border-border-soft bg-elevated px-2.5 text-xs text-text focus:border-accent focus:outline-none disabled:opacity-50"
                value={languageOverride ?? 'auto'}
                disabled={disabled}
                onChange={(event) => void handleLanguageChange(event.target.value)}
              >
                <option value="auto">
                  Automático{detectedLanguage ? ` · ${contentLanguageLabel(detectedLanguage)}` : ''}
                </option>
                {SHORTS_CONTENT_LANGUAGE_OPTIONS.map((item) => (
                  <option key={item.code} value={item.code}>
                    {item.label}
                  </option>
                ))}
                {detectedLanguage && !SHORTS_CONTENT_LANGUAGE_OPTIONS.some((item) => item.code === detectedLanguage) ? (
                  <option value={detectedLanguage}>{contentLanguageLabel(detectedLanguage)}</option>
                ) : null}
              </select>
              <AtlasAiSelect
                providers={copyAi.providers}
                value={copyAi.provider}
                loading={copyAi.loading}
                disabled={disabled}
                onChange={copyAi.setProvider}
                ariaLabel="Escolher IA para título e descrição do Short"
              />
              <Button variant="secondary" className="h-8 px-2.5 text-xs" icon={<Sparkles className="h-3.5 w-3.5" />} disabled={disabled || !channelId} onClick={() => void regenerate()}>{regenerating ? 'Gerando com IA…' : 'Gerar novos textos'}</Button>
            </div>
          </div>
          {regenerating && <p role="status" className="text-xs text-muted">A IA está preparando os textos. Você já pode escolher a data.</p>}
          {copyError && <p role="alert" className="text-xs text-warning">{copyError} O MP4 está salvo. Tente gerar novamente ou ajuste os textos manualmente.</p>}
          <ShortsTitleStrategiesList
            idPrefix={`pub-${clipId}`}
            options={draft.titleOptions}
            selectedTitle={title}
            recommendedTitle={draft.recommendedTitle}
            recommendedReason={draft.recommendedReason}
            excerptAnalysis={draft.excerptAnalysis}
            research={draft.research}
            relatedVideo={draft.relatedVideo}
            limitations={draft.limitations}
            provider={draft.provider}
            disabled={disabled}
            onSelect={(chosen) => setTitle(chosen)}
          />
          <div>
            <Textarea label="Título do Short" rows={2} className="min-h-[62px]" value={title} maxLength={100} disabled={disabled} onChange={(event) => setTitle(event.target.value)} />
            <p className="mt-1 text-right text-xs tabular-nums text-muted">{title.length}/100</p>
          </div>
          <Textarea label="Descrição" rows={5} value={description} disabled={disabled} onChange={(event) => setDescription(event.target.value)} />
          <Input
            label="Link do videoclipe completo no YouTube (vídeo relacionado, opcional)"
            placeholder="https://www.youtube.com/watch?v=..."
            value={relatedYoutubeUrl}
            disabled={disabled}
            onChange={(event) => setRelatedYoutubeUrl(event.target.value)}
          />
          {published && <p className="text-sm text-muted">Este Short já foi registrado como publicado.</p>}
        </div>
      )}
    </Modal>
  )
}
