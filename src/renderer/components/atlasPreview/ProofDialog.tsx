import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import type { ComfyBuiltInPreset } from '../../../shared/comfy'
import { formatPreviewError, type PreviewProject } from '../../../shared/atlasPreview/contracts'
import { SHOW_COMMON_PRESET, type PreviewShow } from '../../../shared/atlasPreview/show'
import type { PreviewVideoProduction } from '../../../shared/atlasPreview/videoProduction'
import { getAtlasApi } from '../../lib/api'
import { Modal } from '../Modal'
import { Button } from './controls'
import { SceneVideos } from './SceneVideos'

/** Três cenas prontas, em tamanho grande, antes de gastar com o show inteiro. */
export function ProofDialog({ show, busy, onClose, onApprove, onChange, onFullHd }: { show: PreviewShow; busy: boolean; onClose: () => void; onApprove: (preset: ComfyBuiltInPreset) => void; onChange: () => void; onFullHd: () => void }) {
  const proof = show.proof!
  const [data, setData] = useState<{ song: PreviewProject; videos: PreviewVideoProduction } | null>(null)
  const [error, setError] = useState('')
  const [preset, setPreset] = useState(show.preset)
  useEffect(() => {
    let alive = true
    const api = getAtlasApi().atlasPreview
    Promise.all([api.get(proof.previewId), api.videoGet(proof.previewId)])
      .then(([song, videos]) => { if (alive && videos) setData({ song, videos }) })
      .catch((e) => { if (alive) setError(formatPreviewError(e)) })
    return () => { alive = false }
  }, [proof.previewId])
  // O cantor vem primeiro: é nele que está a escolha.
  const compare = (s: { sceneId: string }) => Number(s.sceneId === proof.compareSceneId)
  const scenes = data?.videos.scenes.filter((s) => proof.sceneIds.includes(s.sceneId) && s.video).sort((a, b) => compare(b) - compare(a)) ?? []
  const compared = proof.compareVideo && show.preset !== SHOW_COMMON_PRESET
  return (
    <Modal open size="2xl" title="Prova do show" onClose={onClose} footer={
      <div className="ap-shell ap-proof-actions">
        <Button secondary disabled={busy} onClick={onChange}>Quero mudar</Button>
        {show.preset === SHOW_COMMON_PRESET && <Button secondary disabled={busy} onClick={onFullHd}>Voltar ao Full HD</Button>}
        <Button disabled={busy || !scenes.length} onClick={() => onApprove(preset)}>Ficou bom</Button>
      </div>}>
      <div className="ap-shell ap-proof">
        <p className="ap-hint">Cenas do refrão de {data?.song.name ?? 'uma das músicas'}. Se ficou bom, o show inteiro sai com esta qualidade e estes vídeos são aproveitados.</p>
        {error && <p role="alert" className="ap-error">{error}</p>}
        {!data && !error && <p role="status" className="ap-hint"><Loader2 size={14} className="ap-spin" /> Abrindo os vídeos…</p>}
        {data && scenes.map((s) => {
          const pair = compared && s.sceneId === proof.compareSceneId
          return <div key={s.sceneId}>
            <SceneVideos title={s.title} masterUrl={data.song.masterUrl} start={s.start} end={s.end}
              videos={pair ? [{ label: 'Full HD', file: s.video! }, { label: 'Modo comum', file: proof.compareVideo! }] : [{ file: s.video! }]} />
            {pair && <fieldset className="ap-proof-choice"><legend>Qual ficou melhor no cantor?</legend>
              {([[show.preset, 'Full HD'], [SHOW_COMMON_PRESET, 'Modo comum']] as const).map(([id, label]) => <label key={id}><input type="radio" name="proof-preset" checked={preset === id} disabled={busy} onChange={() => setPreset(id)} /> {label}</label>)}
            </fieldset>}
          </div>
        })}
        {proof.compareError && <p className="ap-hint">A comparação com o modo comum não ficou pronta: {proof.compareError}</p>}
      </div>
    </Modal>
  )
}
