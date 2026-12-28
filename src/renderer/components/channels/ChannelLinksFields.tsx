import { Plus, Trash2 } from 'lucide-react'
import { CHANNEL_LINK_SUGGESTIONS, MAX_CHANNEL_LINKS, type ChannelLink } from '@shared/releasePackage'
import { Button } from '../Button'
import { Input } from '../Input'

/** Links do cantor (Spotify, Deezer, Facebook...) que o Atlas acrescenta às descrições. Salvos junto com o canal. */
export function ChannelLinksFields({
  links,
  onChange,
}: {
  /** null = não foi possível carregar; o formulário não mexe no que está salvo. */
  links: ChannelLink[] | null
  onChange: (links: ChannelLink[]) => void
}) {
  const patch = (index: number, change: Partial<ChannelLink>) =>
    onChange((links ?? []).map((link, i) => (i === index ? { ...link, ...change } : link)))

  return (
    <fieldset className="min-w-0">
      <legend className="text-xs font-medium text-muted">Links do cantor</legend>
      {links ? (
        <>
          <p className="mb-2 mt-1 text-xs text-muted">Entram na descrição de cada música gerada pelo Atlas.</p>
          <datalist id="channel-link-names">
            {CHANNEL_LINK_SUGGESTIONS.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
          <div className="space-y-2">
            {links.map((link, index) => (
              <div key={index} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto] items-center gap-2">
                <Input
                  aria-label={`Nome do link ${index + 1}`}
                  list="channel-link-names"
                  placeholder="Nome"
                  maxLength={60}
                  value={link.name}
                  onChange={(e) => patch(index, { name: e.target.value })}
                />
                <Input
                  aria-label={`Endereço de ${link.name || `link ${index + 1}`}`}
                  inputMode="url"
                  placeholder="https://"
                  maxLength={2048}
                  value={link.url}
                  onChange={(e) => patch(index, { url: e.target.value })}
                />
                <button
                  type="button"
                  aria-label={`Remover ${link.name || `link ${index + 1}`}`}
                  title="Remover link"
                  onClick={() => onChange(links.filter((_, i) => i !== index))}
                  className="inline-flex h-10 w-9 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-hover hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <Trash2 aria-hidden className="h-4 w-4" />
                </button>
              </div>
            ))}
            <Button
              type="button"
              variant="secondary"
              className="h-9 px-3 text-xs"
              disabled={links.length >= MAX_CHANNEL_LINKS}
              icon={<Plus className="h-3.5 w-3.5" />}
              onClick={() =>
                onChange([
                  ...links,
                  { name: CHANNEL_LINK_SUGGESTIONS.find((name) => !links.some((l) => l.name === name)) ?? '', url: '' },
                ])
              }
            >
              Adicionar link
            </Button>
          </div>
        </>
      ) : (
        <p className="mt-1 text-xs text-warning">
          Não foi possível carregar os links. Os que já estão salvos não serão alterados; feche e abra de novo para editar.
        </p>
      )}
    </fieldset>
  )
}
