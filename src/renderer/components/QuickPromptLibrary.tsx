import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  ArrowUpDown,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  CopyPlus,
  Folder,
  FolderPlus,
  Globe,
  Inbox,
  Layers,
  LayoutGrid,
  MessageSquareText,
  Pencil,
  Plus,
  Rows3,
  Search,
  Sparkles,
  Star,
  Trash2,
  X,
} from 'lucide-react'
import { ALL_PROMPT_TABS_ID, SHARED_PROMPT_TABS_ID } from '@shared/quickPrompts'
import type {
  CustomPrompt,
  CustomPromptTab,
  SharedPrompt,
  SharedPromptCatalogSnapshot,
} from '@shared/quickPrompts'
import quickActionsBg from '../assets/quick-actions-bg.jpg'
import { spotlightMove } from './bits/spotlight'
import { Button } from './Button'
import { Input } from './Input'
import { Select } from './Select'
import { Textarea } from './Textarea'
import { ConfirmDialog, Modal } from './Modal'
import { getAtlasApi } from '../lib/api'
import { notifyPromptsChanged, onPromptsChanged } from '../lib/promptEvents'
import { useToast } from './Toast'
import { cn, formatRelativeDate } from '../lib/utils'

const TAB_STORAGE_KEY = 'atlas.quickPrompts.subTab'
const LAYOUT_STORAGE_KEY = 'atlas.quickPrompts.layout'
const SORT_STORAGE_KEY = 'atlas.quickPrompts.sort'
const LEGACY_TABS = new Set(['image', 'animation', 'custom'])
const FAVORITES_PROMPT_TABS_ID = 'favorites'
const UNTABBED_PROMPT_TABS_ID = 'untabbed'

type PromptLayoutMode = 'grid' | 'list'
type PromptSortMode = 'favorites' | 'recent' | 'alpha'

const EMPTY_PROMPT_FORM = { name: '', tabId: '', text: '', scope: 'global', isPublic: false }
const EMPTY_SHARED_CATALOG: SharedPromptCatalogSnapshot = {
  configured: true,
  authorId: null,
  items: [],
}
const EMPTY_TAB_FORM = { name: '' }

function readStoredTab(): string {
  try {
    const value = window.localStorage.getItem(TAB_STORAGE_KEY)
    if (!value || LEGACY_TABS.has(value)) return ALL_PROMPT_TABS_ID
    return value
  } catch {
    return ALL_PROMPT_TABS_ID
  }
}

function readStoredLayout(): PromptLayoutMode {
  try {
    return window.localStorage.getItem(LAYOUT_STORAGE_KEY) === 'list' ? 'list' : 'grid'
  } catch {
    return 'grid'
  }
}

function readStoredSort(): PromptSortMode {
  try {
    const value = window.localStorage.getItem(SORT_STORAGE_KEY)
    if (value === 'recent' || value === 'alpha') return value
    return 'favorites'
  } catch {
    return 'favorites'
  }
}

function parseTabParam(value: string | null | undefined): string | null {
  if (!value || LEGACY_TABS.has(value)) return null
  return value
}

function isBuiltInTab(id: string): boolean {
  return (
    id === ALL_PROMPT_TABS_ID ||
    id === SHARED_PROMPT_TABS_ID ||
    id === FAVORITES_PROMPT_TABS_ID ||
    id === UNTABBED_PROMPT_TABS_ID
  )
}

