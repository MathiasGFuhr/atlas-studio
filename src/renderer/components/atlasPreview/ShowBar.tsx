import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AlertTriangle, ArrowUpDown, Check, Circle, Clock3, Loader2, Pause } from 'lucide-react'
import { COMFY_WORKFLOW_PRESET_LABELS } from '../../../shared/comfy'
import { SHOW_COMMON_PRESET, SHOW_PRESET, type PreviewShowView } from '../../../shared/atlasPreview/show'
import { useComfyQueue } from '../../hooks/useComfyQueue'
import { useConfirm } from '../../hooks/useConfirm'
import { getAtlasApi } from '../../lib/api'
import type { ConfirmDetail } from '../Modal'
import { Modal } from '../Modal'
import { songTime } from '../musicInbox/SongPreview'
import { Button } from './controls'
import { FlowVideoConfirmModal } from './FlowVideoConfirmModal'
import type { FlowVideoAccountState } from './flowVideoSelection'
import { ProofDialog } from './ProofDialog'
import { SetList } from './SetList'
import { assembleWarning, pauseShow, showAction, songStatusText, songTone, type SongTone } from './showView'
import type { ShowState } from './useShow'

const api = () => getAtlasApi().atlasPreviewShows
const TONE_ICON: Record<SongTone, typeof Check> = { ok: Check, work: Loader2, wait: Clock3, bad: AlertTriangle, idle: Circle }

