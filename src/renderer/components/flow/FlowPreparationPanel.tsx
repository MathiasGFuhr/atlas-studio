import { FlowMusicPreparationPanel } from './FlowMusicPreparationPanel'
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { ArrowRight, CheckCircle2, ClipboardPaste, Copy, FileText, FileUp, FolderSearch, Library, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { parseFlowPromptsForImport } from '@shared/scenePromptImport'
import { planFlowPreparation, preparedFlowImportEntries, type PreparedFlowSceneStatus } from '@shared/flowPreparation'
import type { FlowBatchImportEntry, FlowVideoBatch } from '@shared/flowVideo'
import type { LipSyncSceneImagesSnapshot } from '@shared/lipSyncRefs'
import { getAtlasApi } from '../../lib/api'
import { canAutoImportFlowSource, onFlowSourceChanged, readFlowSource, writeFlowSource } from '../../lib/flowPromptSource'
import { cn } from '../../lib/utils'
import { Button } from '../Button'
import { ConfirmDialog } from '../Modal'
import { SavedPromptPicker } from '../SavedPromptPicker'
import { useToast } from '../Toast'

const STATUS: Record<PreparedFlowSceneStatus, { label: string; tone: string }> = {
  ready: { label: 'Imagem existente', tone: 'text-success' },
  in_flow: { label: 'Já no Atlas Flow', tone: 'text-info' },
  conflict: { label: 'Número ocupado', tone: 'text-caution' },
  new: { label: 'Pronta para adicionar', tone: 'text-muted' },
}

/** A preparação não faz uploads, solicitações ao provedor ou gerações. */
export function FlowPreparationPanel({
  projectId, batches, activeBatch, onSelectBatch, onCreateBatch, onImport, onCreateMusicScenes,
}: {
  projectId: string
  batches: FlowVideoBatch[]
  activeBatch: FlowVideoBatch | null
  onSelectBatch: (id: string) => void
  onCreateBatch: () => Promise<void>
  onImport: (entries: FlowBatchImportEntry[]) => Promise<void>
  onCreateMusicScenes: (title: string, mode: 'image_only' | 'direct_video', entries: FlowBatchImportEntry[]) => Promise<void>
}) {
  const api = getAtlasApi()
  const { push, pushError } = useToast()
  const [preparationMode, setPreparationMode] = useState<'script' | 'music'>('script')
  const [source, setSource] = useState(() => readFlowSource(projectId))
  const sourceRef = useRef(source)
  const changedLocally = useRef(false)
  const searchingRef = useRef(false)
  const [searching, setSearching] = useState(false)
  const [loadedFile, setLoadedFile] = useState<string | null>(null)
  const [images, setImages] = useState<LipSyncSceneImagesSnapshot | null>(null)
  const [checkError, setCheckError] = useState(false)
  const [checking, setChecking] = useState(true)
  const [dragging, setDragging] = useState(false)
  const [filter, setFilter] = useState<'all' | 'new'>('all')
  const [busy, setBusy] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [replacement, setReplacement] = useState<string | null>(null)
  const [confirmClear, setConfirmClear] = useState(false)
  const mounted = useRef(true)
  const lock = useRef(false)
  const prompts = useMemo(() => parseFlowPromptsForImport(source), [source])
  const scenes = useMemo(() => planFlowPreparation(prompts, batches, activeBatch?.id ?? null,
    images?.lipsyncScenes ?? [], images?.folderSceneNumbers ?? []), [prompts, batches, activeBatch?.id, images])
  const entries = useMemo(() => preparedFlowImportEntries(scenes), [scenes])
  const readyCount = scenes.filter(s => s.status === 'ready').length
  const existingCount = scenes.filter(s => s.status === 'in_flow' || s.status === 'conflict').length
  const displayed = filter === 'all' ? scenes : scenes.filter(s => s.status === 'new')

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  useEffect(() => onFlowSourceChanged(id => {
    if (id === projectId) {
      const saved = readFlowSource(projectId)
      if (sourceRef.current !== saved) setLoadedFile(null)
      sourceRef.current = saved
      setSource(saved)
    }
  }), [projectId])

  const checkImages = useCallback(async () => {
    setChecking(true)
    setCheckError(false)
    try {
      const next = await api.lipSyncRefs.watchSceneImages(projectId)
      if (mounted.current && next?.projectId === projectId) setImages(next)
      else if (mounted.current) setCheckError(true)
    } catch {
      if (mounted.current) setCheckError(true)
    } finally {
      if (mounted.current) setChecking(false)
    }
  }, [api, projectId])
  useEffect(() => {
    void checkImages()
    const unsubscribe = api.lipSyncRefs.onSceneImagesChanged(next => {
      if (mounted.current && next.projectId === projectId) {
        setImages(next)
        setCheckError(false)
      }
    })
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && !lock.current) void checkImages()
    }, 15_000)
    return () => {
      unsubscribe()
      window.clearInterval(timer)
      void api.lipSyncRefs.watchSceneImages(null).catch(() => undefined)
    }
  }, [api, checkImages, projectId])

  const updateSource = useCallback((text: string, fileName: string | null = null) => {
    changedLocally.current = true
    sourceRef.current = text
    setSource(text)
    setLoadedFile(fileName)
    writeFlowSource(text, projectId)
  }, [projectId])

  const receiveText = useCallback((text: string) => {
    const clean = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
    if (!clean.trim()) { push('O documento está vazio.'); return }
    if (sourceRef.current.trim() && sourceRef.current !== clean) setReplacement(clean)
    else updateSource(clean)
  }, [push, updateSource])

  // Não depende de visitar o LipSync. Procura a pasta vinculada enquanto ainda não há
  // um roteiro escolhido (inclusive se o documento chegar depois de abrir a tela).
  const searchProjectFolder = useCallback(async (manual: boolean) => {
    const eligible = () => !changedLocally.current && !sourceRef.current.trim() && canAutoImportFlowSource(projectId)
    if (searchingRef.current || lock.current || (!manual && !eligible())) return
    searchingRef.current = true
    setSearching(true)
    try {
      const doc = await api.lipSyncRefs.getFlowProjectPromptDocument(projectId)
      if (!mounted.current) return
      if (!doc) {
        if (manual) push('Nenhum roteiro Flow encontrado na pasta vinculada. Use um .txt ou .md com blocos FLOW — IMAGEM.')
        return
      }
      if (manual && sourceRef.current.trim() && sourceRef.current !== doc.text) {
        receiveText(doc.text)
      } else if (manual || eligible()) {
        updateSource(doc.text, doc.fileName)
      }
    } catch (error) {
      if (manual && mounted.current) pushError(error, 'Não foi possível buscar o roteiro na pasta do projeto.')
    } finally {
      searchingRef.current = false
      if (mounted.current) setSearching(false)
    }
  }, [api, projectId, push, pushError, receiveText, updateSource])

  useEffect(() => {
    if (preparationMode !== 'script') return
    void searchProjectFolder(false)
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void searchProjectFolder(false)
    }, 15_000)
    return () => window.clearInterval(timer)
  }, [preparationMode, searchProjectFolder])

  async function paste() {
    try { receiveText(await api.system.readText()) }
    catch (error) { pushError(error, 'Não foi possível ler a área de transferência.') }
  }

  async function importFile() {
    try {
      const doc = await api.dialog.selectTextDocument({ projectId, title: 'Importar roteiro de cenas' })
      if (doc) receiveText(doc.text)
    } catch (error) { pushError(error, 'Não foi possível abrir o documento.') }
  }

  async function drop(event: DragEvent<HTMLElement>) {
    event.preventDefault()
    setDragging(false)
    if (lock.current) return
    const file = event.dataTransfer.files[0]
    if (!file) return
    if (!/\.(txt|md)$/i.test(file.name) || file.size > 2 * 1024 * 1024) {
      push('Escolha um documento .txt ou .md de até 2 MB.', 'error')
      return
    }
    try { receiveText(await file.text()) }
    catch (error) { pushError(error, 'Não foi possível importar o arquivo.') }
  }

  async function copy(text: string) {
    try { await api.system.copyText(text); push('Prompt copiado.', 'success') }
    catch (error) { pushError(error, 'Não foi possível copiar o prompt.') }
  }

  async function run(action: () => Promise<void>) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    try { await action() }
    catch (error) { pushError(error, 'Não foi possível concluir a preparação.') }
    finally { lock.current = false; if (mounted.current) setBusy(false) }
  }

  const tabs = <nav className="flex gap-1 border-b border-border-soft" aria-label="Modo de preparação">
    {([['script', 'Roteiro de imagens'], ['music', 'Análise e cortes da música']] as const).map(([id, label]) => <button key={id} type="button" aria-pressed={preparationMode === id} className={cn('border-b-2 px-4 py-2 text-sm font-medium', preparationMode === id ? 'border-accent text-text' : 'border-transparent text-muted hover:text-text')} onClick={() => setPreparationMode(id)}>{label}</button>)}
  </nav>
  if (preparationMode === 'music') return <div className="mx-auto flex w-full max-w-[1580px] flex-col gap-5 p-4 lg:p-6">{tabs}<FlowMusicPreparationPanel projectId={projectId} batches={batches} onCreateScenes={onCreateMusicScenes} /></div>
  return (
    <div className="mx-auto flex w-full max-w-[1580px] flex-col gap-5 p-4 lg:p-6" data-testid="flow-preparation">
      {tabs}
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tight text-text">Preparar cenas</h1>
          <p className="mt-1 max-w-xl text-sm text-muted">Importe o roteiro de imagens, confira o que já existe e adicione somente as cenas que faltam.</p>
        </div>
        <Button variant="secondary" icon={<RefreshCw className={cn('h-4 w-4', checking && 'animate-spin')} />} disabled={checking || busy} onClick={() => void checkImages()}>Verificar imagens</Button>
      </header>

      <div className="grid min-w-0 gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <section
          className={cn('flex min-w-0 flex-col rounded-xl border bg-surface', dragging ? 'border-accent' : 'border-border-soft')}
          onDragOver={e => { if (!busy && e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDragging(true) } }}
          onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false) }}
          onDrop={e => void drop(e)}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-soft px-4 py-3">
            <h2 className="flex items-center gap-2 text-sm font-semibold"><FileText className="h-4 w-4 text-muted" /> Roteiro de imagens</h2>
            <span className="text-xs text-muted-2">{prompts.length} {prompts.length === 1 ? 'cena' : 'cenas'}</span>
          </div>
          <div className="flex flex-wrap gap-2 p-3">
            <Button variant="secondary" className="px-3 text-xs" disabled={busy || searching} icon={<FolderSearch className="h-4 w-4" />} onClick={() => void searchProjectFolder(true)}>{searching ? 'Buscando…' : 'Buscar na pasta'}</Button>
            <Button variant="secondary" className="px-3 text-xs" disabled={busy} icon={<FileUp className="h-4 w-4" />} onClick={() => void importFile()}>Importar arquivo</Button>
            <Button variant="secondary" className="px-3 text-xs" disabled={busy} icon={<ClipboardPaste className="h-4 w-4" />} onClick={() => void paste()}>Colar</Button>
            <Button variant="secondary" className="px-3 text-xs" disabled={busy} icon={<Library className="h-4 w-4" />} onClick={() => setPickerOpen(true)}>Da biblioteca</Button>
            <Button variant="ghost" className="ml-auto px-2 text-xs" disabled={!source || busy} icon={<Trash2 className="h-4 w-4" />} onClick={() => setConfirmClear(true)} aria-label="Limpar documento" />
          </div>
          <div className="flex flex-1 flex-col px-3 pb-3">
            <label htmlFor="flow-preparation-document" className="sr-only">Roteiro de imagens</label>
            <textarea
              id="flow-preparation-document" value={source} disabled={busy}
              onChange={e => updateSource(e.target.value)}
              placeholder={'Cole ou arraste um documento .txt ou .md\n\n1- Prompt da primeira cena\n2- Prompt da segunda cena\n\nOu use um roteiro com blocos FLOW — IMAGEM.'}
              spellCheck={false}
              className="min-h-[300px] w-full flex-1 resize-y rounded-lg border border-border bg-input p-4 font-mono text-xs leading-relaxed text-text placeholder:text-muted-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent xl:min-h-[395px]"
            />
            <p role="status" className="mt-2 text-xs text-muted-2">
              {loadedFile ? `Importado da pasta: ${loadedFile}` : searching ? 'Buscando o roteiro na pasta vinculada…' : !source.trim() ? 'O Atlas busca o roteiro automaticamente na pasta deste projeto. Você também pode importar ou colar.' : 'O documento fica salvo somente neste projeto.'}
            </p>
          </div>
        </section>

        <section className="flex min-w-0 flex-col rounded-xl border border-border-soft bg-surface">
          <div className="border-b border-border-soft p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-sm font-semibold">Cenas identificadas</h2>
              <Button variant="ghost" className="px-2 text-xs" disabled={!entries.length || busy || checking || checkError} icon={<Copy className="h-3.5 w-3.5" />} onClick={() => void copy(entries.map(entry => `${entry.sceneNumber}- ${entry.imagePrompt}`).join('\n\n'))}>Copiar faltantes</Button>
              <div className="flex gap-1 rounded-lg bg-bg p-1" aria-label="Filtrar cenas">
                {(['all','new'] as const).map(value => <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)} className={cn('rounded-md px-3 py-1.5 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent', filter === value ? 'bg-elevated text-text' : 'text-muted hover:text-text')}>{value === 'all' ? 'Todas' : 'Faltantes'}</button>)}
              </div>
            </div>
            <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-xs text-muted">
              <span><strong className="font-semibold text-text tabular-nums">{scenes.length}</strong> no roteiro</span>
              <span><strong className="font-semibold text-success tabular-nums">{readyCount}</strong> com imagem</span>
              <span><strong className="font-semibold text-info tabular-nums">{existingCount}</strong> já cadastradas</span>
              <span><strong className="font-semibold text-accent tabular-nums">{entries.length}</strong> para adicionar</span>
            </div>
          </div>
          {!images && checking ? <p role="status" className="border-b border-border-soft px-4 py-2 text-xs text-muted">Verificando imagens na pasta e no Lipsync…</p> : null}
          {checkError ? <p role="alert" className="border-b border-caution/30 bg-caution/10 px-4 py-2 text-xs text-caution">Não foi possível verificar as imagens locais. Clique em Verificar imagens antes de adicionar.</p> : null}
          <div className="min-h-[300px] flex-1 overflow-auto xl:max-h-[460px]">
            {!displayed.length ? <div className="flex min-h-[280px] flex-col items-center justify-center gap-3 p-6 text-center">
              {prompts.length ? <CheckCircle2 className="h-8 w-8 text-success" /> : <FileText className="h-8 w-8 text-muted-2" />}
              <p className="text-sm font-semibold">{prompts.length ? 'Nenhuma cena faltante' : 'Nenhuma cena identificada'}</p>
              <p className="max-w-xs text-xs leading-relaxed text-muted">{prompts.length ? 'As cenas já têm imagens ou estão cadastradas. Escolha Todas para revisar.' : 'Os números e prompts aparecem aqui após importar ou colar o roteiro.'}</p>
            </div> : <ul className="divide-y divide-border-soft">
              {displayed.map((scene, index) => (
                <li key={`${scene.number}-${index}`} className="flex min-w-0 items-start gap-3 px-4 py-3">
                  <div className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-border-soft bg-bg text-sm font-semibold tabular-nums text-text">{String(scene.number).padStart(2, '0')}</div>
                  <div className="min-w-0 flex-1">
                    <span className={cn('block text-xs font-semibold', STATUS[scene.status].tone)}>{STATUS[scene.status].label}</span>
                    <p className="mt-1 break-words text-xs leading-relaxed text-muted" title={scene.text}>{scene.text}</p>
                  </div>
                  <button type="button" className="shrink-0 rounded-lg p-2 text-muted hover:bg-hover hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" aria-label={`Copiar cena ${scene.number}`} onClick={() => void copy(scene.text)}><Copy className="h-4 w-4" /></button>
                </li>
              ))}
            </ul>}
          </div>
        </section>
      </div>

      <footer className="sticky bottom-0 z-10 flex flex-wrap items-end justify-between gap-4 rounded-xl border border-border-soft bg-surface p-4">
        <div className="min-w-[230px] flex-1">
          <label htmlFor="flow-preparation-batch" className="mb-1.5 block text-xs font-semibold text-text">Lote de destino</label>
          <div className="flex max-w-lg flex-wrap items-center gap-2">
            <select id="flow-preparation-batch" className="h-10 min-w-[150px] flex-1 rounded-lg border border-border bg-input px-3 text-sm text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" value={activeBatch?.id ?? ''} disabled={busy} onChange={e => onSelectBatch(e.target.value)}>
              {!activeBatch ? <option value="">Nenhum lote selecionado</option> : null}
              {batches.map(batch => <option key={batch.id} value={batch.id}>{batch.title} · {batch.scenes.length} {batch.scenes.length === 1 ? 'cena' : 'cenas'}</option>)}
            </select>
            <Button variant="secondary" icon={<Plus className="h-4 w-4" />} disabled={busy} onClick={() => void run(onCreateBatch)}>Novo lote</Button>
          </div>
        </div>
        <div className="flex flex-col items-end gap-1.5">
          <Button disabled={busy || checking || checkError || !images || !activeBatch || entries.length === 0} icon={<ArrowRight className="h-4 w-4" />} onClick={() => void run(() => onImport(entries))}>
            {busy ? 'Aguarde…' : `Adicionar ${entries.length} ${entries.length === 1 ? 'cena' : 'cenas'} ao lote`}
          </Button>
          <span className="text-xs text-muted">Não inicia geração nem consome créditos.</span>
        </div>
      </footer>

      <SavedPromptPicker open={pickerOpen} projectId={projectId} onClose={() => setPickerOpen(false)} hint="Selecione os prompts que deseja transformar em cenas numeradas." onPick={items => {
        setPickerOpen(false)
        receiveText(items.map((item, i) => `${i + 1}- ${item.text.trim()}`).join('\n\n'))
      }} />
      <ConfirmDialog open={replacement !== null} title="Substituir roteiro?" message="O documento atual será substituído. Cenas e mídias que já estão no Atlas Flow não serão alteradas." confirmLabel="Substituir roteiro" onClose={() => setReplacement(null)} onConfirm={() => { if (replacement !== null) updateSource(replacement); setReplacement(null) }} />
      <ConfirmDialog open={confirmClear} title="Limpar roteiro?" message="Apenas o texto deste projeto será limpo. Nenhuma cena ou mídia será excluída. Use Buscar na pasta para recuperar o roteiro." confirmLabel="Limpar texto" onClose={() => setConfirmClear(false)} onConfirm={() => { updateSource(''); setConfirmClear(false) }} />
    </div>
  )
}
