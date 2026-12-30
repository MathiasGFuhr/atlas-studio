import { useEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import {
  formatReleaseNotification,
  mergeReadKeys,
  normalizeNotificationReadKeys,
} from '@shared/notifications'
import { getAtlasApi } from '../lib/api'
import { notifyNotificationReadKeysChanged } from '../lib/notificationEvents'
import { useToast } from './Toast'

/**
 * Escuta entregas prontas do Pacote de lançamento em qualquer tela do app
 * (inclusive dentro do Editor) e exibe um toast com botão para ir direto ao projeto.
 */
export function ReleaseNotificationBridge() {
  const api = getAtlasApi()
  const navigate = useNavigate()
  const location = useLocation()
  const { push } = useToast()
  const locationRef = useRef({ pathname: location.pathname, search: location.search })

  useEffect(() => {
    locationRef.current = { pathname: location.pathname, search: location.search }
  }, [location.pathname, location.search])

  useEffect(() => {
    if (typeof api.projects?.onReleaseNotification !== 'function') return
    return api.projects.onReleaseNotification((record) => {
      const { pathname, search } = locationRef.current
      const params = new URLSearchParams(search)
      const viewingThisPublication =
        pathname === `/musica/projetos/${record.projectId}` && params.get('aba') === 'publication'
      if (viewingThisPublication) return

      const notif = formatReleaseNotification(record)
      push(`${notif.body} · ${notif.hint}`, 'success', {
        title: notif.title,
        durationMs: 6500,
        action: {
          label: notif.actionLabel ?? 'Abrir projeto',
          onClick: () => {
            void api.settings
              .get()
              .then((settings) => {
                const next = mergeReadKeys(
                  normalizeNotificationReadKeys(settings.notificationReadKeys),
                  [notif.id],
                )
                notifyNotificationReadKeysChanged(next)
                return api.settings.update({ notificationReadKeys: next })
              })
              .catch(() => undefined)
            navigate(notif.href)
          },
        },
      })
    })
  }, [api, navigate, push])

  return null
}
