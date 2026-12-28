import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CalendarDays, CheckCircle2, FolderOpen, Layers, MessageSquareText, Pencil, Plus, Search, ShieldCheck, Trash2, Tv, UserCheck, Users } from 'lucide-react'
import type { Channel } from '@shared/types'
import type { ArtistIdentitySummaryCard } from '@shared/aiStudio/ipcTypes'
import { LocalImageThumb } from '../components/aiStudio/AiStudioMediaPreview'
import { filledChannelLinks } from '@shared/releasePackage'
import { channelAgendaPath, channelPublishedPath } from '@shared/channelVideos'
import { PageHeader } from '../components/PageHeader'
import { PageShell } from '../components/PageShell'
import { Button } from '../components/Button'
import { ConfirmDialog } from '../components/Modal'
import {
  ChannelEditorModal,
  CHANNEL_COLORS,
  EMPTY_CHANNEL_FORM,
  type ChannelFormValues,
} from '../components/ChannelEditorModal'
import { Card } from '../components/Card'
import { StatusBadge } from '../components/StatusBadge'
import { getAtlasApi } from '../lib/api'
import { useToast } from '../components/Toast'
import { useDebouncedValue } from '../hooks/useDebouncedValue'
import { MUSIC_PROMPTS_PATH } from '@shared/workspaceCapabilities'
import { notifyChannelsChanged } from '../lib/channelEvents'

function folderTail(folderPath: string): string {
  const parts = folderPath.split(/[/\\]/).filter(Boolean)
  return parts.slice(-2).join('\\') || folderPath
}

function folderPrompt(channel: Channel): string {
  return channel.channelType === 'music' ? 'Vincular pasta do artista' : 'Vincular pasta do canal'
}