/** O show acima das etapas: uma aba por música, no tamanho dela, e o próximo passo do conjunto. */
export function ShowBar({ state, view, currentId, flowAccount, onRefreshFlowModels, onOpenSong, onEditSong }: { state: ShowState; view: PreviewShowView; currentId: string; flowAccount: FlowVideoAccountState; onRefreshFlowModels: () => Promise<unknown> | void; onOpenSong: (previewId: string) => void; onEditSong: (previewId: string, step: 'visual' | 'scenes') => void }) {
  const navigate = useNavigate()
  const { config } = useComfyQueue()
  const { ask, dialog } = useConfirm()
  const [open, setOpen] = useState<'proof' | 'order' | null>(null)
  const [flowAuth, setFlowAuth] = useState<{ kind: 'proof'; preset: typeof show.preset; title: string; details: ConfirmDetail[]; message: string; confirmLabel: string } | { kind: 'videos'; title: string; details: ConfirmDetail[]; message: string; confirmLabel: string } | null>(null)
  const { show, songs } = view, { act, busy } = state
  const action = showAction(view)
  const total = songs.reduce((sum, s) => sum + s.duration, 0)
  const current = songs.find((s) => s.previewId === currentId)
  const proofSong = songs.find((s) => s.previewId === show.proof?.previewId) ?? songs.find((s) => s.canGenerate)
  const generating = show.videos.status === 'running' || show.proof?.status === 'running'
  const creating = show.images === 'running' && songs.some((s) => s.state === 'creating')

  const gpu = (): ConfirmDetail[] => !config ? [] : config.lipsyncRunpodAutomatic
    ? [{ label: 'Placa', value: `GPU automática (RunPod), até US$ ${config.runpodMaxUsdPerHour.toFixed(2)} por hora` }]
    : [{ label: 'Placa', value: config.baseUrl ? config.baseUrl.replace(/^https?:\/\//, '').replace(/\/+$/, '') : 'Nenhuma informada' }]
  const rights = 'Ao continuar, você confirma que tem direito de usar as imagens e as músicas.'
  function askProof(preset = show.preset) {
    const common = preset === SHOW_COMMON_PRESET
    setFlowAuth({
      kind: 'proof',
      preset,
      title: preset === show.preset ? 'Gerar a prova do show?' : common ? 'Fazer a prova no modo comum?' : 'Fazer a prova em Full HD?',
      details: [{ label: 'Vídeos', value: common ? 'Cantor, banda e plateia no refrão' : 'Cantor, banda e plateia no refrão, e o cantor de novo no modo comum para comparar' }, { label: 'Qualidade', value: COMFY_WORKFLOW_PRESET_LABELS[preset] }, ...gpu()],
      message: `Você vê estas cenas antes de gerar o resto. Pode consumir créditos do Flow e cobrar GPU.\n\n${rights}`,
      confirmLabel: 'Gerar a prova',
    })
  }
  function askVideos() {
    const list = songs.filter((s) => s.canGenerate)
    setFlowAuth({
      kind: 'videos',
      title: list.length === 1 ? `Gerar os vídeos de "${list[0]!.name}"?` : `Gerar os vídeos de ${list.length} músicas?`,
      details: [{ label: 'Músicas', value: list.map((s) => s.name).join(', ') }, { label: 'Cenas', value: `${list.reduce((n, s) => n + s.scenes - s.readyVideos, 0)} para gerar` }, { label: 'Qualidade', value: COMFY_WORKFLOW_PRESET_LABELS[show.preset] }, ...gpu()],
      message: `Uma música é gerada por vez, com a mesma qualidade da prova. Pode consumir créditos do Flow e cobrar GPU por várias horas.\n\n${rights}`,
      confirmLabel: 'Gerar vídeos',
    })
  }
  const send = () => void act(() => api().assemble(show.id)).then((done) => { if (done) navigate('/editor/' + done.editorProjectId) })
  // Edições feitas no Editor não passam para uma montagem nova: vale avisar antes.
  function assemble() {
    const warning = assembleWarning(songs)
    if (!warning) return send()
    ask({ title: 'Montar o show assim mesmo?', message: `${warning} Se um vídeo mudar depois, você vai precisar montar de novo, e o que editar no Editor não passa para a nova montagem.`, confirmLabel: 'Montar assim mesmo', onConfirm: send })
  }
  function run() {
    if (action.kind === 'images') void act(() => api().resumeImages(show.id, true, true))
    else if (action.kind === 'continue') askVideos()
    else if (action.kind === 'proof') askProof()
    else if (action.kind === 'see-proof') setOpen('proof')
    else if (action.kind === 'videos') askVideos()
    else if (action.kind === 'assemble') assemble()
    else if (action.kind === 'open') navigate('/editor/' + show.editorProjectId)
  }

  return (
    <section className="ap-show" aria-label={`Show ${show.name}`}>
      {dialog}
      <FlowVideoConfirmModal
        open={Boolean(flowAuth)}
        title={flowAuth?.title ?? ''}
        details={flowAuth?.details ?? []}
        message={flowAuth?.message ?? ''}
        confirmLabel={flowAuth?.confirmLabel ?? 'Gerar vídeos'}
        needsFlowModel
        savedModel={show.videoModel}
        account={flowAccount}
        onRefreshModels={onRefreshFlowModels}
        onClose={() => setFlowAuth(null)}
        onConfirm={(chosenModel) => {
          const target = flowAuth
          if (!target) return
          setFlowAuth(null)
          if (target.kind === 'proof') {
            void act(() => api().startProof(show.id, true, target.preset, chosenModel ?? undefined))
          } else {
            void act(() => api().startVideos(show.id, true, chosenModel ?? undefined))
          }
        }}
      />
      <div className="ap-show-head">
        <div><h2 title={show.name}>{show.name}</h2><p>{songs.length} músicas · {songTime(total)}</p></div>
        <div className="ap-stage-toolbar">
          {action.reason && <p className="ap-hint" role="status">{action.reason}</p>}
          <Button secondary disabled={busy} onClick={() => setOpen('order')}><ArrowUpDown size={14} /> Ordem</Button>
          {(generating || creating) && <Button secondary disabled={busy} title="Impede novos envios; o que já foi enviado pode terminar" onClick={() => void act(() => pauseShow(api(), show))}><Pause size={14} /> Pausar o show</Button>}
          {action.kind === 'proof' && show.preset === SHOW_COMMON_PRESET && <Button secondary disabled={busy} onClick={() => askProof(SHOW_PRESET)}>Voltar ao Full HD</Button>}
          {action.kind === 'open' && <Button secondary disabled={busy} title="Cria outro projeto no Editor. O anterior continua como está." onClick={assemble}>Montar de novo</Button>}
          {action.kind && <Button className="ap-show-action" disabled={busy} onClick={run}>{busy && <Loader2 size={14} className="ap-spin" />} {action.label}</Button>}
        </div>
      </div>
      <nav aria-label="Músicas do show">
        <ol className="ap-show-songs">
          {songs.map((song, i) => {
            const tone = songTone(song), Icon = TONE_ICON[tone]
            return <li key={song.previewId} style={{ flexGrow: Math.max(60, song.duration) }}>
              <button type="button" aria-current={song.previewId === currentId ? 'page' : undefined} onClick={() => { if (song.previewId !== currentId) onOpenSong(song.previewId) }}>
                <strong title={song.name}>{i + 1}. {song.name}</strong>
                <span className={'ap-tone-' + tone}><Icon size={12} aria-hidden className={tone === 'work' ? 'ap-spin' : undefined} />{songStatusText(song, show)}</span>
              </button>
            </li>
          })}
        </ol>
      </nav>
      {state.error && <div role="alert" className="ap-error">{state.error} <button type="button" onClick={() => state.setError('')}>Fechar</button></div>}
      {current?.note && !state.error && <div className="ap-notice-line" role="status"><p><strong>{current.name}.</strong> {current.note}</p></div>}
      {view.visualMissing.length > 0 && songs.some((s) => !s.started) && <div className="ap-notice-line" role="status"><p><strong>As outras músicas esperam o visual.</strong> Falta criar: {view.visualMissing.join(', ')}.</p><Button secondary onClick={() => onEditSong(show.leadId, 'visual')}>Abrir o visual</Button></div>}
      {show.proof?.status === 'failed' && !view.proofStale && <div className="ap-notice-line" role="status"><p><strong>A prova não terminou.</strong> {show.proof.error}</p>{show.preset !== SHOW_COMMON_PRESET && <Button secondary disabled={busy} onClick={() => askProof(SHOW_COMMON_PRESET)}>Fazer no modo comum</Button>}</div>}
      {open === 'proof' && show.proof && <ProofDialog show={show} busy={busy} onClose={() => setOpen(null)} onApprove={(preset) => void act(() => api().approveProof(show.id, preset)).then((done) => { if (done) setOpen(null) })} onChange={() => { setOpen(null); if (proofSong) onEditSong(proofSong.previewId, 'scenes') }} onFullHd={() => { setOpen(null); askProof(SHOW_PRESET) }} />}
      <Modal open={open === 'order'} title="Ordem das músicas" onClose={() => setOpen(null)} footer={<div className="ap-shell"><Button onClick={() => setOpen(null)}>Pronto</Button></div>}>
        <SetList songs={songs.map((s) => ({ id: s.previewId, name: s.name, duration: s.duration }))} disabled={false} onOrder={(ids) => void act(() => api().reorder(show.id, ids))} />
        <p className="mt-3 text-sm text-muted">{show.editorProjectId ? 'A montagem que já está no Editor não muda. Monte de novo para usar outra ordem.' : 'As cenas já criadas continuam como estão.'}</p>
      </Modal>
    </section>
  )
}
