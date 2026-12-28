import { useCallback, useEffect, useRef, useState } from 'react'
import { getAtlasApi } from '../lib/api'

/** Um só áudio por tela: tocar outra música para a anterior. */
export function useSongPlayer(onError: (error: unknown) => void) {
  const audio = useRef<HTMLAudioElement | null>(null)
  const wanted = useRef<string | null>(null)
  const [trackId, setTrackId] = useState<string | null>(null)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)

  useEffect(() => {
    const player = new Audio()
    audio.current = player
    player.onplay = () => setPlaying(true)
    player.onpause = () => setPlaying(false)
    player.ontimeupdate = () => setTime(player.currentTime)
    return () => {
      wanted.current = null
      player.pause()
      player.removeAttribute('src')
      audio.current = null
    }
  }, [])

  const toggle = useCallback(
    async (next: string) => {
      const player = audio.current
      if (!player) return
      try {
        if (wanted.current === next && player.src) {
          if (player.paused) await player.play()
          else player.pause()
          return
        }
        wanted.current = next
        player.pause()
        setTrackId(next)
        setTime(0)
        const url = await getAtlasApi().music.previewUrl(next)
        if (wanted.current !== next) return
        player.src = url
        await player.play()
      } catch (error) {
        if (wanted.current !== next) return
        wanted.current = null
        setTrackId(null)
        onError(error)
      }
    },
    [onError],
  )

  const seek = useCallback((seconds: number) => {
    if (audio.current) audio.current.currentTime = seconds
    setTime(seconds)
  }, [])

  const stop = useCallback(() => {
    wanted.current = null
    audio.current?.pause()
    setTrackId(null)
  }, [])

  return { trackId, playing, time, toggle, seek, stop }
}

export type SongPlayer = ReturnType<typeof useSongPlayer>
