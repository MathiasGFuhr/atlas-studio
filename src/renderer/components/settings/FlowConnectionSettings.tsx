import { Suspense, lazy, useState } from 'react'
import { Link as LinkIcon } from 'lucide-react'
import type { FlowProviderCapabilities, FlowProviderConfigSummary } from '@shared/flowVideo'
import { getAtlasApi } from '../../lib/api'
import { Button } from '../Button'
import { useToast } from '../Toast'

const FlowProviderConfigModal = lazy(() =>
  import('../flow/FlowProviderConfigModal').then((m) => ({ default: m.FlowProviderConfigModal })),
)

/** O Atlas Flow não tem tela própria; a conexão e o login ficam aqui. */
export function FlowConnectionSettings() {
  const api = getAtlasApi()
  const { pushError } = useToast()
  const [opening, setOpening] = useState(false)
  const [config, setConfig] = useState<FlowProviderConfigSummary | null>(null)
  const [capabilities, setCapabilities] = useState<FlowProviderCapabilities | null>(null)

  async function open() {
    setOpening(true)
    try {
      setConfig(await api.flowVideo.getProviderConfig())
      // O estado da conta pode demorar; a janela abre sem esperar por ele.
      void api.flowVideo.getCapabilities().then(setCapabilities).catch(() => undefined)
    } catch (error) {
      pushError(error, 'Não foi possível carregar a conexão Atlas Flow.')
    } finally {
      setOpening(false)
    }
  }

  return (
    <>
      <p className="text-xs leading-relaxed text-muted">O Atlas usa esta conexão para gerar imagens e vídeos nas suas produções.</p>
      <Button type="button" variant="secondary" disabled={opening} icon={<LinkIcon className="h-3.5 w-3.5" />} onClick={() => void open()}>
        Configurar conexão Atlas Flow
      </Button>
      {config ? (
        <Suspense fallback={null}>
          <FlowProviderConfigModal
            open
            config={config}
            capabilities={capabilities}
            onClose={() => setConfig(null)}
            onUpdated={(next) => {
              setCapabilities(next.capabilities)
              setConfig(next.config)
            }}
          />
        </Suspense>
      ) : null}
    </>
  )
}