function countLabel(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`
}

function isLongPrompt(text: string): boolean {
  return text.length > 220 || text.split('\n').length > 4
}

function countWords(text: string): number {
  const trimmed = text.trim()
  if (!trimmed) return 0
  return trimmed.split(/\s+/).length
}

function formatPromptMetrics(text: string): string {
  const words = countWords(text)
  const chars = text.length
  const wordsStr = `${new Intl.NumberFormat('pt-BR').format(words)} ${words === 1 ? 'palavra' : 'palavras'}`
  const charsStr = `${new Intl.NumberFormat('pt-BR').format(chars)} ${chars === 1 ? 'caractere' : 'caracteres'}`
  return `${wordsStr} · ${charsStr}`
}

/**
 * Biblioteca de Meus prompts: CRUD dos textos salvos e das sub-abas
 * que o usuário cria (lipsync, câmeras, etc.).
 */
export function QuickPromptLibrary({
  projectId,
  breadcrumb,
  copied,
  onCopied,
}: {
  projectId: string | null
  breadcrumb?: string
  copied: string | null
  onCopied: (key: string) => void
}) {
  const api = getAtlasApi()
  const { push, pushError } = useToast()
  const [searchParams, setSearchParams] = useSearchParams()
  const searchInputRef = useRef<HTMLInputElement>(null)

  const [query, setQuery] = useState('')
  const [ready, setReady] = useState(false)
  const [layoutMode, setLayoutMode] = useState<PromptLayoutMode>(readStoredLayout)
  const [sortMode, setSortMode] = useState<PromptSortMode>(readStoredSort)
  const [customPrompts, setCustomPrompts] = useState<CustomPrompt[]>([])
  const [tabs, setTabs] = useState<CustomPromptTab[]>([])
  const [favorites, setFavorites] = useState<string[]>([])
  const [sharedCatalog, setSharedCatalog] = useState<SharedPromptCatalogSnapshot>(EMPTY_SHARED_CATALOG)
  const [activeTabId, setActiveTabId] = useState(
    () => parseTabParam(searchParams.get('tab')) ?? readStoredTab(),
  )
  const [openIds, setOpenIds] = useState<Set<string>>(() => new Set())

  const [editing, setEditing] = useState<CustomPrompt | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [form, setForm] = useState(EMPTY_PROMPT_FORM)
  const [removing, setRemoving] = useState<CustomPrompt | null>(null)

  const [tabEditor, setTabEditor] = useState<CustomPromptTab | 'new' | null>(null)
  const [tabForm, setTabForm] = useState(EMPTY_TAB_FORM)
  const [removingTab, setRemovingTab] = useState<CustomPromptTab | null>(null)

  const favoriteSet = useMemo(() => new Set(favorites), [favorites])
  const tabById = useMemo(() => new Map(tabs.map((tab) => [tab.id, tab])), [tabs])
  const activeTab = isBuiltInTab(activeTabId) ? null : (tabById.get(activeTabId) ?? null)

  const load = useCallback(async () => {
    try {
      const [promptList, tabList, favoriteList, shared] = await Promise.all([
        api.quickPrompts.list({ projectId }),
        api.quickPrompts.listTabs(),
        api.quickPrompts.listFavorites(),
        api.quickPrompts.listShared().catch(() => EMPTY_SHARED_CATALOG),
      ])
      setCustomPrompts(promptList)
      setTabs(tabList)
      setFavorites(favoriteList)
      setSharedCatalog(shared)
    } finally {
      setReady(true)
    }
  }, [api, projectId])

  useEffect(() => {
    void load().catch((error) => pushError(error, 'Não foi possível carregar os prompts.'))
  }, [load, pushError])

  useEffect(() => {
    return onPromptsChanged(() => {
      void load().catch((error) => pushError(error, 'Não foi possível atualizar os prompts.'))
    })
  }, [load, pushError])

  useEffect(() => {
    const fromUrl = parseTabParam(searchParams.get('tab'))
    if (fromUrl) setActiveTabId(fromUrl)
  }, [searchParams])

  useEffect(() => {
    if (isBuiltInTab(activeTabId) || tabs.length === 0) return
    if (tabs.some((tab) => tab.id === activeTabId)) return
    setActiveTabId(ALL_PROMPT_TABS_ID)
    try {
      window.localStorage.setItem(TAB_STORAGE_KEY, ALL_PROMPT_TABS_ID)
    } catch {
      /* preferência de UI */
    }
    setSearchParams({}, { replace: true })
  }, [tabs, activeTabId, setSearchParams])

  // Atalho '/' foca a busca rapidamente quando nenhum campo de texto está ativo.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return
      const target = event.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return
      }
      event.preventDefault()
      searchInputRef.current?.focus()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  function changeLayout(next: PromptLayoutMode) {
    setLayoutMode(next)
    try {
      window.localStorage.setItem(LAYOUT_STORAGE_KEY, next)
    } catch {
      /* ignore */
    }
  }

  function cycleSortMode() {
    const order: PromptSortMode[] = ['favorites', 'recent', 'alpha']
    const next = order[(order.indexOf(sortMode) + 1) % order.length] ?? 'favorites'
    setSortMode(next)
    try {
      window.localStorage.setItem(SORT_STORAGE_KEY, next)
    } catch {
      /* ignore */
    }
  }

  const tabCounts = useMemo(() => {
    const byTab = new Map<string, number>()
    let untabbed = 0
    let favoriteCount = 0
    for (const prompt of customPrompts) {
      if (favoriteSet.has(prompt.id)) favoriteCount += 1
      if (prompt.tabId) byTab.set(prompt.tabId, (byTab.get(prompt.tabId) ?? 0) + 1)
      else untabbed += 1
    }
    return { byTab, untabbed, favorites: favoriteCount }
  }, [customPrompts, favoriteSet])

  const items = useMemo(() => {
    const term = query.trim().toLowerCase()
    const scoped =
      activeTabId === ALL_PROMPT_TABS_ID
        ? customPrompts
        : activeTabId === FAVORITES_PROMPT_TABS_ID
          ? customPrompts.filter((prompt) => favoriteSet.has(prompt.id))
          : activeTabId === UNTABBED_PROMPT_TABS_ID
            ? customPrompts.filter((prompt) => !prompt.tabId)
            : customPrompts.filter((prompt) => prompt.tabId === activeTabId)

    const filtered = term
      ? scoped.filter((prompt) => {
          const tabName = prompt.tabId ? (tabById.get(prompt.tabId)?.name ?? '') : ''
          return (
            prompt.name.toLowerCase().includes(term) ||
            prompt.text.toLowerCase().includes(term) ||
            tabName.toLowerCase().includes(term)
          )
        })
      : scoped

    const sorted = [...filtered]
    if (sortMode === 'alpha') {
      sorted.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' }))
      return sorted
    }
    if (sortMode === 'recent') {
      sorted.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      return sorted
    }
    // 'favorites': favoritos primeiro, mantendo a ordem mais recente dentro de cada grupo
    sorted.sort((a, b) => {
      const favDiff = Number(favoriteSet.has(b.id)) - Number(favoriteSet.has(a.id))
      if (favDiff !== 0) return favDiff
      return b.updatedAt.localeCompare(a.updatedAt)
    })
    return sorted
  }, [query, customPrompts, favoriteSet, activeTabId, tabById, sortMode])

  function selectTab(next: string) {
    setActiveTabId(next)
    try {
      window.localStorage.setItem(TAB_STORAGE_KEY, next)
    } catch {
      /* preferência de UI */
    }
    const params = new URLSearchParams(searchParams)
    if (next === ALL_PROMPT_TABS_ID) params.delete('tab')
    else params.set('tab', next)
    setSearchParams(params, { replace: true })
  }

  async function copy(text: string, key: string) {
    try {
      await api.system.copyText(text)
      onCopied(key)
      push('Texto copiado', 'success')
    } catch {
      push('Não foi possível copiar o prompt.', 'error')
    }
  }

  const savingPromptLockRef = useRef(false)
  const savingTabLockRef = useRef(false)
  const copyingSharedIdsRef = useRef(new Set<string>())

  async function addSharedToLibrary(item: SharedPrompt) {
    if (copyingSharedIdsRef.current.has(item.id)) return
    copyingSharedIdsRef.current.add(item.id)
    try {
      await api.quickPrompts.copyShared(item.id)
      push('Prompt adicionado à sua biblioteca.', 'success')
      notifyPromptsChanged()
    } catch (error) {
      pushError(error, 'Falha ao copiar o prompt público')
    } finally {
      copyingSharedIdsRef.current.delete(item.id)
    }
  }

  async function toggleFavorite(id: string) {
    const next = !favoriteSet.has(id)
    setFavorites((current) => (next ? [...current, id] : current.filter((item) => item !== id)))
    try {
      setFavorites(await api.quickPrompts.setFavorite(id, next))
    } catch (error) {
      setFavorites((current) => (next ? current.filter((item) => item !== id) : [...current, id]))
      pushError(error, 'Não foi possível atualizar o favorito.')
    }
  }

  function toggleOpen(id: string) {
    setOpenIds((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function openCreate() {
    setEditing(null)
    setForm({
      ...EMPTY_PROMPT_FORM,
      tabId: activeTab?.id ?? '',
    })
    setFormOpen(true)
  }

  function openDuplicate(prompt: CustomPrompt) {
    setEditing(null)
    setForm({
      name: `${prompt.name} (cópia)`,
      tabId: prompt.tabId ?? '',
      text: prompt.text,
      scope: prompt.projectId ? 'project' : 'global',
      isPublic: false,
    })
    setFormOpen(true)
  }

  function openEdit(prompt: CustomPrompt) {
    setEditing(prompt)
    setForm({
      name: prompt.name,
      tabId: prompt.tabId ?? '',
      text: prompt.text,
      scope: prompt.projectId ? 'project' : 'global',
      isPublic: prompt.isPublic,
    })
    setFormOpen(true)
  }

  function openCreateTab() {
    setTabEditor('new')
    setTabForm(EMPTY_TAB_FORM)
  }

  function openEditTab(tab: CustomPromptTab) {
    setTabEditor(tab)
    setTabForm({ name: tab.name })
  }

  async function savePrompt() {
    if (savingPromptLockRef.current) return
    savingPromptLockRef.current = true
    try {
      const payload = {
        name: form.name,
        text: form.text,
        tabId: form.tabId || null,
        projectId: form.scope === 'project' ? projectId : null,
      }
      const saved = editing
        ? await api.quickPrompts.update(editing.id, payload)
        : await api.quickPrompts.create(payload)
      if (!saved) throw new Error('Não foi possível salvar o prompt.')
      if (form.isPublic !== saved.isPublic) {
        await api.quickPrompts.setPublic(saved.id, form.isPublic)
      } else if (form.isPublic) {
        await api.quickPrompts.setPublic(saved.id, true)
      }
      push(editing ? 'Prompt atualizado.' : 'Prompt salvo.', 'success')
      setFormOpen(false)
      notifyPromptsChanged()
    } catch (error) {
      pushError(error, 'Falha ao salvar o prompt')
    } finally {
      savingPromptLockRef.current = false
    }
  }

  async function removePrompt() {
    if (!removing) return
    const target = removing
    setRemoving(null)
    try {
      await api.quickPrompts.remove(target.id)
      push('Prompt excluído.', 'success')
      notifyPromptsChanged()
    } catch (error) {
      pushError(error, 'Falha ao excluir o prompt')
    }
  }

  async function saveTab() {
    if (savingTabLockRef.current) return
    savingTabLockRef.current = true
    try {
      const name = tabForm.name.trim()
      if (tabEditor === 'new') {
        const created = await api.quickPrompts.createTab({ name })
        push('Aba criada.', 'success')
        setTabEditor(null)
        notifyPromptsChanged()
        selectTab(created.id)
        return
      }
      if (!tabEditor) return
      await api.quickPrompts.updateTab(tabEditor.id, { name })
      push('Aba atualizada.', 'success')
      setTabEditor(null)
      notifyPromptsChanged()
    } catch (error) {
      pushError(error, 'Falha ao salvar a aba')
    } finally {
      savingTabLockRef.current = false
    }
  }

  async function removeTab() {
    if (!removingTab) return
    const target = removingTab
    setRemovingTab(null)
    try {
      await api.quickPrompts.removeTab(target.id)
      push('Aba excluída.', 'success')
      if (activeTabId === target.id) selectTab(ALL_PROMPT_TABS_ID)
      notifyPromptsChanged()
      await load()
    } catch (error) {
      pushError(error, 'Falha ao excluir a aba')
    }
  }

  function handleFormKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault()
      void savePrompt()
    }
  }

  const tabSelectOptions = [
    { value: '', label: 'Sem aba (Todos)' },
    ...tabs.map((tab) => ({ value: tab.id, label: tab.name })),
  ]

  const viewingShared = activeTabId === SHARED_PROMPT_TABS_ID
  const viewingFavorites = activeTabId === FAVORITES_PROMPT_TABS_ID
  const viewingUntabbed = activeTabId === UNTABBED_PROMPT_TABS_ID
  const showUntabbed = tabCounts.untabbed > 0 || viewingUntabbed

  const sharedItems = useMemo(() => {
    const term = query.trim().toLowerCase()
    if (!term) return sharedCatalog.items
    return sharedCatalog.items.filter((item) => {
      return (
        item.name.toLowerCase().includes(term) ||
        item.text.toLowerCase().includes(term) ||
        (item.authorName ?? '').toLowerCase().includes(term) ||
        (item.tabName ?? '').toLowerCase().includes(term)
      )
    })
  }, [query, sharedCatalog.items])

  const shownCount = viewingShared ? sharedItems.length : items.length
  const summary = query.trim()
    ? countLabel(shownCount, 'resultado', 'resultados')
    : countLabel(shownCount, 'prompt', 'prompts')

  const sortLabel: Record<PromptSortMode, string> = {
    favorites: 'Favoritos no topo',
    recent: 'Mais recentes',
    alpha: 'Ordem A–Z',
  }

  const view = viewingShared
    ? {
        title: 'Comunidade · Públicos',
        description: 'Prompts compartilhados pela equipe e criadores do Atlas Studio',
        icon: <Globe className="h-4 w-4 text-accent" />,
      }
    : viewingFavorites
      ? {
          title: 'Favoritos',
          description: 'Seus prompts principais marcados com estrela para acesso imediato',
          icon: <Star className="h-4 w-4 fill-current text-[#e6c788]" />,
        }
      : viewingUntabbed
        ? {
            title: 'Sem coleção',
            description: 'Prompts aguardando organização em uma aba',
            icon: <Inbox className="h-4 w-4 text-muted" />,
          }
        : activeTab
          ? {
              title: activeTab.name,
              description: 'Coleção personalizada de prompts de produção',
              icon: <Folder className="h-4 w-4 text-accent" />,
            }
          : {
              title: 'Todos os prompts',
              description: 'Acervo completo da sua produção musical e audiovisual',
              icon: <Layers className="h-4 w-4 text-accent" />,
            }

  const emptyMessage = viewingShared
    ? query
      ? 'Nenhum prompt público encontrado'
      : 'Nenhum prompt público ainda'
    : viewingFavorites
      ? query
        ? 'Nenhum favorito encontrado'
        : 'Nenhum favorito ainda'
      : query
        ? 'Nenhum prompt encontrado'
        : activeTab
          ? `Nenhum prompt em “${activeTab.name}”`
          : viewingUntabbed
            ? 'Nenhum prompt sem aba'
            : 'Nenhum prompt criado ainda'

  const emptyHint = viewingShared
    ? query
      ? 'Tente outro nome, autor ou trecho do texto.'
      : sharedCatalog.configured
        ? 'Quando alguém marcar um prompt como público, ele aparece aqui.'
        : 'A biblioteca pública aparece quando o Supabase está configurado.'
    : viewingFavorites
      ? query
        ? 'Tente outro nome ou trecho do texto.'
        : 'Marque a estrela em seus melhores prompts para fixá-los aqui.'
      : query
        ? 'Tente outro nome, coleção ou trecho do texto.'
        : activeTab
          ? 'Crie um novo prompt diretamente nesta coleção ou mova um existente para cá.'
          : 'Salve prompts pelo chat da IA ou crie agora seu primeiro template de cena, imagem ou lipsync.'

  const searchPlaceholder = viewingShared
    ? 'Buscar por nome, autor ou texto...'
    : viewingFavorites
      ? 'Buscar nos favoritos...'
      : activeTab
        ? `Buscar em ${activeTab.name}...`
        : 'Buscar por título, coleção ou trecho...'

  const listEmpty = viewingShared ? sharedItems.length === 0 : items.length === 0
  const favoriteItems = items.filter((item) => favoriteSet.has(item.id))
  const otherItems = items.filter((item) => !favoriteSet.has(item.id))
  const showGroups =
    sortMode === 'favorites' &&
    !viewingShared &&
    !viewingFavorites &&
    favoriteItems.length > 0 &&
    otherItems.length > 0

  const latestActions = useRef({
    toggleFavorite,
    toggleOpen,
    selectTab,
    copy,
    openEdit,
    openDuplicate,
    setRemoving,
  })
  latestActions.current = {
    toggleFavorite,
    toggleOpen,
    selectTab,
    copy,
    openEdit,
    openDuplicate,
    setRemoving,
  }
  const cardActions = useMemo<PromptCardActions>(
    () => ({
      toggleFavorite: (id) => void latestActions.current.toggleFavorite(id),
      toggleExpanded: (id) => latestActions.current.toggleOpen(id),
      openTab: (tabId) => latestActions.current.selectTab(tabId ?? UNTABBED_PROMPT_TABS_ID),
      copy: (item) => void latestActions.current.copy(item.text, item.id),
      duplicate: (item) => latestActions.current.openDuplicate(item),
      edit: (item) => latestActions.current.openEdit(item),
      remove: (item) => latestActions.current.setRemoving(item),
    }),
    [],
  )

  const gridClassName =
    layoutMode === 'grid'
      ? 'grid grid-cols-1 gap-3 xl:grid-cols-2 items-start'
      : 'flex flex-col gap-2.5'

  function renderPrompt(item: CustomPrompt) {
    const tabName = item.tabId ? tabById.get(item.tabId)?.name : null
    return (
      <PromptCard
        key={item.id}
        item={item}
        tabName={tabName ?? null}
        favorite={favoriteSet.has(item.id)}
        copied={copied === item.id}
        expanded={openIds.has(item.id)}
        compactClamp={layoutMode === 'list'}
        actions={cardActions}
      />
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      {/* —— Cabeçalho Editorial & Estatísticas da Biblioteca —— */}
      <header className="home-v2-panel relative shrink-0 overflow-hidden rounded-[1.5rem] border border-border-soft/80 bg-[#071014] px-5 py-4 shadow-card sm:px-6 sm:py-5">
        <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
          <div
            className="absolute inset-y-0 right-0 w-[68%] opacity-55"
            style={{
              WebkitMaskImage: 'linear-gradient(to right, transparent 0%, black 48%)',
              maskImage: 'linear-gradient(to right, transparent 0%, black 48%)',
            }}
          >
            <img
              src={quickActionsBg}
              alt=""
              draggable={false}
              className="h-full w-full object-cover object-center"
            />
          </div>
          <div className="absolute inset-0 bg-gradient-to-r from-[#071014] via-[#071014]/90 to-[#071014]/60" />
          <div className="pointer-events-none absolute -left-16 -top-16 h-56 w-56 rounded-full bg-[radial-gradient(circle,rgb(53_191_155/0.16)_0%,transparent_70%)]" />
        </div>

        <div className="relative flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.22em] text-accent">
                <Sparkles className="h-3 w-3" />
                {breadcrumb ?? 'Estúdio · Prompts'}
              </span>
            </div>
            <h1 className="home-greeting mt-1 text-[1.75rem] leading-tight text-text sm:text-[2.1rem]">
              Biblioteca de Prompts
            </h1>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-muted sm:text-[13px]">
              Organize templates de imagem, enquadramento, iluminação e lipsync em coleções prontas para copiar em um clique.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 xl:justify-end">
            {/* Métricas rápidas */}
            <div className="hidden items-center gap-1.5 rounded-xl border border-white/[0.07] bg-bg/55 px-3 py-2 backdrop-blur-sm sm:flex">
              <StatPill label="Salvos" value={customPrompts.length} />
              <span className="h-4 w-px bg-white/[0.08]" aria-hidden />
              <StatPill label="Favoritos" value={tabCounts.favorites} highlight="gold" />
              <span className="h-4 w-px bg-white/[0.08]" aria-hidden />
              <StatPill label="Coleções" value={tabs.length} />
              <span className="h-4 w-px bg-white/[0.08]" aria-hidden />
              <StatPill label="Públicos" value={sharedCatalog.items.length} highlight="accent" />
            </div>

            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                className="h-10 border-white/[0.09] bg-bg/60 backdrop-blur-sm hover:bg-hover/80"
                icon={<FolderPlus className="h-4 w-4" />}
                onClick={openCreateTab}
              >
                Nova coleção
              </Button>
              <Button
                className="h-10 shadow-[inset_0_1px_0_rgb(255_255_255/0.25),0_10px_24px_-10px_rgb(53_191_155/0.65)]"
                icon={<Plus className="h-4 w-4" />}
                onClick={openCreate}
              >
                Novo prompt
              </Button>
            </div>
          </div>
        </div>
      </header>

      {/* —— Área Principal Dividida: Coleções + Painel de Prompts —— */}
      <div className="flex min-h-0 flex-1 flex-col gap-4 lg:flex-row">
        {/* Coluna Esquerda: Navegação de Coleções */}
        <aside className="flex shrink-0 flex-col overflow-hidden rounded-2xl border border-border-soft/85 bg-card/80 shadow-card backdrop-blur-sm lg:min-h-0 lg:w-[240px]">
          <nav
            role="tablist"
            aria-label="Coleções de prompts"
            className="sidebar-nav flex gap-1 overflow-x-auto p-2.5 lg:min-h-0 lg:flex-1 lg:flex-col lg:overflow-y-auto lg:p-3"
          >
            <p className="mb-1 hidden px-2 text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-2 lg:block">
              Visões
            </p>
            <NavButton
              active={activeTabId === ALL_PROMPT_TABS_ID}
              icon={<Layers className="h-4 w-4" />}
              label="Todos"
              count={customPrompts.length}
              onClick={() => selectTab(ALL_PROMPT_TABS_ID)}
            />
            <NavButton
              active={viewingFavorites}
              tone="gold"
              icon={<Star className={cn('h-4 w-4', (viewingFavorites || tabCounts.favorites > 0) && 'fill-current')} />}
              label="Favoritos"
              count={tabCounts.favorites}
              onClick={() => selectTab(FAVORITES_PROMPT_TABS_ID)}
            />
            <NavButton
              active={viewingShared}
              icon={<Globe className="h-4 w-4" />}
              label="Públicos"
              count={sharedCatalog.items.length}
              onClick={() => selectTab(SHARED_PROMPT_TABS_ID)}
            />
            {showUntabbed ? (
              <NavButton
                active={viewingUntabbed}
                icon={<Inbox className="h-4 w-4" />}
                label="Sem coleção"
                count={tabCounts.untabbed}
                onClick={() => selectTab(UNTABBED_PROMPT_TABS_ID)}
              />
            ) : null}

            <div className="mx-1 h-6 w-px shrink-0 self-center bg-border lg:hidden" aria-hidden />

            <div className="mb-1 mt-4 hidden items-center justify-between px-2 lg:flex">
              <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-2">
                Minhas coleções
              </p>
              <button
                type="button"
                title="Criar nova coleção"
                aria-label="Criar nova coleção"
                onClick={openCreateTab}
                className="inline-flex h-5 w-5 items-center justify-center rounded-md text-muted-2 transition-colors hover:bg-hover hover:text-accent"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>

            {tabs.length === 0 ? (
              <div className="hidden rounded-xl border border-dashed border-border-soft bg-bg/35 px-3 py-3 text-center lg:block">
                <p className="text-xs leading-relaxed text-muted-2">
                  Separe seus prompts por tema, artista, câmera ou lipsync.
                </p>
              </div>
            ) : (
              tabs.map((tab) => (
                <NavButton
                  key={tab.id}
                  active={activeTabId === tab.id}
                  icon={<Folder className="h-4 w-4" />}
                  label={tab.name}
                  count={tabCounts.byTab.get(tab.id) ?? 0}
                  onClick={() => selectTab(tab.id)}
                  onEdit={() => openEditTab(tab)}
                  onRemove={() => setRemovingTab(tab)}
                />
              ))
            )}

            <button
              type="button"
              onClick={openCreateTab}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-dashed border-border px-2.5 py-2 text-[12.5px] font-semibold text-muted transition-colors hover:border-accent/45 hover:bg-accent/[0.06] hover:text-accent lg:mt-2 lg:w-full lg:justify-center"
            >
              <FolderPlus className="h-3.5 w-3.5" />
              Nova coleção
            </button>
          </nav>
        </aside>

        {/* Coluna Direita: Barra de Comando + Grade/Lista de Prompts */}
        <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border-soft/85 bg-card/75 shadow-card">
          {/* Barra unificada de contexto, busca, ordenação e visualização */}
          <div className="flex shrink-0 flex-col gap-3 border-b border-border-soft/80 bg-elevated/35 px-4 py-3.5 sm:px-5 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/[0.06] bg-bg/65">
                {view.icon}
              </span>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 className="truncate text-[15px] font-semibold tracking-tight text-text">
                    {view.title}
                  </h2>
                  <span className="shrink-0 rounded-full border border-white/[0.07] bg-bg/60 px-2 py-0.5 text-[11px] font-medium tabular-nums text-muted">
                    {summary}
                  </span>
                </div>
                <p className="truncate text-xs text-muted-2">{view.description}</p>
              </div>

              {activeTab ? (
                <div className="ml-1 flex shrink-0 items-center gap-0.5">
                  <IconAction label="Renomear coleção" onClick={() => openEditTab(activeTab)}>
                    <Pencil className="h-3.5 w-3.5" />
                  </IconAction>
                  <IconAction label="Excluir coleção" danger onClick={() => setRemovingTab(activeTab)}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </IconAction>
                </div>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Campo de busca rápido com atalho '/' */}
              <div className="relative min-w-[200px] flex-1 sm:w-64 sm:flex-initial md:w-72">
                <Search className="pointer-events-none absolute left-3 top-1/2 z-10 h-3.5 w-3.5 -translate-y-1/2 text-muted-2" />
                <input
                  ref={searchInputRef}
                  type="text"
                  aria-label="Buscar prompts"
                  placeholder={searchPlaceholder}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  className={cn(
                    'h-9 w-full rounded-xl border border-border bg-bg/75 pl-9 text-xs text-text placeholder:text-muted-2',
                    'transition-[border-color,box-shadow] duration-200 hover:border-border-strong focus:border-accent/65 focus:outline-none',
                    query ? 'pr-8' : 'pr-9',
                  )}
                />
                {query ? (
                  <button
                    type="button"
                    aria-label="Limpar busca"
                    onClick={() => setQuery('')}
                    className="absolute right-1.5 top-1/2 z-10 inline-flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-lg text-muted-2 hover:bg-hover hover:text-text"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                ) : (
                  <kbd
                    aria-hidden
                    className="pointer-events-none absolute right-2.5 top-1/2 hidden -translate-y-1/2 rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 font-sans text-[10px] font-medium text-muted-2 sm:inline-block"
                  >
                    /
                  </kbd>
                )}
              </div>

              {/* Ordenação */}
              {!viewingShared ? (
                <button
                  type="button"
                  onClick={cycleSortMode}
                  title={`Ordenação atual: ${sortLabel[sortMode]}. Clique para alternar.`}
                  className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-border bg-bg/65 px-2.5 text-xs font-medium text-muted transition-colors hover:border-border-strong hover:text-text"
                >
                  <ArrowUpDown className="h-3.5 w-3.5 text-muted-2" />
                  <span className="hidden md:inline">{sortLabel[sortMode]}</span>
                </button>
              ) : null}

              {/* Alternador Grade / Lista */}
              <div
                role="group"
                aria-label="Modo de exibição"
                className="inline-flex h-9 shrink-0 items-center rounded-xl border border-border bg-bg/65 p-0.5"
              >
                <button
                  type="button"
                  aria-label="Exibir em grade"
                  aria-pressed={layoutMode === 'grid'}
                  title="Exibir em grade"
                  onClick={() => changeLayout('grid')}
                  className={cn(
                    'inline-flex h-7 w-7 items-center justify-center rounded-lg transition-colors',
                    layoutMode === 'grid'
                      ? 'bg-accent-subtle text-accent shadow-xs'
                      : 'text-muted-2 hover:text-text',
                  )}
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="Exibir em lista"
                  aria-pressed={layoutMode === 'list'}
                  title="Exibir em lista"
                  onClick={() => changeLayout('list')}
                  className={cn(
                    'inline-flex h-7 w-7 items-center justify-center rounded-lg transition-colors',
                    layoutMode === 'list'
                      ? 'bg-accent-subtle text-accent shadow-xs'
                      : 'text-muted-2 hover:text-text',
                  )}
                >
                  <Rows3 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>

          {/* Conteúdo rolável dos cards */}
          <div className="sidebar-nav min-h-0 flex-1 overflow-y-auto p-3.5 sm:p-5">
            {!ready ? (
              <div className={gridClassName} aria-hidden>
                <div className="atlas-skeleton h-40 rounded-2xl border border-border-soft" />
                <div className="atlas-skeleton h-40 rounded-2xl border border-border-soft" />
                <div className="atlas-skeleton h-40 rounded-2xl border border-border-soft" />
                <div className="atlas-skeleton h-40 rounded-2xl border border-border-soft" />
              </div>
            ) : listEmpty ? (
              <div className="flex h-full min-h-[280px] flex-col items-center justify-center px-6 py-10 text-center">
                <div className="relative mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-accent/25 bg-accent-subtle/80 text-accent shadow-card">
                  <MessageSquareText className="h-6 w-6" />
                </div>
                <p className="text-base font-semibold tracking-tight text-text">{emptyMessage}</p>
                <p className="mt-1.5 max-w-md text-xs leading-relaxed text-muted">{emptyHint}</p>
                <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                  {query ? (
                    <Button variant="secondary" onClick={() => setQuery('')}>
                      Limpar busca
                    </Button>
                  ) : null}
                  {!viewingShared && !viewingFavorites && !query ? (
                    <Button icon={<Plus className="h-4 w-4" />} onClick={openCreate}>
                      Criar primeiro prompt
                    </Button>
                  ) : null}
                </div>
              </div>
            ) : viewingShared ? (
              <div className={gridClassName}>
                {sharedItems.map((item) => {
                  const mine = Boolean(sharedCatalog.authorId && item.authorId === sharedCatalog.authorId)
                  return (
                    <SharedPromptCard
                      key={item.id}
                      item={item}
                      mine={mine}
                      copied={copied === item.id}
                      expanded={openIds.has(item.id)}
                      compactClamp={layoutMode === 'list'}
                      onToggleExpanded={() => toggleOpen(item.id)}
                      onCopy={() => void copy(item.text, item.id)}
                      onAdd={() => void addSharedToLibrary(item)}
                    />
                  )
                })}
              </div>
            ) : showGroups ? (
              <div className="space-y-5">
                <section>
                  <GroupLabel icon={<Star className="h-3 w-3 fill-current text-[#e6c788]" />} count={favoriteItems.length}>
                    Fixados nos favoritos
                  </GroupLabel>
                  <div className={gridClassName}>{favoriteItems.map(renderPrompt)}</div>
                </section>
                <section>
                  <GroupLabel count={otherItems.length}>Demais prompts</GroupLabel>
                  <div className={gridClassName}>{otherItems.map(renderPrompt)}</div>
                </section>
              </div>
            ) : (
              <div className={gridClassName}>{items.map(renderPrompt)}</div>
            )}
          </div>
        </section>
      </div>

      {/* —— Modal Criar / Editar Prompt —— */}
      <Modal
        open={formOpen}
        title={editing ? 'Editar prompt' : 'Novo prompt'}
        onClose={() => setFormOpen(false)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setFormOpen(false)}>
              Cancelar
            </Button>
            <Button onClick={() => void savePrompt()}>
              {editing ? 'Salvar alterações' : 'Salvar prompt'}
            </Button>
          </>
        }
      >
        <div className="space-y-4" onKeyDown={handleFormKeyDown}>
          <Input
            label="Título do prompt"
            placeholder="Ex.: Cantor close dramático no palco"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />

          <div className={cn('grid grid-cols-1 gap-3', projectId && 'sm:grid-cols-2')}>
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-muted">Coleção (aba)</span>
                <button
                  type="button"
                  onClick={openCreateTab}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-accent hover:text-accent-hover"
                >
                  <Plus className="h-3 w-3" />
                  Nova coleção
                </button>
              </div>
              <Select
                options={tabSelectOptions}
                value={form.tabId}
                onChange={(e) => setForm({ ...form, tabId: e.target.value })}
              />
            </div>

            {projectId ? (
              <Select
                label="Disponibilidade"
                options={[
                  { value: 'global', label: 'Todos os projetos de Música' },
                  { value: 'project', label: 'Somente este projeto' },
                ]}
                value={form.scope}
                onChange={(e) => setForm({ ...form, scope: e.target.value })}
              />
            ) : null}
          </div>

          <div>
            <Textarea
              label="Texto do prompt"
              autoGrow
              placeholder="Descreva sujeito, iluminação, lente, atmosfera e direção de cena..."
              className="min-h-[168px] font-mono text-[13px] leading-relaxed"
              value={form.text}
              onChange={(e) => setForm({ ...form, text: e.target.value })}
            />
            <div className="mt-1.5 flex items-center justify-between text-[11px] text-muted-2 tabular-nums">
              <span>{formatPromptMetrics(form.text)}</span>
              <span>Ctrl + Enter para salvar</span>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={form.isPublic}
            onClick={() => setForm({ ...form, isPublic: !form.isPublic })}
            className={cn(
              'flex w-full items-start justify-between gap-3 rounded-xl border px-3.5 py-3 text-left transition-colors',
              form.isPublic
                ? 'border-accent/40 bg-accent/[0.08]'
                : 'border-border-soft bg-elevated/55 hover:border-border',
            )}
          >
            <div className="flex items-start gap-2.5">
              <span
                className={cn(
                  'mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border',
                  form.isPublic
                    ? 'border-accent/30 bg-accent-subtle text-accent'
                    : 'border-border-soft bg-bg/60 text-muted-2',
                )}
              >
                <Globe className="h-4 w-4" />
              </span>
              <div>
                <span className="block text-sm font-medium text-text">Compartilhar em Públicos</span>
                <span className="mt-0.5 block text-xs leading-relaxed text-muted">
                  Outros criadores do Atlas poderão ver e copiar uma cópia deste prompt na aba Públicos.
                </span>
              </div>
            </div>
            <span
              className={cn(
                'mt-1 flex h-5 w-9 shrink-0 items-center rounded-full px-0.5 transition-colors',
                form.isPublic ? 'bg-accent' : 'bg-hover',
              )}
            >
              <span
                className={cn(
                  'h-4 w-4 rounded-full bg-white shadow-xs transition-transform',
                  form.isPublic && 'translate-x-4',
                )}
              />
            </span>
          </button>
        </div>
      </Modal>

      <Modal
        open={Boolean(tabEditor)}
        title={tabEditor === 'new' ? 'Nova coleção' : 'Renomear coleção'}
        onClose={() => setTabEditor(null)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setTabEditor(null)}>
              Cancelar
            </Button>
            <Button onClick={() => void saveTab()}>Salvar</Button>
          </>
        }
      >
        <Input
          label="Nome da coleção"
          placeholder="Ex.: Lipsync, Ângulos de câmera, Cenários..."
          value={tabForm.name}
          onChange={(e) => setTabForm({ name: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              void saveTab()
            }
          }}
        />
      </Modal>

      <ConfirmDialog
        open={Boolean(removing)}
        title="Excluir prompt"
        message={`O prompt "${removing?.name ?? ''}" será removido definitivamente.`}
        confirmLabel="Excluir"
        onConfirm={() => void removePrompt()}
        onClose={() => setRemoving(null)}
      />

      <ConfirmDialog
        open={Boolean(removingTab)}
        title="Excluir coleção"
        message={`A coleção "${removingTab?.name ?? ''}" será excluída. Os prompts dela continuam salvos em Todos.`}
        confirmLabel="Excluir"
        onConfirm={() => void removeTab()}
        onClose={() => setRemovingTab(null)}
      />
    </div>
  )
}

function StatPill({
  label,
  value,
  highlight,
}: {
  label: string
  value: number
  highlight?: 'gold' | 'accent'
}) {
  return (
    <div className="flex items-baseline gap-1.5 px-1.5">
      <span
        className={cn(
          'text-sm font-semibold tabular-nums',
          highlight === 'gold'
            ? 'text-[#e6c788]'
            : highlight === 'accent'
              ? 'text-accent'
              : 'text-text',
        )}
      >
        {value}
      </span>
      <span className="text-[11px] font-medium text-muted-2">{label}</span>
    </div>
  )
}

function NavButton({
  active,
  tone = 'default',
  icon,
  label,
  count,
  onClick,
  onEdit,
  onRemove,
}: {
  active: boolean
  tone?: 'default' | 'gold'
  icon: ReactNode
  label: string
  count: number
  onClick: () => void
  onEdit?: () => void
  onRemove?: () => void
}) {
  return (
    <div className="group/nav relative flex shrink-0 items-center lg:w-full">
      <button
        type="button"
        role="tab"
        aria-selected={active}
        title={label}
        onClick={onClick}
        className={cn(
          'relative inline-flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13px] font-medium transition-colors',
          active
            ? tone === 'gold'
              ? 'bg-[#e6c788]/12 text-[#e6c788]'
              : 'bg-accent-subtle/90 text-accent'
            : 'text-muted hover:bg-hover/70 hover:text-text',
        )}
      >
        {active ? (
          <span
            aria-hidden
            className={cn(
              ' hidden h-4 w-[3px] rounded-full lg:absolute lg:left-0 lg:block',
              tone === 'gold' ? 'bg-[#e6c788]' : 'bg-accent',
            )}
          />
        ) : null}
        <span
          className={cn(
            'shrink-0',
            active
              ? tone === 'gold'
                ? 'text-[#e6c788]'
                : 'text-accent'
              : tone === 'gold' && count > 0
                ? 'text-[#e6c788]/80'
                : 'text-muted-2',
          )}
        >
          {icon}
        </span>
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <span
          className={cn(
            'ml-1 rounded-md px-1.5 py-0.5 text-[11px] tabular-nums transition-opacity',
            (onEdit || onRemove) && 'lg:group-hover/nav:opacity-0',
            active
              ? tone === 'gold'
                ? 'bg-[#e6c788]/15 text-[#e6c788]'
                : 'bg-accent/15 text-accent'
              : 'text-muted-2',
          )}
        >
          {count}
        </span>
      </button>

      {onEdit || onRemove ? (
        <div className="pointer-events-none absolute right-1.5 hidden items-center gap-0.5 opacity-0 transition-opacity group-hover/nav:pointer-events-auto group-hover/nav:opacity-100 lg:flex">
          {onEdit ? (
            <button
              type="button"
              title={`Renomear ${label}`}
              aria-label={`Renomear ${label}`}
              onClick={(e) => {
                e.stopPropagation()
                onEdit()
              }}
              className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-elevated/90 text-muted-2 hover:text-text"
            >
              <Pencil className="h-3 w-3" />
            </button>
          ) : null}
          {onRemove ? (
            <button
              type="button"
              title={`Excluir ${label}`}
              aria-label={`Excluir ${label}`}
              onClick={(e) => {
                e.stopPropagation()
                onRemove()
              }}
              className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-elevated/90 text-muted-2 hover:text-danger"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

function GroupLabel({
  children,
  icon,
  count,
}: {
  children: string
  icon?: ReactNode
  count?: number
}) {
  return (
    <div className="mb-2.5 flex items-center gap-2 px-1">
      {icon}
      <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-2">
        {children}
      </p>
      {typeof count === 'number' ? (
        <span className="rounded-full bg-elevated px-2 py-0.5 text-[10px] font-semibold tabular-nums text-muted-2">
          {count}
        </span>
      ) : null}
      <span className="h-px flex-1 bg-border-soft/80" aria-hidden />
    </div>
  )
}

function MetaChip({
  children,
  icon,
  tone = 'neutral',
  onClick,
}: {
  children: ReactNode
  icon?: ReactNode
  tone?: 'neutral' | 'accent' | 'gold'
  onClick?: () => void
}) {
  const className = cn(
    'inline-flex max-w-full items-center gap-1 truncate rounded-md border px-1.5 py-0.5 text-[10.5px] font-medium transition-colors',
    tone === 'accent'
      ? 'border-accent/25 bg-accent-subtle/80 text-accent'
      : tone === 'gold'
        ? 'border-[#e6c788]/25 bg-[#e6c788]/10 text-[#e6c788]'
        : 'border-white/[0.06] bg-bg/65 text-muted',
  )
  if (!onClick) {
    return (
      <span className={className}>
        {icon}
        <span className="truncate">{children}</span>
      </span>
    )
  }
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(className, 'hover:border-accent/35 hover:text-text')}
    >
      {icon}
      <span className="truncate">{children}</span>
    </button>
  )
}

function IconAction({
  label,
  onClick,
  children,
  danger = false,
}: {
  label: string
  onClick: () => void
  children: ReactNode
  danger?: boolean
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cn(
        'inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-2 transition-colors hover:bg-hover hover:text-text',
        danger && 'hover:bg-danger/12 hover:text-danger',
      )}
    >
      {children}
    </button>
  )
}

function PromptBody({
  text,
  expanded,
  compactClamp = false,
  onToggle,
}: {
  text: string
  expanded: boolean
  compactClamp?: boolean
  onToggle: () => void
}) {
  const long = isLongPrompt(text)
  return (
    <div className="mt-3">
      <div
        onClick={long ? onToggle : undefined}
        className={cn(
          'relative overflow-hidden rounded-xl border border-white/[0.06] bg-[#0a1016]/90 px-3.5 py-3 transition-colors',
          long && 'cursor-pointer hover:border-white/[0.11]',
        )}
      >
        <p
          className={cn(
            'whitespace-pre-wrap break-words font-mono text-[12.5px] leading-[1.65] text-text/88',
            long && !expanded && (compactClamp ? 'line-clamp-3' : 'line-clamp-4'),
          )}
        >
          {text}
        </p>
        {long && !expanded ? (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-[#0a1016] to-transparent"
          />
        ) : null}
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 px-0.5">
        <p className="text-[11px] tabular-nums text-muted-2">{formatPromptMetrics(text)}</p>
        {long ? (
          <button
            type="button"
            onClick={onToggle}
            className="inline-flex items-center gap-1 text-xs font-semibold text-accent transition-colors hover:text-accent-hover"
          >
            {expanded ? (
              <>
                Recolher
                <ChevronUp className="h-3.5 w-3.5" />
              </>
            ) : (
              <>
                Ver completo
                <ChevronDown className="h-3.5 w-3.5" />
              </>
            )}
          </button>
        ) : null}
      </div>
    </div>
  )
}

type PromptCardActions = {
  toggleFavorite: (id: string) => void
  toggleExpanded: (id: string) => void
  openTab: (tabId: string | null) => void
  copy: (item: CustomPrompt) => void
  duplicate: (item: CustomPrompt) => void
  edit: (item: CustomPrompt) => void
  remove: (item: CustomPrompt) => void
}

/** Memoizado: favoritar/copiar/expandir um prompt não re-renderiza a biblioteca inteira. */
const PromptCard = memo(function PromptCard({
  item,
  tabName,
  favorite,
  copied,
  expanded,
  compactClamp,
  actions,
}: {
  item: CustomPrompt
  tabName: string | null
  favorite: boolean
  copied: boolean
  expanded: boolean
  compactClamp: boolean
  actions: PromptCardActions
}) {
  const onToggleFavorite = () => actions.toggleFavorite(item.id)
  const onToggleExpanded = () => actions.toggleExpanded(item.id)
  const onOpenTab = () => actions.openTab(item.tabId)
  const onCopy = () => actions.copy(item)
  const onDuplicate = () => actions.duplicate(item)
  const onEdit = () => actions.edit(item)
  const onRemove = () => actions.remove(item)

  return (
    <article
      onPointerMove={spotlightMove}
      className={cn(
        'atlas-spotlight group/card relative flex flex-col rounded-2xl border p-4 shadow-card transition-[border-color,background-color,box-shadow] duration-200',
        favorite
          ? 'border-[#d8b46e]/28 bg-gradient-to-b from-[#d8b46e]/[0.045] to-elevated/90 hover:border-[#d8b46e]/45'
          : 'border-border-soft bg-elevated/85 hover:border-border-strong',
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <button
            type="button"
            aria-label={favorite ? 'Desfavoritar prompt' : 'Favoritar prompt'}
            aria-pressed={favorite}
            title={favorite ? 'Remover dos favoritos' : 'Fixar nos favoritos'}
            onClick={onToggleFavorite}
            className={cn(
              'mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border transition-colors',
              favorite
                ? 'border-[#e6c788]/30 bg-[#e6c788]/12 text-[#e6c788]'
                : 'border-white/[0.05] bg-bg/50 text-muted-2 hover:border-white/12 hover:text-text',
            )}
          >
            <Star className={cn('h-4 w-4', favorite && 'fill-current')} />
          </button>

          <div className="min-w-0">
            <h3
              title={item.name}
              className="truncate text-[15px] font-semibold tracking-tight text-text"
            >
              {item.name}
            </h3>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              <MetaChip
                icon={<Folder className="h-3 w-3 opacity-75" />}
                onClick={onOpenTab}
              >
                {tabName ?? 'Sem coleção'}
              </MetaChip>
              {item.isPublic ? (
                <MetaChip tone="accent" icon={<Globe className="h-3 w-3" />}>
                  Público
                </MetaChip>
              ) : null}
              {item.projectId ? <MetaChip>Este projeto</MetaChip> : null}
              <span className="text-[11px] text-muted-2">{formatRelativeDate(item.updatedAt)}</span>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <div className="flex items-center gap-0.5 sm:opacity-75 sm:transition-opacity sm:group-hover/card:opacity-100">
            <IconAction label="Duplicar prompt" onClick={onDuplicate}>
              <CopyPlus className="h-3.5 w-3.5" />
            </IconAction>
            <IconAction label="Editar prompt" onClick={onEdit}>
              <Pencil className="h-3.5 w-3.5" />
            </IconAction>
            <IconAction label="Excluir prompt" danger onClick={onRemove}>
              <Trash2 className="h-3.5 w-3.5" />
            </IconAction>
          </div>

          <button
            type="button"
            onClick={onCopy}
            className={cn(
              'atlas-press ml-1 inline-flex h-8 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors',
              copied
                ? 'border-accent bg-accent text-on-accent shadow-[0_6px_18px_-6px_rgb(53_191_155/0.7)]'
                : 'border-accent/30 bg-accent/12 text-accent hover:border-accent hover:bg-accent hover:text-on-accent',
            )}
          >
            {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? 'Copiado' : 'Copiar'}
          </button>
        </div>
      </div>

      <PromptBody
        text={item.text}
        expanded={expanded}
        compactClamp={compactClamp}
        onToggle={onToggleExpanded}
      />
    </article>
  )
})

function SharedPromptCard({
  item,
  mine,
  copied,
  expanded,
  compactClamp,
  onToggleExpanded,
  onCopy,
  onAdd,
}: {
  item: SharedPrompt
  mine: boolean
  copied: boolean
  expanded: boolean
  compactClamp: boolean
  onToggleExpanded: () => void
  onCopy: () => void
  onAdd: () => void
}) {
  return (
    <article
      onPointerMove={spotlightMove}
      className="atlas-spotlight flex flex-col rounded-2xl border border-border-soft bg-elevated/85 p-4 shadow-card transition-colors hover:border-border-strong"
    >
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div className="min-w-0">
          <h3 className="truncate text-[15px] font-semibold tracking-tight text-text">
            {item.name}
          </h3>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <MetaChip icon={<Globe className="h-3 w-3 opacity-75" />}>
              {item.authorName || 'Autor anônimo'}
            </MetaChip>
            {item.tabName ? (
              <MetaChip icon={<Folder className="h-3 w-3 opacity-75" />}>{item.tabName}</MetaChip>
            ) : null}
            {mine ? <MetaChip tone="accent">Seu</MetaChip> : null}
            <span className="text-[11px] text-muted-2">{formatRelativeDate(item.updatedAt)}</span>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={onCopy}
            className={cn(
              'atlas-press inline-flex h-8 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-semibold transition-colors',
              copied
                ? 'border-accent bg-accent text-on-accent'
                : 'border-border bg-bg/60 text-muted hover:border-border-strong hover:text-text',
            )}
          >
            {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? 'Copiado' : 'Copiar'}
          </button>
          <Button
            variant="secondary"
            className="h-8 border-accent/30 bg-accent/12 px-3 text-xs text-accent hover:bg-accent hover:text-on-accent"
            onClick={onAdd}
          >
            Salvar nos meus
          </Button>
        </div>
      </div>
      <PromptBody
        text={item.text}
        expanded={expanded}
        compactClamp={compactClamp}
        onToggle={onToggleExpanded}
      />
    </article>
  )
}
