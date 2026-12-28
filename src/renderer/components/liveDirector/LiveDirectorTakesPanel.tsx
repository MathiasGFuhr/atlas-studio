import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, Loader2, Play, Sparkles } from 'lucide-react'
import type { LiveDirectorSceneTake, LiveDirectorSceneTakes } from '@shared/liveDirector/contracts'
import { LIVE_TAKE_OPTIONS } from '@shared/liveDirector/takeOptions'
import { Button } from '../Button'
import { useConfirm } from '../../hooks/useConfirm'
import { getAtlasApi } from '../../lib/api'

const takeName = (take: LiveDirectorSceneTake, index: number) =>
  LIVE_TAKE_OPTIONS.find((option) => option.id === take.optionId)?.label ?? `Take ${index + 1}`
const message = (error: unknown) => (error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(error))

/** Compara os vídeos já gerados de cada cena cantada e escolhe qual entra na montagem. */
export function LiveDirectorTakesPanel({ projectId, generating, refreshKey }: { projectId: string; generating: boolean; refreshKey: string }) {
  const api = getAtlasApi()
  const { confirm, dialog } = useConfirm()
  const [scenes, setScenes] = useState<LiveDirectorSceneTakes[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const rows = useRef(new Map<string, HTMLDivElement>())

  const load = useCallback(async () => {
    try {
      setScenes(await api.liveDirector.listSceneTakes(projectId))
    } catch (err) {
      setError(message(err))
    }
  }, [api, projectId])
  useEffect(() => void load(), [load, refreshKey])

  async function run(key: string, task: () => Promise<string>) {
    setBusy(key)
    setError('')
    setNotice('')
    try {
      setNotice(await task())
      await load()
    } catch (err) {
      setError(message(err))
    } finally {
      setBusy(null)
    }
  }

  const choose = (scene: LiveDirectorSceneTakes, take: LiveDirectorSceneTake) =>
    run(take.path, async () => {
      const result = await api.liveDirector.selectSceneTake(projectId, scene.sceneId, take.path)
      return result.timelineBlocked > 0
        ? 'Escolha salva. Há clipe travado no Editor que continua com o take anterior.'
        : result.timelineUpdated > 0
          ? 'Escolha salva e aplicada na timeline do Editor.'
          : 'Escolha salva. A próxima montagem usa este take.'
    })

  async function generate(scene: LiveDirectorSceneTakes) {
    const accepted = await confirm({
      title: `Gerar 3 takes da cena A${scene.cutNumber}?`,
      message: 'São 3 gerações de vídeo na GPU, com a mesma imagem e o mesmo áudio: sustentado, aproximação e presença no palco. Nenhum vídeo existente é apagado.',
      confirmLabel: 'Gerar 3 takes',
    })
    if (!accepted) return
    await run(scene.sceneId, async () => {
      await api.liveDirector.generateSceneTakes(projectId, scene.sceneId)
      return 'Os 3 takes entraram na fila. Eles aparecem aqui conforme baixam.'
    })
  }

  /** Reinicia e toca todos os takes da cena ao mesmo tempo, sem som. */
  function playTogether(sceneId: string) {
    rows.current.get(sceneId)?.querySelectorAll('video').forEach((video) => {
      video.muted = true
      video.currentTime = 0
      void video.play()
    })
  }

  const visible = scenes.filter((scene) => scene.takes.length > 0 || scene.canGenerate)
  if (!visible.length) return null

  return (
    <section className="min-w-0 rounded-2xl bg-card p-5 shadow-card space-y-4" aria-label="Takes por cena">
      {dialog}
      <div>
        <h3 className="text-sm font-semibold text-text">Takes por cena</h3>
        <p className="text-xs text-muted">Compare os vídeos da mesma cena e escolha qual entra na montagem. Sem escolha, vale o mais novo.</p>
      </div>
      {error && <p role="alert" className="text-xs text-danger">{error}</p>}
      {notice && <p role="status" className="text-xs text-muted">{notice}</p>}
      {visible.map((scene) => (
        <div key={scene.sceneId} className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-text">A{scene.cutNumber} · {scene.section}</span>
            <div className="flex gap-2">
              {scene.takes.length > 1 && (
                <Button variant="secondary" icon={<Play className="h-3.5 w-3.5" />} onClick={() => playTogether(scene.sceneId)}>
                  Assistir juntos
                </Button>
              )}
              {scene.canGenerate && (
                <Button variant="secondary" disabled={generating || Boolean(busy)} icon={busy === scene.sceneId ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />} onClick={() => void generate(scene)}>
                  Gerar 3 takes
                </Button>
              )}
            </div>
          </div>
          <div ref={(node) => { if (node) rows.current.set(scene.sceneId, node); else rows.current.delete(scene.sceneId) }} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {scene.takes.map((take, index) => (
              <figure key={take.path} className={`m-0 overflow-hidden rounded-xl border ${take.inUse ? 'border-accent' : 'border-border-soft'}`}>
                <video src={take.url} controls muted playsInline preload="metadata" className="aspect-video w-full bg-black object-contain" aria-label={`${takeName(take, index)} da cena A${scene.cutNumber}`} />
                <figcaption className="flex items-center justify-between gap-2 px-3 py-2">
                  <span className="min-w-0 text-xs text-text">
                    {takeName(take, index)}
                    {take.sameBaseImage === false && <span className="block text-muted">Gerado com outra imagem</span>}
                  </span>
                  {take.inUse ? (
                    <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-accent"><Check className="h-3.5 w-3.5" /> Em uso</span>
                  ) : (
                    <Button variant="secondary" disabled={Boolean(busy)} onClick={() => void choose(scene, take)}>
                      Usar este
                    </Button>
                  )}
                </figcaption>
              </figure>
            ))}
          </div>
        </div>
      ))}
    </section>
  )
}
