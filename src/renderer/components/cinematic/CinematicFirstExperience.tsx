import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, Volume2, VolumeX } from 'lucide-react'
import type { Project } from '@shared/types'
import { MUSIC_AI_STUDIO_PATH } from '@shared/workspaceCapabilities'
import { getAtlasApi } from '../../lib/api'
import {
  createStallDetector,
  mapMediaRect,
  prefersReducedMotion,
  readIntroSoundEnabled,
  writeIntroSoundEnabled,
  type Rect,
} from '../../lib/firstExperience'
import { endCardLayout } from './endCardComposition'
import filmUrl from '../../assets/intro/abertura.mp4'
import finalStillUrl from '../../assets/intro/abertura-final.jpg'
import plateUrl from '../../assets/intro/sala-de-estreia.jpg'
import lockupUrl from '../../assets/intro/atlas-lockup.webp'
import './cinematic.css'

/**
 * "Mergulho": filme de abertura + Sala de Estreia.
 *
 * Fases: `film` (vídeo) → `handoff` (o último quadro vira interface: plate + logo + tagline em DOM, pixel a pixel
 * sobre o vídeo) → `room` (o logo voa para o cabeçalho e a sala se revela).
 * Alternativas: `still` (movimento reduzido: imagem final estática com "Assistir abertura") e falha de vídeo
 * (erro, codec ou travamento de 1,5 s), que segue direto para o handoff estático. O Atlas nunca fica bloqueado.
 */

const MEDIA_W = 1920
const MEDIA_H = 1080
const FILM_END = 13.0
const TAGLINE = 'Toda música merece um filme.'

type Phase = 'film' | 'still' | 'handoff' | 'room'

export type FirstExperienceExit = { kind: 'atlas' } | { kind: 'tour' } | { kind: 'codex-link' } | { kind: 'navigate'; to: string }

type Integration = {
  id: string
  name: string
  role: string
  state: 'ready' | 'missing' | 'checking'
  action?: FirstExperienceExit
}

function useViewport() {
  const [size, setSize] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }))
  useEffect(() => {
    const onResize = () => setSize({ w: window.innerWidth, h: window.innerHeight })
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  return size
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([p.catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), ms))])
}

/** Verificação somente leitura das integrações: nada é iniciado, nada é configurado. */
function useIntegrations(codexConnected: boolean, enabled: boolean): Integration[] {
  const api = getAtlasApi()
  const [state, setState] = useState<{ antigravity: boolean | null; flow: boolean | null; runpod: boolean | null }>({
    antigravity: null,
    flow: null,
    runpod: null,
  })
  useEffect(() => {
    if (!enabled) return
    let alive = true
    void withTimeout(api.antigravity.status(), 2500).then((s) => alive && setState((p) => ({ ...p, antigravity: Boolean(s?.connected && s?.authenticated) })))
    void withTimeout(api.flowVideo.getProviderConfig(), 2500).then(
      (c) => alive && setState((p) => ({ ...p, flow: Boolean(c && (c.activeProviderId === 'flowpilot' || c.activeProviderId === 'atlas_flow') && c.flowpilotInstalled && c.hasToken) })),
    )
    void withTimeout(api.comfy.getCachedRunpodStatus(), 2500).then((r) => alive && setState((p) => ({ ...p, runpod: Boolean(r?.apiKeyPresent && r?.apiKeyValid !== false) })))
    return () => {
      alive = false
    }
  }, [api, enabled])
  const st = (v: boolean | null): Integration['state'] => (v == null ? 'checking' : v ? 'ready' : 'missing')
  return [
    { id: 'codex', name: 'Codex', role: 'roteiro e direção', state: codexConnected ? 'ready' : 'missing', action: { kind: 'codex-link' } },
    { id: 'antigravity', name: 'Antigravity', role: 'revisão de qualidade', state: st(state.antigravity), action: { kind: 'navigate', to: '/configuracoes' } },
    { id: 'flow', name: 'Google Flow', role: 'imagem e vídeo', state: st(state.flow), action: { kind: 'navigate', to: '/configuracoes' } },
    { id: 'runpod', name: 'RunPod', role: 'performance e lipsync', state: st(state.runpod), action: { kind: 'navigate', to: '/configuracoes' } },
  ]
}

