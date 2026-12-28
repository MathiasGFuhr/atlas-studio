/** Navigation and portable, local metadata for a music project. Never a parallel generation queue. */
/** `overview` é o endereço do projeto sem aba: não tem tela e redireciona para o clipe. */
export type ProductionTab = 'overview' | 'cuts' | 'lipsync' | 'flow' | 'editor' | 'publication' | 'files'
export const PRODUCTION_TABS: readonly { id: ProductionTab; label: string }[] = [
  { id: 'cuts', label: 'Cortes' },
  { id: 'lipsync', label: 'LipSync' }, { id: 'flow', label: 'Atlas Flow' },
  { id: 'editor', label: 'Editor' },
  { id: 'publication', label: 'Publicação' }, { id: 'files', label: 'Arquivos' },
]
export function productionTab(value: string | null | undefined): ProductionTab {
  // As artes passaram a morar só na Publicação.
  if (value === 'materials') return 'publication'
  return PRODUCTION_TABS.find(t => t.id === value)?.id ?? 'overview'
}
export function productionPath(id: string, tab: ProductionTab = 'overview'): string {
  return '/musica/projetos/' + encodeURIComponent(id) + (tab === 'overview' ? '' : '?aba=' + tab)
}
export function productionOrigin(path: string, id: string): string {
  return path + (path.includes('?') ? '&' : '?') + 'producao=' + encodeURIComponent(id)
}
export function productionFlowPath(musicId: string, flowId: string, tab: 'images' | 'videos' | 'references' = 'images'): string {
  return productionOrigin('/musica/flow/estudio?projeto=' + encodeURIComponent(flowId) + '&aba=' + tab, musicId)
}
/** Calendário do cantor do projeto, mantendo as abas dele à vista. `null` quando falta escolher o cantor. */
export function projectCalendarPath(project: { id: string; channelId?: string | null; scheduledVideoChannelId?: string | null }): string | null {
  const channelId = project.scheduledVideoChannelId || project.channelId
  return channelId ? productionOrigin('/canais/' + channelId, project.id) : null
}
/** Explicit route context, or the selected LipSync tab on that screen only. Global entries stay independent. */
export type ProductionNavigationTab = ProductionTab | 'prompts' | 'shorts' | 'calendar' | 'clip'
export function productionNavigationContext(pathname: string, search: string, activeLipsyncProjectId = ''): { projectId: string; tab: ProductionNavigationTab } | null {
  const params = new URLSearchParams(search)
  const hub = /^\/musica\/projetos\/([^/]+)$/.exec(pathname)
  if (hub) {
    try { return { projectId: decodeURIComponent(hub[1]!), tab: productionTab(params.get('aba')) } }
    catch { return null }
  }
  let tab: ProductionNavigationTab | undefined
  if (/^\/musica\/faixas\/[^/]+$/.test(pathname)) tab = 'cuts'
  else if (pathname === '/musica/lipsync') tab = 'lipsync'
  else if (pathname === '/musica/flow/estudio' && params.get('projeto')) tab = 'flow'
  else if (pathname === '/editor' || /^\/editor\/[^/]+$/.test(pathname)) tab = 'editor'
  else if (pathname === '/musica/capas') tab = 'publication'
  else if (pathname === '/musica/prompts') tab = 'prompts'
  else if (pathname === '/shorts' || pathname.startsWith('/shorts/')) tab = 'shorts'
  else if (pathname.startsWith('/canais/')) tab = 'calendar'
  else if (pathname === '/atlas-preview') tab = 'clip'
  else if (pathname === '/live-director') tab = 'clip'
  const projectId = (params.get('producao') || (tab === 'shorts' ? params.get('projectId') : '') || (pathname === '/live-director' ? params.get('show') : '') || (tab === 'lipsync' ? activeLipsyncProjectId : '') || '').trim()
  return tab && projectId ? { projectId, tab } : null
}

