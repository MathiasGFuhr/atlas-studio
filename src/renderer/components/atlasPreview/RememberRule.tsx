import { useState } from 'react'
import { Brain, Check, Loader2 } from 'lucide-react'
import { getAtlasApi } from '../../lib/api'
import { formatPreviewError, type PreviewProject } from '../../../shared/atlasPreview/contracts'
import { Button } from './controls'

/** A IA lê só este tanto de cada regra (`readNeuralMemoriesForShow`). */
const MAX_RULE = 280

/** Transforma um pedido à IA em regra do Atlas Neural. O clique em Salvar é a confirmação humana da memória. */
export function RememberRule({ text, project }: { text: string; project: PreviewProject }) {
  const [draft, setDraft] = useState<string | null>(null)
  const [scope, setScope] = useState<'artist' | 'project'>(project.sourceChannelId ? 'artist' : 'project')
  const [saving, setSaving] = useState(false)
  // Guarda o texto salvo: se o pedido mudar, o botão volta.
  const [savedText, setSavedText] = useState<string | null>(null)
  const [error, setError] = useState('')

  if (draft === null && savedText === text) return <p className="ap-chat-memory" role="status"><Check size={12} /> Guardado no Atlas Neural</p>
  if (draft === null) {
    return (
      <button type="button" className="ap-chat-remember" onClick={() => setDraft(text.slice(0, MAX_RULE))}>
        <Brain size={12} /> Lembrar disso
      </button>
    )
  }

  const rule = draft.trim()
  async function save() {
    setSaving(true)
    setError('')
    try {
      await getAtlasApi().liveDirector.saveNeuralRule({
        projectId: project.sourceProjectId,
        scope,
        category: 'Direção no Atlas Preview',
        title: rule.replace(/\s+/g, ' ').slice(0, 100),
        text: rule,
        confirmImmediately: true,
      })
      setSavedText(text)
      setDraft(null)
    } catch (err) {
      setError(formatPreviewError(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="ap-chat-remember-form">
      <label>
        Regra que a IA vai seguir
        <textarea rows={3} maxLength={MAX_RULE} value={draft} disabled={saving} onChange={(e) => setDraft(e.target.value)} />
      </label>
      <label>
        Vale para
        <select value={scope} disabled={saving} onChange={(e) => setScope(e.target.value as 'artist' | 'project')}>
          {project.sourceChannelId && <option value="artist">Todos os clipes de {project.channelName ?? 'este cantor'}</option>}
          <option value="project">Só esta música</option>
        </select>
      </label>
      {error && <p role="alert" className="ap-chat-error">{error}</p>}
      <div>
        <Button disabled={saving || rule.length < 3} onClick={() => void save()}>
          {saving && <Loader2 size={13} className="ap-spin" />} Salvar regra
        </Button>
        <Button secondary disabled={saving} onClick={() => { setDraft(null); setError('') }}>Cancelar</Button>
      </div>
    </div>
  )
}
