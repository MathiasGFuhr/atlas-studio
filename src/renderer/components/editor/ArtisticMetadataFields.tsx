import { useState } from 'react'
import type { ArtisticMetadata } from '@shared/creativeEngine/cinematicBookends'
import { createEditorId } from '@shared/editor/timelineOps'

const profileFacts = [
  ['artist', 'Nome artístico'], ['label', 'Selo'], ['production', 'Produtora'], ['rights', 'Titular dos direitos'],
  ['social', 'Rede social'], ['musicUrl', 'Plataforma musical'], ['aiDisclosure', 'Uso de IA'],
  ['visualIdentity', 'Identidade visual'], ['logo', 'Referência de logotipo'],
] as const
const projectFacts = [
  ['song', 'Música'], ['album', 'Álbum'], ['event', 'Espetáculo ou DVD'], ['session', 'Sessão'],
  ['location', 'Local'], ['year', 'Ano'], ...profileFacts,
] as const
const fieldClass = 'min-w-0 w-full rounded border border-border bg-input px-2 py-1.5 text-xs text-text outline-none focus:border-accent'
const empty: ArtisticMetadata = { facts: {}, credits: [] }

export function ArtisticMetadataFields({ metadata = empty, onChange, artistProfile = false }: {
  metadata?: ArtisticMetadata
  onChange: (next: ArtisticMetadata) => void
  artistProfile?: boolean
}) {
  const [role, setRole] = useState('')
  const [name, setName] = useState('')
  return (
    <div className="space-y-3 text-xs">
      <div className="grid grid-cols-2 gap-2">
        {(artistProfile ? profileFacts : projectFacts).map(([key, label]) => (
          <label key={key} className="min-w-0 space-y-1 text-muted">
            <span>{label}</span>
            <input className={fieldClass} value={metadata.facts[key] ?? ''} maxLength={160} onChange={(event) => {
              const facts = { ...metadata.facts }
              if (event.currentTarget.value.trim()) facts[key] = event.currentTarget.value
              else delete facts[key]
              onChange({ ...metadata, facts })
            }} />
          </label>
        ))}
      </div>
      <div className="space-y-2">
        <p className="font-medium text-text">{artistProfile ? 'Créditos recorrentes' : 'Créditos da produção'}</p>
        {metadata.credits.map((credit) => (
          <div key={credit.id} className="grid grid-cols-[1fr_1fr_auto] gap-1.5">
            <input className={fieldClass} aria-label="Função do crédito" defaultValue={credit.role} maxLength={160} onBlur={(event) => {
              const role = event.currentTarget.value.trim()
              if (role) onChange({ ...metadata, credits: metadata.credits.map((item) => item.id === credit.id ? { ...item, role } : item) })
              else event.currentTarget.value = credit.role
            }} />
            <input className={fieldClass} aria-label="Nome no crédito" defaultValue={credit.name} maxLength={160} onBlur={(event) => {
              const name = event.currentTarget.value.trim()
              if (name) onChange({ ...metadata, credits: metadata.credits.map((item) => item.id === credit.id ? { ...item, name } : item) })
              else event.currentTarget.value = credit.name
            }} />
            <button type="button" className="px-1 text-muted hover:text-text" aria-label={`Remover crédito ${credit.role} de ${credit.name}`}
              onClick={() => onChange({ ...metadata, credits: metadata.credits.filter((item) => item.id !== credit.id) })}>×</button>
          </div>
        ))}
        <div className="grid grid-cols-2 gap-1.5">
          <input className={fieldClass} aria-label="Nova função" placeholder="Função" value={role} maxLength={160} onChange={(event) => setRole(event.currentTarget.value)} />
          <input className={fieldClass} aria-label="Novo nome creditado" placeholder="Nome" value={name} maxLength={160} onChange={(event) => setName(event.currentTarget.value)} />
        </div>
        <button type="button" className="rounded border border-border px-2 py-1 text-text hover:bg-hover disabled:opacity-40"
          disabled={!role.trim() || !name.trim() || metadata.credits.length >= 80} onClick={() => {
            onChange({ ...metadata, credits: [...metadata.credits, { id: createEditorId(), role: role.trim(), name: name.trim() }] })
            setRole('')
            setName('')
          }}>Adicionar crédito</button>
      </div>
    </div>
  )
}