export type ProductionArtworkKind = 'thumbnail' | 'cover'
/** Only the exact filenames in the linked project folder are automatic. */
export function namedProjectArtworkKind(name: string): ProductionArtworkKind | null {
  const match = /^(thumb|somvibe)\.(png|jpe?g|webp)$/i.exec(name)
  return match ? (match[1]!.toLowerCase() === 'thumb' ? 'thumbnail' : 'cover') : null
}
export type ProductionArtwork = {
  id: string; kind: ProductionArtworkKind; name: string; filePath: string
  width: number; height: number; bytes: number; sha256: string; previewPath: string
  createdAt: string
}
export type ProductionArtworkView = ProductionArtwork & {
  previewUrl: string | null; exists: boolean
  /** Só em capas: outra música que já usa exatamente o mesmo arquivo. */
  reusedIn?: string
}
export type ProductionConversationLink = { id: string; name: string; url: string; provider: string; createdAt: string }
export type ProductionPublicationDraft = { title: string; description: string; tags: string; notes: string }
export type ProductionCenterData = {
  flowProjectId: string | null; editorProjectId: string | null
  artworks: ProductionArtwork[]; primaryThumbnailId: string | null; primaryCoverId: string | null
  conversationLinks: ProductionConversationLink[]; publication: ProductionPublicationDraft
  dismissedAutoArtworks?: string[]
  /** Cópia da arte principal na raiz da pasta da música. `owned`: criada pelo Atlas, que pode trocá-la. */
  folderChoices?: Partial<Record<ProductionArtworkKind, { artworkId: string; filePath: string; sha256: string; owned: boolean }>>
}
export function emptyProductionCenter(): ProductionCenterData {
  return { flowProjectId: null, editorProjectId: null, artworks: [], primaryThumbnailId: null, primaryCoverId: null, conversationLinks: [], publication: { title: '', description: '', tags: '', notes: '' } }
}
export type ProductionFlowCandidate = { id: string; name: string; channelName: string | null; folder: string | null; compatible: boolean }
export type ProductionFlowStatus = { id: string; name: string; total: number; images: number; videos: number; completed: number; active: number; failed: number; waitingApproval: number; paused: boolean }
export type ProductionEditorCandidate = { id: string; name: string; timelineVersion: number; updatedAt: string; exported: boolean }
export type ProductionInternalConversation = { id: string; title: string; updatedAt: string }
export type ProductionCenterSnapshot = {
  projectId: string
  data: Omit<ProductionCenterData, 'artworks'> & { artworks: ProductionArtworkView[] }
  flow: ProductionFlowStatus | null
  flowCandidates: ProductionFlowCandidate[]
  editors: ProductionEditorCandidate[]
  conversations: ProductionInternalConversation[]
  lipsyncCount: number
}
export type ProductionCenterAction =
  | { kind: 'link_flow'; flowProjectId: string }
  | { kind: 'choose_editor'; editorProjectId: string }
  | { kind: 'add_conversation'; name: string; url: string; provider: string }
  | { kind: 'remove_conversation'; id: string }
  | { kind: 'select_artwork'; id: string }
  | { kind: 'remove_artwork'; id: string }
  | { kind: 'save_publication'; publication: ProductionPublicationDraft }
/** Private conversation links are opened in the user's normal browser, never shared or fetched by Atlas. */
export function normalizeProductionConversationUrl(input: string): string {
  const raw = input.trim()
  if (raw.length > 4096) throw new Error('Link muito longo.')
  let url: URL
  try { url = new URL(raw) } catch { throw new Error('Cole um link HTTPS válido da conversa.') }
  if (url.protocol !== 'https:' || !url.hostname || url.username || url.password) throw new Error('Use um link HTTPS sem credenciais.')
  return url.href
}
export function detectProductionProvider(url: string): string {
  const host = new URL(url).hostname.toLowerCase()
  if (host === 'chatgpt.com' || host === 'chat.openai.com') return 'ChatGPT'
  if (host === 'claude.ai') return 'Claude'
  if (host === 'gemini.google.com') return 'Gemini'
  if (host === 'suno.com' || host === 'www.suno.com') return 'Suno'
  if (host === 'flow.google.com' || host === 'labs.google') return 'Google Flow'
  return host
}
export function nextArtworkSelection(data: ProductionCenterData, id: string): ProductionCenterData {
  const item = data.artworks.find(a => a.id === id)
  if (!item) throw new Error('Arte não pertence ao projeto.')
  return { ...data, [item.kind === 'thumbnail' ? 'primaryThumbnailId' : 'primaryCoverId']: item.id }
}
export function removeProductionArtwork(data: ProductionCenterData, id: string): ProductionCenterData {
  if (!data.artworks.some(a => a.id === id)) throw new Error('Arte não pertence ao projeto.')
  const removed = data.artworks.find(a => a.id === id)!
  const artworks = data.artworks.filter(a => a.id !== id)
  // A removed named image must not reappear on the next automatic scan. New content can still be imported.
  const dismissedAutoArtworks = [...new Set([...(data.dismissedAutoArtworks ?? []), removed.kind + ':' + removed.sha256])].slice(-500)
  return { ...data, artworks, dismissedAutoArtworks,
    primaryThumbnailId: data.primaryThumbnailId === id ? artworks.find(a => a.kind === 'thumbnail')?.id ?? null : data.primaryThumbnailId,
    primaryCoverId: data.primaryCoverId === id ? artworks.find(a => a.kind === 'cover')?.id ?? null : data.primaryCoverId,
  }
}
