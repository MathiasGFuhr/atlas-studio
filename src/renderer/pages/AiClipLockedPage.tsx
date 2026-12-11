import { Lock } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { AI_CLIP_LOCKED_MESSAGE } from '@shared/workspaceCapabilities'
import { AtlasButton, AtlasEmptyState } from '../components/atlas'

/** Mostrado no lugar do Clipe com IA enquanto ele está bloqueado (AI_CLIP_LOCKED). */
export function AiClipLockedPage() {
  const navigate = useNavigate()
  return (
    <div className="flex h-full items-center justify-center p-6" data-testid="ai-clip-locked">
      <AtlasEmptyState
        icon={<Lock aria-hidden className="h-6 w-6" />}
        title="Clipe com IA bloqueado"
        description={`${AI_CLIP_LOCKED_MESSAGE} As outras ferramentas do Atlas continuam disponíveis.`}
        action={
          <AtlasButton variant="secondary" onClick={() => navigate('/')}>
            Voltar para o Início
          </AtlasButton>
        }
      />
    </div>
  )
}
