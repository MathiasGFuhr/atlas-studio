import { useEffect, useRef, useState } from 'react'
import { Pause, Play } from 'lucide-react'
import type { PreviewVideoFile } from '../../../shared/atlasPreview/videoProduction'
import { Button } from './controls'

/** Um ou mais vídeos da mesma cena, juntos, com o trecho original da música. */
export function SceneVideos({ title, videos, masterUrl, start, end }: { title: string; videos: { label?: string; file: PreviewVideoFile }[]; masterUrl: string; start: number; end: number }) {
  const audio = useRef<HTMLAudioElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const [playing, setPlaying] = useState(false)
  const [failed, setFailed] = useState(false)
  const clips = () => [...(box.current?.querySelectorAll('video') ?? [])]

  function stop() {
    audio.current?.pause()
    clips().forEach((v) => v.pause())
    setPlaying(false)
  }
  async function play() {
    const sound = audio.current
    if (!sound) return
    // Outra cena tocando na mesma tela para antes.
    document.dispatchEvent(new CustomEvent('atlas-scene-play', { detail: sound }))
    setFailed(false)
    sound.currentTime = start
    clips().forEach((v) => { v.currentTime = 0 })
    try {
      await Promise.all([sound.play(), ...clips().map((v) => v.play())])
      setPlaying(true)
    } catch { stop(); setFailed(true) }
  }
  useEffect(() => {
    const other = (event: Event) => { if ((event as CustomEvent).detail !== audio.current) { audio.current?.pause(); box.current?.querySelectorAll('video').forEach((v) => v.pause()); setPlaying(false) } }
    document.addEventListener('atlas-scene-play', other)
    return () => document.removeEventListener('atlas-scene-play', other)
  }, [])
  useEffect(() => {
    if (!playing) return
    let frame = 0
    const watch = () => {
      const sound = audio.current
      if (!sound || sound.currentTime >= end || sound.ended) { sound?.pause(); box.current?.querySelectorAll('video').forEach((v) => v.pause()); setPlaying(false); return }
      frame = requestAnimationFrame(watch)
    }
    frame = requestAnimationFrame(watch)
    return () => cancelAnimationFrame(frame)
  }, [playing, end])

  return (
    <figure className="ap-scene-videos">
      <div ref={box} className={videos.length > 1 ? 'ap-scene-pair' : undefined}>
        {videos.map(({ label, file }) => <div key={file.path}><video src={file.url} muted playsInline preload="auto" aria-label={label ? `${title}, ${label}` : title} />{label && <p>{label} <span>{file.width} × {file.height}</span></p>}</div>)}
      </div>
      <figcaption>
        <strong>{title}</strong>
        {failed && <span role="alert">Não foi possível tocar este vídeo.</span>}
        <Button secondary aria-label={`${playing ? 'Pausar' : 'Tocar'} ${title}`} onClick={() => (playing ? stop() : void play())}>{playing ? <Pause size={14} /> : <Play size={14} />} {playing ? 'Pausar' : 'Tocar com a música'}</Button>
      </figcaption>
      <audio ref={audio} src={masterUrl} preload="auto" />
    </figure>
  )
}
