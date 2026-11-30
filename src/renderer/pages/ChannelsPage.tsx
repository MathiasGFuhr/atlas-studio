import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CalendarDays, CheckCircle2, FolderOpen, Layers, MessageSquareText, Plus, Search, ShieldCheck, Trash2, Tv, UserCheck, Users } from 'lucide-react'
import type { Channel } from '@shared/types'
import type { ArtistIdentitySummaryCard } from '@shared/aiStudio/ipcTypes'
import { PROJECT_TYPE_LABEL } from '@shared/types'
import { LocalImageThumb } from '../components/aiStudio/AiStudioMediaPreview'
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
import { ENVIRONMENTS } from '../lib/environments'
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

  function openEdit(channel: Channel) {
    setEditing(channel)
    setPendingAvatar(null)
    setForm({
      name: channel.name,
      description: channel.description,
      nicheId: channel.nicheId ?? '',
      youtubeUrl: channel.youtubeUrl,
      color: channel.color || CHANNEL_COLORS[0],
      channelType: 'music',
      active: channel.active,
      folderPath: channel.folderPath ?? null,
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
    savingRef.current = true
    try {
      const payload = {
        name: form.name.trim(),
        description: form.description,
        avatarPath: editing?.avatarPath ?? '',
        nicheId: form.nicheId || null,
        youtubeUrl: form.youtubeUrl.trim(),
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
        push('Canal atualizado.', 'success')
      } else {
        saved = await api.channels.create(payload)
        push('Canal criado.', 'success')
      }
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
            placeholder="Buscar canal..."
            className="h-11 w-full min-w-0 rounded-xl border border-border bg-elevated pl-10 pr-3 text-sm text-text placeholder:text-muted-2 focus:border-accent/50 focus:outline-none"
          />
        </div>
        <div className="flex flex-wrap items-center justify-end gap-3">
          <Button variant="secondary" onClick={() => navigate(channelAgendaPath())}>
            Agenda
          </Button>
          <Button
            variant="secondary"
            icon={<CheckCircle2 className="h-4 w-4" />}
            onClick={() => navigate(channelPublishedPath())}
          >
            Publicados
          </Button>
          <Button
            variant="secondary"
            icon={<MessageSquareText className="h-4 w-4" />}
            onClick={() => navigate(MUSIC_PROMPTS_PATH)}
          >
            Prompts
          </Button>
          <Button icon={<Plus className="h-4 w-4" />} onClick={openCreate}>
            Novo canal
          </Button>
        </div>
      </div>

      {channels.length === 0 ? (
        <Card className="flex flex-col items-center py-14 text-center">
          <Tv className="h-8 w-8 text-muted-2" />
          <p className="mt-3 text-sm font-medium text-text">Nenhum canal ainda</p>
          <p className="mt-1 max-w-md text-xs leading-relaxed text-muted">
            Crie um canal para montar o calendário de vídeos com título, descrição e thumbnail.
          </p>
          <Button className="mt-5" icon={<Plus className="h-4 w-4" />} onClick={openCreate}>
            Criar primeiro canal
          </Button>
        </Card>
      ) : (
        <div className="grid min-w-0 w-full grid-cols-[repeat(auto-fill,minmax(min(100%,22rem),1fr))] gap-4">
          {channels.map((channel) => {
            const identity = identityMap[channel.id] ?? null
            return (
            <Card key={channel.id} className="flex min-w-0 w-full flex-col gap-4 transition-colors hover:border-border-strong">
              <div className="flex min-w-0 gap-3">
                <div
                  className="h-16 w-16 shrink-0 overflow-hidden rounded-xl border border-border-soft"
                  style={{ background: `linear-gradient(145deg, ${channel.color}33, var(--color-elevated))` }}
                >
                  {channel.avatarDataUrl ? (
                    <img src={channel.avatarDataUrl} alt="" className="h-full w-full object-cover" />
                  ) : identity?.primaryOfficialImagePath || identity?.permanentCharacterSheetPath ? (
                    <LocalImageThumb
                      filePath={identity.primaryOfficialImagePath || identity.permanentCharacterSheetPath}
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
                  <h3 className="truncate text-[15px] font-semibold text-text" title={channel.name}>
                    {channel.name}
                  </h3>
                  <p className="mt-1 line-clamp-2 break-words text-xs leading-relaxed text-muted">
                    {channel.description || 'Sem descrição'}
                  </p>
                </div>
              </div>

              {/* Resumo de Identidade Visual Permanente (Etapa 4A) */}
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-medium ${
                    identity?.readyForPaidGeneration
                      ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300'
                      : 'border-amber-500/35 bg-amber-500/15 text-amber-200'
                  }`}
                >
                  <ShieldCheck className="h-3 w-3" />
                  {identity?.readyForPaidGeneration
                    ? 'Identidade oficial pronta'
                    : identity?.hasPermanentProfile
                      ? `${identity.missingMandatoryCount} ref(s) pendente(s)`
                      : 'Identidade não configurada'}
                </span>
                {identity?.hasPermanentCharacterSheet ? (
                  <span className="inline-flex items-center gap-1 rounded-full border border-sky-500/30 bg-sky-500/15 px-2 py-0.5 text-sky-300">
                    <Layers className="h-3 w-3" />
                    CharacterSheet
                  </span>
                ) : null}
                {identity?.hasPermanentBandSheet ? (
                  <span className="inline-flex items-center gap-1 rounded-full border border-violet-500/30 bg-violet-500/15 px-2 py-0.5 text-violet-300">
                    <Users className="h-3 w-3" />
                    BandSheet
                  </span>
                ) : null}
                {identity && identity.bandMembersCount > 0 ? (
                  <span className="inline-flex items-center gap-1 rounded-full border border-border bg-elevated px-2 py-0.5 text-muted">
                    <Users className="h-3 w-3" />
                    {identity.bandMembersCount} músico{identity.bandMembersCount === 1 ? '' : 's'}
                  </span>
                ) : null}
              </div>

              <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-muted">
                <span className="shrink-0">
                  {channel.videoCount ?? 0} {(channel.videoCount ?? 0) === 1 ? 'vídeo' : 'vídeos'}
                </span>
                <span
                  className="min-w-0 truncate"
                  style={{ color: ENVIRONMENTS.music.color }}
                >
                  {PROJECT_TYPE_LABEL.music}
                </span>
              </div>

              <button
                type="button"
                className="flex min-w-0 items-center gap-1.5 text-left text-xs text-muted hover:text-text"
                onClick={() =>
                  void (
                    channel.folderPath && channel.folderExists !== false
                      ? openFolder(channel)
                      : linkFolder(channel)
                  )
                }
              >
                <FolderOpen className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">
                  {channel.folderPath && channel.folderExists !== false
                    ? folderTail(channel.folderPath)
                    : channel.folderPath
                      ? 'Pasta não encontrada — vincular outra'
                      : folderPrompt(channel)}
                </span>
              </button>

              <div className="mt-auto flex min-w-0 flex-wrap items-center justify-between gap-2">
                <StatusBadge
                  className="shrink-0"
                  status={channel.active ? 'ativo' : 'rascunho'}
                  label={channel.active ? 'Ativo' : 'Inativo'}
                />
                <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
                  <Button
                    variant="ghost"
                    className="h-9 shrink-0 px-3 text-xs"
                    icon={<Trash2 className="h-3.5 w-3.5" />}
                    onClick={() => setDeleting(channel)}
                  >
                    Excluir
                  </Button>
                  <Button
                    variant="secondary"
                    className="h-9 shrink-0 px-3 text-xs"
                    onClick={() => openEdit(channel)}
                  >
                    Editar
                  </Button>
                  <Button
                    variant="secondary"
                    className="h-9 shrink-0 px-3 text-xs"
                    icon={<UserCheck className="h-3.5 w-3.5" />}
                    onClick={() => navigate(`/canais/${channel.id}/identidade`)}
                  >
                    Identidade Visual
                  </Button>
                  <Button
                    className="h-9 shrink-0 px-3 text-xs"
                    icon={<CalendarDays className="h-3.5 w-3.5" />}
                    onClick={() => navigate(`/canais/${channel.id}`)}
                  >
                    Calendário
                  </Button>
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
