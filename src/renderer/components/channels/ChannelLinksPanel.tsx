import { useEffect, useRef, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { CHANNEL_LINK_SUGGESTIONS, MAX_CHANNEL_LINKS, type ChannelLink } from '@shared/releasePackage'
import { Button } from '../Button'
import { Card } from '../Card'
import { Input } from '../Input'
import { useToast } from '../Toast'
import { getAtlasApi } from '../../lib/api'

type Row = ChannelLink & { key: number }

/** Links do cantor (Spotify, Deezer, Facebook...) que o Atlas acrescenta às descrições. */
export function ChannelLinksPanel({ channelId, artistName }: { channelId: string; artistName: string }) {
  const api = getAtlasApi(), { push, pushError } = useToast()
  const [rows, setRows] = useState<Row[] | null>(null)
  const [dirty, setDirty] = useState(false), [saving, setSaving] = useState(false), [failed, setFailed] = useState(false)
  const nextKey = useRef(0)
  const toRows = (links: ChannelLink[]): Row[] => links.map(l => ({ ...l, key: nextKey.current++ }))
  useEffect(() => {
    let alive = true
    setRows(null); setDirty(false); setFailed(false)
    api.channels.linksGet(channelId).then(links => { if (alive) setRows(toRows(links.length ? links : [{ name: 'Spotify', url: '' }])) }).catch(() => { if (alive) setFailed(true) })
    return () => { alive = false }
  }, [api, channelId])
  const change = (next: Row[]) => { setRows(next); setDirty(true) }
  async function save() {
    if (!rows) return
    setSaving(true)
    try {
      // Uma sugestão sem endereço não é um link.
      const saved = await api.channels.linksSave(channelId, rows.filter(r => r.url.trim() || !(CHANNEL_LINK_SUGGESTIONS as readonly string[]).includes(r.name.trim())).map(({ name, url }) => ({ name, url })))
      setRows(toRows(saved)); setDirty(false); push('Links do cantor salvos.', 'success')
    } catch (error) { pushError(error, 'Não foi possível salvar os links.') } finally { setSaving(false) }
  }
  return <Card className="max-w-3xl space-y-4">
    <div><h2 className="text-sm font-semibold text-text">Links de {artistName}</h2><p className="mt-1 text-sm text-muted">Entram na descrição de cada música gerada pelo Atlas, com o nome que você escrever aqui.</p></div>
    {failed ? <p className="text-sm text-warning">Não foi possível carregar os links.</p> : !rows ? <p className="text-sm text-muted">Carregando...</p> : <form className="space-y-3" onSubmit={e => { e.preventDefault(); void save() }}>
      <datalist id="channel-link-names">{CHANNEL_LINK_SUGGESTIONS.map(n => <option key={n} value={n} />)}</datalist>
      {rows.map(row => <div key={row.key} className="grid items-center gap-2 sm:grid-cols-[180px_minmax(0,1fr)_auto]">
        <Input aria-label="Nome do link" list="channel-link-names" placeholder="Nome, ex.: Deezer" maxLength={60} value={row.name} onChange={e => change(rows.map(r => r.key === row.key ? { ...r, name: e.target.value } : r))} />
        <Input aria-label={`Endereço de ${row.name || 'link'}`} inputMode="url" placeholder="https://" maxLength={2048} value={row.url} onChange={e => change(rows.map(r => r.key === row.key ? { ...r, url: e.target.value } : r))} />
        <Button variant="ghost" className="h-10 px-3" aria-label={`Remover ${row.name || 'link'}`} title="Remover link" icon={<Trash2 className="h-4 w-4" />} onClick={() => change(rows.filter(r => r.key !== row.key))} />
      </div>)}
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" disabled={rows.length >= MAX_CHANNEL_LINKS} icon={<Plus className="h-4 w-4" />} onClick={() => change([...rows, { name: CHANNEL_LINK_SUGGESTIONS.find(n => !rows.some(r => r.name === n)) ?? '', url: '', key: nextKey.current++ }])}>Adicionar link</Button>
        <Button type="submit" disabled={!dirty || saving}>{saving ? 'Salvando...' : 'Salvar links'}</Button>
        {dirty && <span className="text-xs text-warning">Alterações não salvas</span>}
      </div>
    </form>}
  </Card>
}