export function ChannelsPage() {
  const api = getAtlasApi()
  const navigate = useNavigate()
  const { push, pushError } = useToast()
  const [channels, setChannels] = useState<Channel[]>([])
  const [identityMap, setIdentityMap] = useState<Record<string, ArtistIdentitySummaryCard>>({})
  const [query, setQuery] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<Channel | null>(null)
  const [pendingAvatar, setPendingAvatar] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<Channel | null>(null)
  const [form, setForm] = useState<ChannelFormValues>(EMPTY_CHANNEL_FORM)

  const searchQuery = useDebouncedValue(query, 200)
  const loadSeq = useRef(0)

  async function load() {
    const seq = ++loadSeq.current
    const [list, summaries] = await Promise.all([
      api.channels.list({ query: searchQuery || undefined }),
      api.aiStudio.listArtistIdentities().catch(() => [] as ArtistIdentitySummaryCard[]),
    ])
    if (seq === loadSeq.current) {
      setChannels(list)
      const map: Record<string, ArtistIdentitySummaryCard> = {}
      for (const s of summaries) map[s.channelId] = s
      setIdentityMap(map)
    }
  }

  useEffect(() => {
    void load().catch((error) => pushError(error, 'Não foi possível carregar os canais.'))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery])

  function openCreate() {
    setEditing(null)
    setPendingAvatar(null)
    setForm(EMPTY_CHANNEL_FORM)
    setModalOpen(true)
  }

  async function openEdit(channel: Channel) {
    const links = await api.channels.linksGet(channel.id).catch(() => null)
    setEditing(channel)
    setPendingAvatar(null)
    setForm({
      name: channel.name,
      description: channel.description,
      nicheId: channel.nicheId ?? '',
      youtubeUrl: channel.youtubeUrl,
      language: channel.language ?? '',
      color: channel.color || CHANNEL_COLORS[0],
      channelType: 'music',
      active: channel.active,
      folderPath: channel.folderPath ?? null,
      links,
    })
    setModalOpen(true)
  }

  async function pickAvatar() {
    const file = await api.dialog.selectImage()
    if (!file) return
    if (editing) {
      try {
        await api.channels.setAvatar(editing.id, file)
        push('Foto do canal atualizada.', 'success')
        await load()
        const updated = await api.channels.get(editing.id)
        if (updated) setEditing(updated)
      } catch (error) {
        pushError(error, 'Falha ao salvar a foto')
      }
      return
    }
    setPendingAvatar(file)
  }

  const savingRef = useRef(false)

  async function save() {
    if (savingRef.current) return
    if (!form.name.trim()) {
      push('O nome do canal é obrigatório.', 'error')
      return
    }
    if (!form.language) {
      push('Escolha o idioma do canal.', 'error')
      return
    }
    savingRef.current = true
    try {
      // Conferidos antes de gravar o canal: um endereço errado não deixa o cadastro pela metade.
      const links = form.channelType === 'music' && form.links ? filledChannelLinks(form.links) : null
      const payload = {
        name: form.name.trim(),
        description: form.description,
        avatarPath: editing?.avatarPath ?? '',
        nicheId: form.nicheId || null,
        youtubeUrl: form.youtubeUrl.trim(),
        language: form.language,
        color: form.color,
        channelType: form.channelType,
        active: form.active,
        folderPath: form.folderPath?.trim() || null,
      }
      let saved: Channel
      if (editing) {
        const updated = await api.channels.update(editing.id, payload)
        if (!updated) throw new Error('Canal não encontrado')
        saved = updated
      } else {
        saved = await api.channels.create(payload)
      }
      if (links) await api.channels.linksSave(saved.id, links)
      push(editing ? 'Canal atualizado.' : 'Canal criado.', 'success')
      if (pendingAvatar) {
        await api.channels.setAvatar(saved.id, pendingAvatar)
      }
      setModalOpen(false)
      notifyChannelsChanged()
      await load()
    } catch (error) {
      pushError(error, 'Falha ao salvar canal')
    } finally {
      savingRef.current = false
    }
  }

  async function linkFolder(channel: Channel) {
    const folder = await api.dialog.selectFolder({
      title: channel.channelType === 'music' ? 'Pasta do artista' : 'Pasta do canal',
      defaultPath: channel.folderPath || undefined,
    })
    if (!folder) return
    try {
      await api.channels.update(channel.id, { folderPath: folder })
      push(
        channel.channelType === 'music' ? 'Pasta do artista vinculada.' : 'Pasta do canal vinculada.',
        'success',
      )
      notifyChannelsChanged()
      await load()
    } catch (error) {
      pushError(error, 'Falha ao vincular a pasta')
    }
  }

  async function openFolder(channel: Channel) {
    if (!channel.folderPath) return
    try {
      await api.system.openPath(channel.folderPath)
    } catch (error) {
      pushError(error, 'Falha ao abrir a pasta')
    }
  }

  async function confirmDelete() {
    if (!deleting) return
    try {
      await api.channels.remove(deleting.id)
      push('Canal removido.', 'success')
      setDeleting(null)
      notifyChannelsChanged()
      await load()
    } catch (error) {
      pushError(error, 'Falha ao remover canal')
    }
  }

  return (
    <PageShell>
      <PageHeader
        breadcrumb="Atlas / Canais"
        title="Canais"
        subtitle="Gerencie seus canais e planeje os vídeos no calendário editorial."
      />

      <div data-tour="page-actions" className="mb-5 flex min-w-0 w-full flex-wrap items-center justify-end gap-3">
        <div className="relative min-w-[min(100%,16rem)] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-2" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar canal ou artista..."
            className="h-10 w-full min-w-0 rounded-lg border border-border-soft bg-input pl-10 pr-3 text-sm text-text placeholder:text-muted-2 focus:border-accent/60 focus:outline-none"
          />
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button variant="secondary" className="h-10 px-3.5 text-xs" onClick={() => navigate(channelAgendaPath())}>
            Agenda
          </Button>
          <Button
            variant="secondary"
            className="h-10 px-3.5 text-xs"
            icon={<CheckCircle2 className="h-3.5 w-3.5" />}
            onClick={() => navigate(channelPublishedPath())}
          >
            Publicados
          </Button>
          <Button
            variant="secondary"
            className="h-10 px-3.5 text-xs"
            icon={<MessageSquareText className="h-3.5 w-3.5" />}
            onClick={() => navigate(MUSIC_PROMPTS_PATH)}
          >
            Biblioteca de Prompts
          </Button>
          <Button className="h-10 px-4 text-xs" icon={<Plus className="h-4 w-4" />} onClick={openCreate}>
            Novo canal
          </Button>
        </div>
      </div>

      {channels.length === 0 ? (
        <Card className="flex flex-col items-center py-14 text-center">
          <Tv className="h-8 w-8 text-muted-2" />
          <p className="mt-3 text-sm font-medium text-ivory">Nenhum canal ainda</p>
          <p className="mt-1 max-w-md text-xs leading-relaxed text-muted">
            Crie um canal para montar o calendário de vídeos com título, descrição e thumbnail.
          </p>
          <Button className="mt-5" icon={<Plus className="h-4 w-4" />} onClick={openCreate}>
            Criar primeiro canal
          </Button>
        </Card>
      ) : (
        <div className="grid min-w-0 w-full grid-cols-[repeat(auto-fill,minmax(min(100%,23rem),1fr))] gap-4">
          {channels.map((channel) => {
            const identity = identityMap[channel.id] ?? null
            const heroLocalPath =
              identity?.primaryOfficialImagePath || identity?.permanentCharacterSheetPath || null
            return (
            <Card
              key={channel.id}
              padding="none"
              className="group flex min-w-0 w-full flex-col overflow-hidden transition-colors hover:border-border-strong"
            >
              {/* Cinema Artist Stage Header */}
              <div className="relative flex items-center gap-3.5 border-b border-border-soft bg-topbar/75 p-4">
                <div
                  className="h-16 w-16 shrink-0 overflow-hidden rounded-lg border border-border-soft bg-cinema-stage"
                  style={
                    !channel.avatarDataUrl && !heroLocalPath
                      ? { background: `${channel.color}28` }
                      : undefined
                  }
                >
                  {channel.avatarDataUrl ? (
                    <img src={channel.avatarDataUrl} alt="" className="h-full w-full object-cover" />
                  ) : heroLocalPath ? (
                    <LocalImageThumb
                      filePath={heroLocalPath}
                      alt={channel.name}
                      thumbWidth={360}
                      className="h-16 w-16 object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center">
                      <Tv className="h-6 w-6" style={{ color: channel.color }} />
                    </div>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="truncate font-display text-lg leading-snug text-ivory" title={channel.name}>
                      {channel.name}
                    </h3>
                    {channel.active ? null : <StatusBadge className="shrink-0" status="rascunho" label="Inativo" />}
                  </div>
                  {channel.description ? (
                    <p className="mt-0.5 line-clamp-2 break-words text-xs leading-relaxed text-muted">{channel.description}</p>
                  ) : null}
                  <p className="mt-1 text-xs tabular-nums text-muted">
                    {channel.videoCount ?? 0} {(channel.videoCount ?? 0) === 1 ? 'vídeo' : 'vídeos'}
                  </p>
                </div>
              </div>

              <div className="flex flex-1 flex-col gap-3.5 p-4">
                {/* Resumo de Identidade Visual Permanente (Etapa 4A) */}
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <span
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-medium ${
                      identity?.readyForPaidGeneration
                        ? 'border-success/30 bg-success/10 text-success'
                        : 'border-caution/30 bg-caution/10 text-caution'
                    }`}
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                    {identity?.readyForPaidGeneration
                      ? 'Identidade oficial pronta'
                      : identity?.hasPermanentProfile
                        ? `Faltam ${identity.missingMandatoryCount} referência${identity.missingMandatoryCount === 1 ? '' : 's'}`
                        : 'Identidade não configurada'}
                  </span>
                  {identity?.hasPermanentCharacterSheet ? (
                    <span className="inline-flex items-center gap-1 rounded-md border border-info/30 bg-info/10 px-2 py-0.5 text-info">
                      <Layers className="h-3.5 w-3.5" />
                      Ficha do artista
                    </span>
                  ) : null}
                  {identity?.hasPermanentBandSheet ? (
                    <span className="inline-flex items-center gap-1 rounded-md border border-gold/30 bg-gold/10 px-2 py-0.5 text-gold">
                      <Users className="h-3.5 w-3.5" />
                      Ficha da banda
                    </span>
                  ) : null}
                  {identity && identity.bandMembersCount > 0 ? (
                    <span className="inline-flex items-center gap-1 rounded-md border border-border-soft bg-elevated px-2 py-0.5 tabular-nums text-muted">
                      <Users className="h-3.5 w-3.5" />
                      {identity.bandMembersCount} músico{identity.bandMembersCount === 1 ? '' : 's'}
                    </span>
                  ) : null}
                </div>

                <button
                  type="button"
                  className="flex min-w-0 items-center gap-1.5 rounded-md border border-border-soft/70 bg-topbar/50 px-2.5 py-1.5 text-left text-xs text-muted transition-colors hover:border-border-strong hover:text-text"
                  onClick={() =>
                    void (
                      channel.folderPath && channel.folderExists !== false
                        ? openFolder(channel)
                        : linkFolder(channel)
                    )
                  }
                >
                  <FolderOpen className="h-3.5 w-3.5 shrink-0 text-gold" />
                  <span className="truncate font-mono text-xs">
                    {channel.folderPath && channel.folderExists !== false
                      ? folderTail(channel.folderPath)
                      : channel.folderPath
                        ? 'Pasta não encontrada — vincular outra'
                        : folderPrompt(channel)}
                  </span>
                </button>

                <div className="mt-auto flex min-w-0 items-center gap-1.5 border-t border-border-soft pt-3">
                  <Button
                    variant="secondary"
                    className="h-9 shrink-0 px-3 text-xs"
                    icon={<CalendarDays className="h-3.5 w-3.5" />}
                    onClick={() => navigate(`/canais/${channel.id}`)}
                  >
                    Calendário
                  </Button>
                  <Button
                    variant="ghost"
                    className="h-9 shrink-0 px-2.5 text-xs"
                    icon={<UserCheck className="h-3.5 w-3.5" />}
                    onClick={() => navigate(`/canais/${channel.id}/identidade`)}
                  >
                    Identidade
                  </Button>
                  <span className="flex-1" />
                  <button
                    type="button"
                    title="Editar canal"
                    aria-label={`Editar ${channel.name}`}
                    onClick={() => void openEdit(channel)}
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-hover hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    <Pencil aria-hidden className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    title="Excluir canal"
                    aria-label={`Excluir ${channel.name}`}
                    onClick={() => setDeleting(channel)}
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-hover hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    <Trash2 aria-hidden className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </Card>
            )
          })}
        </div>
      )}

      <ChannelEditorModal
        open={modalOpen}
        editing={editing}
        form={form}
        niches={[]}
        pendingAvatar={pendingAvatar}
        hideNiche
        onChange={(patch) => setForm((current) => ({ ...current, ...patch }))}
        onClose={() => setModalOpen(false)}
        onSubmit={() => void save()}
        onPickAvatar={() => void pickAvatar()}
      />

      <ConfirmDialog
        open={Boolean(deleting)}
        title="Excluir canal"
        message={`Excluir “${deleting?.name ?? ''}” também remove o calendário e as thumbs dos vídeos. Esta ação não pode ser desfeita.`}
        confirmLabel="Excluir"
        onConfirm={() => void confirmDelete()}
        onClose={() => setDeleting(null)}
      />
    </PageShell>
  )
}
