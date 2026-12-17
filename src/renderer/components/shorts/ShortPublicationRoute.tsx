import { useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { CalendarDays, Music2, Smartphone, Sparkles } from 'lucide-react'
import type { ShortsPublicationDraft } from '@shared/shorts'
import type { Channel } from '@shared/types'
import { channelCalendarPath, todayDateKey } from '@shared/channelVideos'
import { buildShortPublicationDraft } from '@shared/shortsPublication'
import { Button } from '../Button'
import { Input } from '../Input'
import { Textarea } from '../Textarea'
import { Select } from '../Select'
import { Modal } from '../Modal'
import { useToast } from '../Toast'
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
  const [draft, setDraft] = useState<ShortsPublicationDraft | null>(null)
  const [channels, setChannels] = useState<Channel[]>([])
  const [channelId, setChannelId] = useState('')
  const [date, setDate] = useState(todayDateKey())
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [regenerating, setRegenerating] = useState(false)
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

  async function regenerate() {
    if (!draft || actionRef.current || published) return
    actionRef.current = true
    setRegenerating(true)
    try {
      const job = await api.shorts.regenerateCopy({ jobId, clipId, fields: 'all' })
      const clip = job.clips.find((item) => item.id === clipId)
      if (!clip) throw new Error('Short não encontrado.')
      const next = buildShortPublicationDraft({ job, clip, channel: artist ?? null, songTitle: draft.songTitle, existing: null })
      setTitle(next.title)
      setDescription(next.description)
    } catch (reason) {
      pushError(reason, 'Não foi possível gerar novos textos.')
    } finally {
      actionRef.current = false
      setRegenerating(false)
    }
  }

  async function save() {
    if (disabled || actionRef.current || !channelId || !date || !title.trim() || !description.trim() || title.length > 100) return
    actionRef.current = true
    setSaving(true)
    try {
      const publicationDescription = !draft?.channelId && artist && !description.toLowerCase().includes(artist.name.toLowerCase())
        ? [description.trim(), artist.name].join('\n\n')
        : description
      const saved = await api.shorts.schedulePublication({ jobId, clipId, channelId, scheduledDate: date, title, description: publicationDescription })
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
      onClose={() => { if (!actionRef.current) onClose() }}
      footer={<>
        <Button variant="secondary" disabled={busy} onClick={onClose}>{published ? 'Fechar' : 'Cancelar'}</Button>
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
            <Input label="Data de publicação" type="date" value={date} disabled={disabled} onChange={(event) => setDate(event.target.value)} />
          </div>
          {!draft.channelId && <p className="text-xs text-muted">Não foi possível identificar o cantor com segurança. Selecione o canal deste Short.</p>}
          <div className="flex items-center justify-between gap-2 pt-1">
            <h3 className="text-sm font-semibold text-text">Título e descrição</h3>
            <Button variant="secondary" className="h-8 px-2.5 text-xs" icon={<Sparkles className="h-3.5 w-3.5" />} disabled={disabled} onClick={() => void regenerate()}>{regenerating ? 'Gerando…' : 'Gerar novos textos'}</Button>
          </div>
          <div>
            <Textarea label="Título do Short" rows={2} className="min-h-[62px]" value={title} maxLength={100} disabled={disabled} onChange={(event) => setTitle(event.target.value)} />
            <p className="mt-1 text-right text-xs tabular-nums text-muted">{title.length}/100</p>
          </div>
          <Textarea label="Descrição" rows={5} value={description} disabled={disabled} onChange={(event) => setDescription(event.target.value)} />
          {published && <p className="text-sm text-muted">Este Short já foi registrado como publicado.</p>}
        </div>
      )}
    </Modal>
  )
}