function useRecentProjects(enabled: boolean) {
  const api = getAtlasApi()
  const [projects, setProjects] = useState<Project[]>([])
  useEffect(() => {
    if (!enabled) return
    let alive = true
    void withTimeout(api.projects.list({ workspace: 'music' }), 2500).then((list) => {
      if (!alive || !list) return
      setProjects([...list].sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || '')).slice(0, 3))
    })
    return () => {
      alive = false
    }
  }, [api, enabled])
  return projects
}

export function CinematicFirstExperience({
  name,
  codexConnected,
  onExit,
}: {
  name: string
  codexConnected: boolean
  onExit: (exit: FirstExperienceExit) => void
}) {
  const navigate = useNavigate()
  const reduced = useMemo(() => prefersReducedMotion(), [])
  const [phase, setPhase] = useState<Phase>(reduced ? 'still' : 'film')
  const [sound, setSound] = useState(() => readIntroSoundEnabled())
  const [progress, setProgress] = useState(0)
  const [landed, setLanded] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const videoRef = useRef<HTMLVideoElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const firstActRef = useRef<HTMLButtonElement>(null)
  const { w, h } = useViewport()
  const firstName = name.trim().split(/\s+/)[0] || ''

  // O último quadro em DOM: mesma geometria da composição, mapeada para a janela com `cover`.
  const end = useMemo(() => endCardLayout(MEDIA_W, MEDIA_H), [])
  const lockupScreen: Rect = useMemo(() => mapMediaRect({ x: end.x, y: end.y, width: end.lockW, height: end.lockH }, w, h), [end, w, h])
  const tagScreen = useMemo(() => {
    const r = mapMediaRect({ x: 0, y: end.tagY, width: MEDIA_W, height: end.tagSize }, w, h)
    return { y: r.y, size: r.height, scale: r.height / end.tagSize }
  }, [end, w, h])

  const roomOpen = phase === 'room'
  const integrations = useIntegrations(codexConnected, phase !== 'film')
  const recent = useRecentProjects(phase !== 'film')

  const toHandoff = useCallback(() => {
    setPhase((p) => (p === 'film' || p === 'still' ? 'handoff' : p))
  }, [])

  // Reprodução: som ligado por padrão (preferência lembrada); se o autoplay com som falhar, toca mudo.
  useEffect(() => {
    if (phase !== 'film') return
    const v = videoRef.current
    if (!v) return
    v.muted = !sound
    const p = v.play()
    if (p) {
      p.catch(() => {
        v.muted = true
        setSound(false)
        v.play().catch(() => toHandoff())
      })
    }
    // só no início da fase
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase])

  // Travamento, erro ou fim: segue para o handoff. O Atlas nunca fica preso na abertura.
  useEffect(() => {
    if (phase !== 'film') return
    const v = videoRef.current
    if (!v) return
    const stalled = createStallDetector(1500)
    const started = performance.now()
    const tick = window.setInterval(() => {
      setProgress(Math.min(1, v.currentTime / FILM_END))
      if (v.ended || v.currentTime >= FILM_END - 0.05) return toHandoff()
      // só conta como travado depois do primeiro quadro: abrir o arquivo a frio pode levar mais de 1,5 s
      if (stalled(v.currentTime, performance.now(), !v.paused && v.currentTime > 0)) return toHandoff()
      // nunca começou (decodificador ausente): 4 s de tolerância na abertura
      if (v.currentTime === 0 && performance.now() - started > 4000) return toHandoff()
    }, 100)
    const onError = () => toHandoff()
    v.addEventListener('error', onError)
    v.addEventListener('ended', toHandoff)
    return () => {
      window.clearInterval(tick)
      v.removeEventListener('error', onError)
      v.removeEventListener('ended', toHandoff)
    }
  }, [phase, toHandoff])

  // Handoff: o vídeo dissolve sobre o quadro final em DOM (idêntico no fim natural), o som baixa em fade e o
  // logo é solto para a sala.
  useEffect(() => {
    if (phase !== 'handoff') return
    const v = videoRef.current
    const startVol = v ? v.volume : 1
    const t0 = performance.now()
    const fade = window.setInterval(() => {
      if (!v) return
      const k = Math.min(1, (performance.now() - t0) / 450)
      v.volume = startVol * (1 - k)
      if (k >= 1) v.pause()
    }, 30)
    const t = window.setTimeout(() => setPhase('room'), 520)
    return () => {
      window.clearInterval(fade)
      window.clearTimeout(t)
    }
  }, [phase])

  useEffect(() => {
    if (!roomOpen) return
    const t = window.setTimeout(() => {
      setLanded(true)
      firstActRef.current?.focus({ preventScroll: true })
    }, reduced ? 50 : 950)
    return () => window.clearTimeout(t)
  }, [roomOpen, reduced])

  const exit = useCallback(
    (e: FirstExperienceExit) => {
      if (leaving) return
      setLeaving(true)
      videoRef.current?.pause()
      window.setTimeout(() => {
        if (e.kind === 'navigate') navigate(e.to)
        onExit(e)
      }, reduced ? 120 : 520)
    },
    [leaving, navigate, onExit, reduced],
  )

  // Teclado: Esc/Enter/Espaço pulam o filme; na sala, Esc entra no Atlas; M liga/desliga o som.
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'm' || ev.key === 'M') {
        if (phase === 'film') {
          ev.preventDefault()
          toggleSound()
        }
        return
      }
      if (phase === 'film' && (ev.key === 'Escape' || ev.key === 'Enter' || ev.key === ' ')) {
        ev.preventDefault()
        toHandoff()
      } else if (phase === 'room' && ev.key === 'Escape') {
        ev.preventDefault()
        exit({ kind: 'atlas' })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const toggleSound = () => {
    const next = !sound
    setSound(next)
    writeIntroSoundEnabled(next)
    if (videoRef.current) videoRef.current.muted = !next
  }

  // Posição final do logo no cabeçalho da sala.
  const headerLogo: Rect = useMemo(() => {
    const height = Math.max(54, Math.min(78, h * 0.08))
    const width = height * (lockupScreen.width / lockupScreen.height)
    return { x: Math.max(24, w * 0.04), y: Math.max(20, h * 0.035), width, height }
  }, [w, h, lockupScreen])

  const logoRect = roomOpen ? headerLogo : lockupScreen
  const showDomFrame = phase !== 'film'

  useLayoutEffect(() => {
    rootRef.current?.focus({ preventScroll: true })
  }, [])

  const acts: Array<{ n: string; title: string; text: string; exit: FirstExperienceExit }> = [
    { n: 'I', title: 'Produzir com IA', text: 'Da música ao clipe: direção, imagem e performance.', exit: { kind: 'navigate', to: MUSIC_AI_STUDIO_PATH } },
    { n: 'II', title: 'Produzir à mão', text: 'O editor completo, cena por cena, do seu jeito.', exit: { kind: 'navigate', to: '/editor' } },
    { n: 'III', title: 'Apresentar um artista', text: 'Identidade, ficha e referências de cada voz.', exit: { kind: 'navigate', to: '/canais' } },
  ]

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={roomOpen ? 'Sala de Estreia do Atlas Studio' : 'Abertura do Atlas Studio'}
      className={`afx ${reduced ? 'afx--reduced' : ''} ${leaving ? 'afx--leaving' : ''}`}
    >
      {/* Plate: idêntico ao último quadro sem o logo. Fica embaixo do vídeo desde o início (nunca há tela vazia). */}
      <img className="afx-plate" src={plateUrl} alt="" draggable={false} />

      {phase === 'film' || phase === 'handoff' ? (
        <video
          ref={videoRef}
          className={`afx-film ${phase === 'handoff' ? 'afx-film--out' : ''}`}
          src={filmUrl}
          playsInline
          preload="auto"
          disablePictureInPicture
          aria-label="Filme de abertura: uma faísca acende colunas de som, a câmera mergulha num túnel de clipes e tudo explode na marca Atlas Studio."
        />
      ) : null}

      {phase === 'still' ? <img className="afx-still" src={finalStillUrl} alt="Atlas Studio. Toda música merece um filme." /> : null}

      {/* O último quadro em DOM (logo + tagline) para a passagem contínua até a sala. */}
      {showDomFrame && phase !== 'still' ? (
        <>
          <img
            className={`afx-logo ${roomOpen ? 'afx-logo--docked' : ''}`}
            src={lockupUrl}
            alt="Atlas Studio"
            draggable={false}
            style={{ left: logoRect.x, top: logoRect.y, width: logoRect.width, height: logoRect.height }}
          />
          <p
            className={`afx-tagline ${roomOpen ? 'afx-tagline--out' : ''}`}
            style={{ top: tagScreen.y - tagScreen.size * 0.8, fontSize: tagScreen.size, letterSpacing: `${0.02 * tagScreen.size}px` }}
          >
            {TAGLINE}
          </p>
        </>
      ) : null}

      {/* Controles do filme: visíveis desde o primeiro quadro. */}
      {phase === 'film' ? (
        <div className="afx-controls">
          <button type="button" className="afx-ctl" onClick={toggleSound} aria-pressed={sound} aria-label={sound ? 'Desligar o som (M)' : 'Ligar o som (M)'}>
            {sound ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
          </button>
          <button type="button" className="afx-ctl afx-skip" onClick={toHandoff}>
            Pular <kbd>Esc</kbd>
          </button>
        </div>
      ) : null}
      {phase === 'film' ? <div className="afx-progress" style={{ transform: `scaleX(${progress})` }} aria-hidden /> : null}

      {phase === 'still' ? (
        <div className="afx-still-actions">
          <button type="button" className="afx-primary" onClick={() => setPhase('film')}>
            Assistir abertura
          </button>
          <button type="button" className="afx-ghost" onClick={() => setPhase('room')}>
            Entrar
          </button>
        </div>
      ) : null}

      {roomOpen ? (
        <div className={`afx-room ${landed ? 'afx-room--in' : ''}`}>
          <div className="afx-room-top">
            <div style={{ width: headerLogo.width }} aria-hidden />
            <div className="afx-room-top-actions">
              <button type="button" className="afx-link" onClick={() => setPhase('film')}>
                Rever abertura
              </button>
              <button type="button" className="afx-primary" onClick={() => exit({ kind: 'atlas' })}>
                Entrar no Atlas <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="afx-room-grid">
            <section className="afx-program" aria-labelledby="afx-title">
              <p className="afx-eyebrow afx-reveal" style={{ ['--d' as string]: '0ms' }}>Sala de Estreia</p>
              <h1 id="afx-title" className="afx-title afx-reveal" style={{ ['--d' as string]: '70ms' }}>
                {firstName ? `${firstName}, o palco é seu.` : 'O palco é seu.'}
              </h1>
              <p className="afx-sub afx-reveal" style={{ ['--d' as string]: '140ms' }}>
                Escolha a primeira cena.
              </p>
              <ol className="afx-acts">
                {acts.map((a, i) => (
                  <li key={a.n} className="afx-reveal" style={{ ['--d' as string]: `${220 + i * 80}ms` }}>
                    <button ref={i === 0 ? firstActRef : undefined} type="button" className="afx-act" onClick={() => exit(a.exit)}>
                      <span className="afx-act-n">{a.n}</span>
                      <span className="afx-act-body">
                        <span className="afx-act-title">{a.title}</span>
                        <span className="afx-act-text">{a.text}</span>
                      </span>
                      <ArrowRight className="afx-act-arrow h-5 w-5" aria-hidden />
                    </button>
                  </li>
                ))}
              </ol>
            </section>

            <aside className="afx-credits afx-reveal" style={{ ['--d' as string]: '420ms' }} aria-label="Ficha técnica">
              <h2 className="afx-credits-title">Ficha técnica</h2>
              <ul className="afx-crew">
                {integrations.map((it) => (
                  <li key={it.id} className={`afx-crew-row afx-crew-row--${it.state}`}>
                    <span className="afx-crew-role">{it.role}</span>
                    <span className="afx-crew-name">{it.name}</span>
                    {it.state === 'ready' ? (
                      <span className="afx-crew-ok">Pronto</span>
                    ) : it.state === 'checking' ? (
                      <span className="afx-crew-wait">verificando</span>
                    ) : (
                      <button type="button" className="afx-crew-set" onClick={() => it.action && exit(it.action)}>
                        Configurar
                      </button>
                    )}
                  </li>
                ))}
              </ul>

              {recent.length ? (
                <>
                  <h2 className="afx-credits-title afx-credits-title--gap">Em cartaz</h2>
                  <ul className="afx-recent">
                    {recent.map((p) => (
                      <li key={p.id}>
                        <button type="button" className="afx-recent-item" onClick={() => exit({ kind: 'navigate', to: `/musica/projetos/${p.id}` })}>
                          <span className="afx-recent-name">{p.name}</span>
                          <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              ) : null}

              <button type="button" className="afx-tour" onClick={() => exit({ kind: 'tour' })}>
                Conhecer o Atlas em 2 minutos
              </button>
            </aside>
          </div>
        </div>
      ) : null}
    </div>
  )
}
