import type {
  ContentRequest,
  FlowDiagnosticReport,
  SelectedFlowCardSummary,
  SerializedRefFile,
} from '../types'

const OVERLAY_ID = 'atlas-flow-lipsync-overlay'
const CONTENT_GUARD_KEY = '__atlasFlowLipSyncAdapterLoaded__'
const alreadyLoaded = Boolean((window as unknown as Record<string, unknown>)[CONTENT_GUARD_KEY])
if (!alreadyLoaded) {
  ;(window as unknown as Record<string, unknown>)[CONTENT_GUARD_KEY] = true
}

type SelectedCardEntry = {
  sceneNumber: number
  element: HTMLImageElement
  src: string
}

let lastSyncedRefKey: string | null = null
const preloadedFileNames = new Set<string>()
let selectionModeEnabled = false
let targetSceneNumber = 1
let maxSceneNumber = 99
const selectedCards = new Map<number, SelectedCardEntry>()
let overlayRoot: HTMLDivElement | null = null
let repaintScheduled = false

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function isVisible(el: Element | null | undefined): el is HTMLElement {
  if (!el || !(el instanceof HTMLElement)) return false
  const style = window.getComputedStyle(el)
  if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
    return false
  }
  const rect = el.getBoundingClientRect()
  return rect.width > 0 && rect.height > 0
}

/** Verifica presença no layout mesmo com opacity: 0 (botões revelados apenas via CSS :hover). */
function isInLayout(el: Element | null | undefined): el is HTMLElement {
  if (!el || !(el instanceof HTMLElement)) return false
  const style = window.getComputedStyle(el)
  if (style.display === 'none' || style.visibility === 'hidden') return false
  const rect = el.getBoundingClientRect()
  return rect.width > 0 && rect.height > 0
}

async function trustedHoverAt(x: number, y: number): Promise<boolean> {
  try {
    const res = (await chrome.runtime.sendMessage({
      type: 'BG_TRUSTED_HOVER',
      x: Math.round(x),
      y: Math.round(y),
    })) as { ok?: boolean } | undefined
    return Boolean(res?.ok)
  } catch {
    return false
  }
}

async function trustedTypeText(text: string): Promise<boolean> {
  try {
    const res = (await chrome.runtime.sendMessage({
      type: 'BG_TRUSTED_TYPE',
      text,
    })) as { ok?: boolean } | undefined
    return Boolean(res?.ok)
  } catch {
    return false
  }
}

async function trustedKey(key: 'Enter' | 'Escape' | 'Backspace' | 'ArrowDown'): Promise<boolean> {
  try {
    const res = (await chrome.runtime.sendMessage({
      type: 'BG_TRUSTED_KEY',
      key,
    })) as { ok?: boolean } | undefined
    return Boolean(res?.ok)
  } catch {
    return false
  }
}

async function trustedClickAt(x: number, y: number, hoverFirst = false): Promise<boolean> {
  try {
    const res = (await chrome.runtime.sendMessage({
      type: 'BG_TRUSTED_CLICK',
      x: Math.round(x),
      y: Math.round(y),
      hoverFirst,
    })) as { ok?: boolean } | undefined
    return Boolean(res?.ok)
  } catch {
    return false
  }
}

async function trustedClickElement(el: HTMLElement, hoverFirst = false): Promise<boolean> {
  const preRect = el.getBoundingClientRect()
  if (preRect.top < 0 || preRect.bottom > window.innerHeight) {
    el.scrollIntoView({ behavior: 'instant', block: 'center' })
  }
  const rect = el.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) {
    el.click()
    return false
  }
  const cx = rect.left + rect.width / 2
  const cy = rect.top + rect.height / 2
  const ok = await trustedClickAt(cx, cy, hoverFirst)
  if (!ok) {
    // Radix UI / menus modernos abrem em pointerdown/mousedown, não apenas .click()
    el.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, clientX: cx, clientY: cy }))
    el.dispatchEvent(new PointerEvent('pointerenter', { bubbles: false, clientX: cx, clientY: cy }))
    el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, clientX: cx, clientY: cy }))
    el.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        cancelable: true,
        button: 0,
        buttons: 1,
        clientX: cx,
        clientY: cy,
      }),
    )
    el.dispatchEvent(
      new MouseEvent('mousedown', {
        bubbles: true,
        cancelable: true,
        button: 0,
        buttons: 1,
        clientX: cx,
        clientY: cy,
      }),
    )
    el.dispatchEvent(
      new PointerEvent('pointerup', {
        bubbles: true,
        cancelable: true,
        button: 0,
        clientX: cx,
        clientY: cy,
      }),
    )
    el.dispatchEvent(
      new MouseEvent('mouseup', {
        bubbles: true,
        cancelable: true,
        button: 0,
        clientX: cx,
        clientY: cy,
      }),
    )
    el.click()
  }
  return ok
}

function labelOf(el: Element): string {
  const aria = el.getAttribute('aria-label') ?? ''
  const title = el.getAttribute('title') ?? ''
  const placeholder = el.getAttribute('placeholder') ?? ''
  const text = (el.textContent ?? '').trim()
  return `${aria} ${title} ${placeholder} ${text}`.replace(/\s+/g, ' ').trim().toLowerCase()
}

// ---------------------------------------------------------------------------
// 1. Localizadores semânticos do Flow (isolados num único lugar)
// ---------------------------------------------------------------------------

function findPromptComposer(): HTMLElement | null {
  const candidates: HTMLElement[] = []

  for (const el of document.querySelectorAll('textarea')) {
    if (isVisible(el)) candidates.push(el)
  }
  for (const el of document.querySelectorAll('[contenteditable="true"]')) {
    if (isVisible(el) && !el.closest(`#${OVERLAY_ID}`)) {
      candidates.push(el)
    }
  }

  if (candidates.length === 0) return null

  // 1) Prioriza match explícito do composer do Google Flow ("What do you want to create?" / "prompt")
  const explicitPromptPattern =
    /(what do you want to create|o que voc[eê] quer criar|describe what|descreva|prompt)/i
  const explicit = candidates.filter((el) => {
    const rect = el.getBoundingClientRect()
    if (rect.top < 120) return false
    const attr = `${labelOf(el)} ${el.getAttribute('data-placeholder') ?? ''}`
    return explicitPromptPattern.test(attr)
  })
  if (explicit.length > 0) {
    return explicit.sort((a, b) => b.getBoundingClientRect().top - a.getBoundingClientRect().top)[0] ?? null
  }

  // 2) Exclui o campo editável do título do projeto no topo da página (rect.top < 140)
  const nonHeader = candidates.filter((el) => el.getBoundingClientRect().top >= 140)
  const pool = nonHeader.length > 0 ? nonHeader : candidates

  pool.sort((a, b) => {
    const ra = a.getBoundingClientRect()
    const rb = b.getBoundingClientRect()
    const scoreA = ra.width * 1.2 + ra.top * 1.4 + (a.getAttribute('role') === 'textbox' ? 200 : 0)
    const scoreB = rb.width * 1.2 + rb.top * 1.4 + (b.getAttribute('role') === 'textbox' ? 200 : 0)
    return scoreB - scoreA
  })
  return pool[0] ?? null
}

const SUBMIT_BUTTON_PATTERN =
  /\b(start generation|iniciar gera[cç][aã]o|generation|generate|gerar|create|criar|send|enviar|submit|arrow_forward|arrow_upward)\b/i

function findComposerRoot(composer: HTMLElement | null): HTMLElement | null {
  if (!composer) return null
  let cur: HTMLElement | null = composer.parentElement
  let matched: HTMLElement | null = null
  let fallback: HTMLElement | null = null
  for (let depth = 0; depth < 9 && cur && cur !== document.body; depth += 1) {
    const rect = cur.getBoundingClientRect()
    const buttons = Array.from(cur.querySelectorAll('button')).filter(isVisible)
    if (buttons.some((b) => SUBMIT_BUTTON_PATTERN.test(labelOf(b))) && rect.width >= 300) {
      matched = cur
      // Sobe mais 1 nível se houver outro wrapper compacto do mesmo composer (ex.: que engloba a barra de miniaturas acima)
      const parent = cur.parentElement
      if (
        parent &&
        parent !== document.body &&
        parent.getBoundingClientRect().height <= 760 &&
        parent.getBoundingClientRect().width <= 960 &&
        parent.querySelectorAll('textarea, [contenteditable="true"]').length === 1
      ) {
        return parent
      }
      return matched
    }
    if (!fallback && buttons.length >= 2 && rect.height <= 760 && rect.width >= 300) {
      fallback = cur
    }
    cur = cur.parentElement
  }
  return fallback ?? composer.parentElement
}

function findSubmitButton(composer: HTMLElement | null): HTMLButtonElement | null {
  const scopes: ParentNode[] = []
  const root = findComposerRoot(composer)
  if (root) scopes.push(root)
  scopes.push(document.body)

  for (const scope of scopes) {
    const buttons = Array.from(scope.querySelectorAll('button')).filter(isVisible)
    // 1) Botão explícito com label/ícone de enviar/gerar ("iniciar geração arrow_forward")
    const matched = buttons.filter((btn) => SUBMIT_BUTTON_PATTERN.test(labelOf(btn)))
    if (matched.length > 0) {
      return matched[matched.length - 1]
    }
    if (scope !== document.body) {
      // 2) Fallback no composer: botão submit ou o mais à direita do composer
      const formBtn = buttons.find((btn) => btn.type === 'submit')
      if (formBtn) return formBtn
      if (composer && buttons.length > 0) {
        const near = buttons.sort(
          (a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right,
        )
        if (near[0]) return near[0]
      }
    }
  }
  return null
}

function findImageFileInput(): HTMLInputElement | null {
  const inputs: HTMLInputElement[] = []
  const collect = (root: Document | ShadowRoot | Element) => {
    for (const el of root.querySelectorAll<HTMLInputElement>('input[type="file"]')) {
      inputs.push(el)
    }
    for (const el of root.querySelectorAll('*')) {
      if (el.shadowRoot) collect(el.shadowRoot)
    }
  }
  collect(document)
  if (inputs.length === 0) return null
  const imageInput = inputs.find((inp) => {
    const accept = (inp.accept ?? '').toLowerCase()
    return !accept || accept.includes('image') || accept.includes('png') || accept.includes('jpeg')
  })
  return imageInput ?? inputs[0] ?? null
}

// ---------------------------------------------------------------------------
// 2. Contagem de gerações em andamento (janela deslizante 1..3)
// ---------------------------------------------------------------------------

function readVersionsPerPrompt(composerRoot: HTMLElement | null): number {
  if (!composerRoot) return 1
  for (const btn of composerRoot.querySelectorAll('button')) {
    if (!isVisible(btn)) continue
    const txt = (btn.textContent ?? '').trim()
    const match = txt.match(/\bx([1-4])\b/i)
    if (match?.[1]) return Number(match[1])
  }
  return 1
}

function countInFlightGenerations(): number {
  const countedCards = new Set<Element>()
  const composerRoot = findComposerRoot(findPromptComposer())
  const panelRoot = findAssetsPanelRoot()

  const isIgnored = (el: Element): boolean => {
    if (composerRoot && composerRoot.contains(el)) return true
    if (panelRoot && panelRoot.contains(el)) return true
    if (el.closest(`#${OVERLAY_ID}, header, nav`)) return true
    return false
  }

  const registerAncestor = (el: Element) => {
    if (isIgnored(el)) return
    let card: Element = el
    let cur: Element | null = el.parentElement
    for (let depth = 0; depth < 8 && cur && cur !== document.body; depth += 1) {
      const rect = cur.getBoundingClientRect()
      if (rect.width >= 100 && rect.height >= 80 && rect.width <= window.innerWidth * 0.72) {
        card = cur
        break
      }
      cur = cur.parentElement
    }
    countedCards.add(card)
  }

  // 1) Progressbars visíveis na galeria
  for (const bar of document.querySelectorAll('[role="progressbar"]')) {
    if (isVisible(bar)) registerAncestor(bar)
  }

  // 2) TreeWalker em nós de texto reais (pega "37%", "99%", "Gerando" em qualquer tag ou estrutura)
  const statusRegex =
    /^(?:\d{1,3}%|generating|gerando|creating|criando|queued|na fila|aguardando|processando|processing)\b/i
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  let node: Node | null = walker.nextNode()
  while (node) {
    const raw = (node.nodeValue ?? '').trim()
    if (raw.length > 0 && raw.length <= 24 && statusRegex.test(raw)) {
      const parent = node.parentElement
      if (parent && isVisible(parent)) {
        registerAncestor(parent)
      }
    }
    node = walker.nextNode()
  }

  if (countedCards.size === 0) return 0
  const versions = readVersionsPerPrompt(composerRoot)
  return Math.max(1, Math.ceil(countedCards.size / versions))
}

// ---------------------------------------------------------------------------
// 3. Detecção segura de bloqueios / limites / verificações (SEMPRE PAUSA)
// ---------------------------------------------------------------------------

function detectBlocker(): string | null {
  // Verifica iframe visível de desafio de verificação (nunca contorna — pausa para o usuário)
  for (const iframe of document.querySelectorAll('iframe')) {
    const src = (iframe.getAttribute('src') ?? '').toLowerCase()
    if (!src.includes('recaptcha') && !src.includes('challenge')) continue
    const rect = iframe.getBoundingClientRect()
    if (isVisible(iframe) && rect.width >= 120 && rect.height >= 120) {
      return 'O Google Flow exibiu uma verificação na tela. Resolva manualmente no Flow e clique em Retomar.'
    }
  }

  // Verifica alertas / dialogs visíveis de erro de cota, limite ou sessão
  const blockerPatterns: Array<{ pattern: RegExp; message: string }> = [
    {
      pattern: /(sign in|fazer login|session expired|sess[aã]o expirada)/i,
      message: 'Sessão do Google Flow desconectada. Faça login novamente no Flow e clique em Retomar.',
    },
    {
      pattern: /(too many|rate limit|limit reached|limite atingido|out of credits|sem cr[eé]ditos|queue is full|fila cheia)/i,
      message: 'O Google Flow avisou limite temporário ou falta de créditos. Verifique no Flow antes de retomar.',
    },
    {
      pattern: /(verify you are human|verifique que voc[eê] [eé] humano|unusual traffic)/i,
      message: 'Verificação humana solicitada pelo Google Flow. Resolva na aba do Flow e clique em Retomar.',
    },
  ]

  for (const el of document.querySelectorAll('[role="alert"], [role="dialog"], [aria-live="assertive"]')) {
    if (!isVisible(el)) continue
    const txt = (el.textContent ?? '').trim()
    if (!txt) continue
    for (const rule of blockerPatterns) {
      if (rule.pattern.test(txt)) return rule.message
    }
  }

  return null
}

// ---------------------------------------------------------------------------
// 4. Sincronizar referências (com cache para evitar re-upload repetido)
// ---------------------------------------------------------------------------

function base64ToFile(item: SerializedRefFile): File {
  const binary = atob(item.base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i)
  }
  return new File([bytes], item.name, { type: item.mime || 'image/png' })
}

function getVisibleComposerThumbs(composerRoot: HTMLElement | null): HTMLImageElement[] {
  if (!composerRoot) return []
  return Array.from(composerRoot.querySelectorAll<HTMLImageElement>('img')).filter((img) => {
    if (!isVisible(img)) return false
    const rect = img.getBoundingClientRect()
    return rect.width >= 24 && rect.height >= 24
  })
}

function countComposerIngredients(composerRoot: HTMLElement | null): number {
  if (!composerRoot) return 0
  const imgs = getVisibleComposerThumbs(composerRoot).length
  const chips = Array.from(composerRoot.querySelectorAll('button, [role="button"]')).filter((el) => {
    if (!isVisible(el)) return false
    return /\b(ingredient|ingrediente|remove.*media|remover.*m[ií]dia)\b/i.test(labelOf(el))
  }).length
  return Math.max(imgs, chips)
}

function findAddIngredientsButton(composerRoot: HTMLElement | null): HTMLButtonElement | null {
  const exactPattern =
    /(adicionar elementos [aà] caixa de comando|adicionar elementos|add ingredients to the prompt box|add ingredients|adicionar ingredientes|add media menu|add media|adicionar m[ií]dia)/i
  const broadPattern =
    /\b(add_photo_alternate|add_circle|upload|ingredient|refer[eê]ncia|elementos|attach|anexar)\b/i

  const scopes: ParentNode[] = composerRoot ? [composerRoot, document] : [document]
  for (const scope of scopes) {
    const buttons = Array.from(scope.querySelectorAll('button')).filter(isVisible)
    const exact = buttons.find((btn) => exactPattern.test(labelOf(btn)))
    if (exact) return exact
    const broad = buttons.find((btn) => {
      const lbl = labelOf(btn)
      return broadPattern.test(lbl) || lbl === '+' || lbl === 'add'
    })
    if (broad) return broad
  }
  return null
}

function findAssetsPanelRoot(): HTMLElement | null {
  const hasSearchOrList = /(pesquisar recursos|search assets|pesquisar elementos|tudo|imagens|envios|uploads)/i
  const hasAction =
    /(incluir no comando|add to prompt|adicionar ao prompt|adicionar ao comando|fazer upload|upload media)/i

  const candidates = Array.from(
    document.querySelectorAll('[role="dialog"], [role="menu"], [role="listbox"], section, div'),
  ).filter((el) => {
    if (!isVisible(el)) return false
    const rect = el.getBoundingClientRect()
    // Ignora wrappers pequenos de botão único (como o rodapé só de "Fazer upload")
    if (rect.width < 320 || rect.height < 240) return false
    if (rect.width > window.innerWidth * 0.96 && rect.height > window.innerHeight * 0.96) return false
    const lbl = labelOf(el)
    return hasSearchOrList.test(lbl) && hasAction.test(lbl)
  })

  // Menor container que engloba simultaneamente a lista/busca E o botão "Incluir no comando"
  candidates.sort((a, b) => {
    const ra = a.getBoundingClientRect()
    const rb = b.getBoundingClientRect()
    return ra.width * ra.height - rb.width * rb.height
  })
  return (candidates[0] as HTMLElement | undefined) ?? null
}

function hasComposerLoadingSpinner(composerRoot: HTMLElement | null): boolean {
  if (!composerRoot) return false
  for (const bar of composerRoot.querySelectorAll('[role="progressbar"], [aria-busy="true"]')) {
    if (isVisible(bar)) return true
  }
  const panel = findAssetsPanelRoot()
  if (panel) {
    for (const bar of panel.querySelectorAll('[role="progressbar"], [aria-busy="true"]')) {
      if (isVisible(bar)) return true
    }
  }
  return false
}

/**
 * Aguarda até ~35s o Google Flow terminar o upload e processamento de todas as imagens de referência
 * (miniaturas carregadas + nenhum spinner/progressbar ativo no composer).
 */
async function waitForReferencesLoaded(
  composerRoot: HTMLElement | null,
  expectedCount: number,
  beforeCount: number,
  timeoutMs = 35_000,
): Promise<boolean> {
  const targetCount = Math.max(expectedCount, beforeCount + expectedCount)
  const deadline = Date.now() + timeoutMs
  let stableSince: number | null = null

  while (Date.now() < deadline) {
    await sleep(450)
    const count = countComposerIngredients(composerRoot)
    const loading = hasComposerLoadingSpinner(composerRoot)

    // Confirma que todas as imagens anexadas também terminaram de decodificar (complete && naturalWidth > 0)
    const imgs = composerRoot ? Array.from(composerRoot.querySelectorAll('img')).filter(isVisible) : []
    const allDecoded = imgs.length === 0 || imgs.every((img) => img.complete && img.naturalWidth > 0)

    if (count >= targetCount && !loading && allDecoded) {
      if (stableSince === null) stableSince = Date.now()
      if (Date.now() - stableSince >= 900) return true
    } else {
      stableSince = null
    }
  }
  return countComposerIngredients(composerRoot) > beforeCount && !hasComposerLoadingSpinner(composerRoot)
}

function countGalleryImages(): number {
  const composerRoot = findComposerRoot(findPromptComposer())
  return Array.from(document.querySelectorAll<HTMLImageElement>('img')).filter((img) => {
    if (!isVisible(img)) return false
    if (composerRoot && composerRoot.contains(img)) return false
    if (img.closest(`#${OVERLAY_ID}, header, nav`)) return false
    const r = img.getBoundingClientRect()
    return r.width >= 80 && r.height >= 80
  }).length
}

/**
 * Executa UM ÚNICO upload (nunca repete em dois alvos!) usando <input type="file">
 * ou um único DragEvent('drop') no composer/área principal, e aguarda até 35s carregar.
 */
async function uploadFilesOnceToFlowLibrary(
  files: SerializedRefFile[],
  composerRoot: HTMLElement | null,
): Promise<{ ok: boolean; error?: string }> {
  if (files.length === 0) return { ok: true }

  const beforeGallery = countGalleryImages()
  const beforeComposer = countComposerIngredients(composerRoot)
  const dt = new DataTransfer()
  for (const f of files) dt.items.add(base64ToFile(f))

  // 1) Tenta localizar <input type="file"> (já montado ou após abrir o painel de elementos)
  let fileInput = findImageFileInput()
  let openedPanel = false
  if (!fileInput) {
    const addBtn = findAddIngredientsButton(composerRoot)
    if (addBtn) {
      addBtn.click()
      openedPanel = true
      const mountDeadline = Date.now() + 1800
      while (Date.now() < mountDeadline && !fileInput) {
        await sleep(200)
        fileInput = findImageFileInput()
      }
    }
  }

  if (fileInput) {
    fileInput.files = dt.files
    fileInput.dispatchEvent(new Event('input', { bubbles: true }))
    fileInput.dispatchEvent(new Event('change', { bubbles: true }))
  } else {
    if (openedPanel) {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await sleep(200)
      openedPanel = false
    }
    // 2) Exatamente UM único drop no composer (nunca em loop em 2 elementos para não duplicar!)
    const dropTarget = findPromptComposer() ?? composerRoot ?? document.body
    for (const type of ['dragenter', 'dragover', 'drop'] as const) {
      dropTarget.dispatchEvent(
        new DragEvent(type, {
          bubbles: true,
          cancelable: true,
          dataTransfer: dt,
        }),
      )
    }
  }

  // Aguarda até 35s o upload de todas as referências finalizar (~15s típico no Flow)
  const expectedAdded = files.length
  const deadline = Date.now() + 35_000
  let settledSince: number | null = null

  while (Date.now() < deadline) {
    await sleep(500)
    const nowGallery = countGalleryImages()
    const nowComposer = countComposerIngredients(composerRoot)
    const loading = hasComposerLoadingSpinner(composerRoot) || countInFlightGenerations() > 0

    const addedCount = Math.max(nowGallery - beforeGallery, nowComposer - beforeComposer)
    if (addedCount >= expectedAdded && !loading) {
      if (settledSince === null) settledSince = Date.now()
      if (Date.now() - settledSince >= 1500) {
        if (openedPanel) {
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
          await sleep(200)
        }
        return { ok: true }
      }
    } else {
      settledSince = null
    }
  }

  if (openedPanel) {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await sleep(200)
  }

  const finalAdded = Math.max(
    countGalleryImages() - beforeGallery,
    countComposerIngredients(composerRoot) - beforeComposer,
  )
  if (finalAdded > 0) {
    return { ok: true }
  }
  return {
    ok: false,
    error: 'Tempo limite aguardando o Flow carregar as referências. Confira na tela se elas apareceram e tente novamente.',
  }
}

/**
 * Fase 1: sobe TODAS as referências únicas do projeto UMA ÚNICA VEZ antes de iniciar os prompts.
 * Pula arquivos já presentes na biblioteca do projeto ou já enviados nesta sessão.
 */
async function preloadProjectReferences(
  files: SerializedRefFile[],
  force = false,
): Promise<{ ok: boolean; uploaded: number; skipped: number; error?: string }> {
  const composer = findPromptComposer()
  const composerRoot = findComposerRoot(composer)

  if (force) preloadedFileNames.clear()

  // Abre brevemente o painel de elementos para checar quais refs já existem no projeto do Flow
  const alreadyInFlow = new Set<string>(preloadedFileNames)
  const addBtn = findAddIngredientsButton(composerRoot)
  if (addBtn) {
    addBtn.click()
    await sleep(500)
    const panel = findAssetsPanelRoot()
    if (panel) {
      const panelText = (panel.textContent ?? '').toLowerCase()
      const panelLabels = Array.from(panel.querySelectorAll('[aria-label], [title], img[alt]'))
        .map((el) => `${el.getAttribute('aria-label') ?? ''} ${el.getAttribute('title') ?? ''} ${el.getAttribute('alt') ?? ''}`.toLowerCase())
        .join(' ')
      const haystack = `${panelText} ${panelLabels}`
      for (const f of files) {
        const stem = f.name.replace(/\.[^.]+$/, '').toLowerCase()
        if (haystack.includes(f.name.toLowerCase()) || haystack.includes(stem)) {
          alreadyInFlow.add(f.name.toLowerCase())
          preloadedFileNames.add(f.name.toLowerCase())
        }
      }
    }
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await sleep(200)
  }

  const missing = files.filter((f) => !alreadyInFlow.has(f.name.toLowerCase()))
  const skipped = files.length - missing.length
  if (missing.length === 0) {
    return { ok: true, uploaded: 0, skipped }
  }

  const uploadRes = await uploadFilesOnceToFlowLibrary(missing, composerRoot)
  if (!uploadRes.ok) {
    return { ok: false, uploaded: 0, skipped, error: uploadRes.error }
  }

  for (const f of missing) {
    preloadedFileNames.add(f.name.toLowerCase())
  }
  // Limpa tudo no composer antes de começar os prompts
  await clearComposerCompletely(composerRoot)
  return { ok: true, uploaded: missing.length, skipped }
}

/**
 * Limpa COMPLETAMENTE o composer antes de cada cena (texto + TODAS as miniaturas de referência),
 * usando "Apagar comando", isInLayout (suporta botões ocultos até :hover) e clique trusted CDP como fallback.
 */
function findTopRightClearButton(
  composerRoot: HTMLElement | null,
  addBtn: HTMLButtonElement | null,
  submitBtn: HTMLButtonElement | null,
): HTMLButtonElement | null {
  const clearPromptPattern = /(apagar comando|clear prompt|limpar comando|limpar prompt)/i
  const scopes: ParentNode[] = composerRoot ? [composerRoot, document] : [document]

  for (const scope of scopes) {
    const explicit = Array.from(scope.querySelectorAll('button')).find(
      (btn) =>
        isVisible(btn) &&
        btn !== addBtn &&
        btn !== submitBtn &&
        clearPromptPattern.test(labelOf(btn)),
    )
    if (explicit) return explicit
  }

  if (!composerRoot) return null
  const compRect = composerRoot.getBoundingClientRect()
  const closeIconPattern = /^(close|clear|fechar|limpar|apagar|×|✕|x)?$/i

  const candidates = Array.from(composerRoot.querySelectorAll('button')).filter((btn) => {
    if (!isVisible(btn) || btn === addBtn || btn === submitBtn) return false
    const r = btn.getBoundingClientRect()
    if (r.width < 18 || r.width > 52 || r.height < 18 || r.height > 52) return false
    // Botão circular × fica no canto superior direito da caixa de comando
    if (r.top > compRect.top + 96 || r.right < compRect.right - 96) return false
    const lbl = labelOf(btn)
    if (lbl === '+' || lbl === 'add' || /\b(agente|agent|nano|x[1-4])\b/i.test(lbl)) {
      return false
    }
    return closeIconPattern.test(lbl) || lbl.includes('close')
  })

  candidates.sort((a, b) => {
    const ra = a.getBoundingClientRect()
    const rb = b.getBoundingClientRect()
    // Prioriza o botão mais acima e mais à direita dentro do composer
    return (ra.top - rb.top) * 2 + (rb.right - ra.right)
  })
  return candidates[0] ?? null
}

/**
 * Limpa COMPLETAMENTE o composer antes de cada cena (texto + TODAS as miniaturas de referência),
 * usando o botão "Apagar comando" (× no canto superior direito) e fallback miniatura a miniatura.
 */
async function clearComposerCompletely(
  composerRoot: HTMLElement | null,
): Promise<{ ok: boolean; remainingThumbs: number }> {
  const composer = findPromptComposer()
  const addBtn = findAddIngredientsButton(composerRoot)
  const submitBtn = findSubmitButton(composer)
  const visibleThumbs = () => getVisibleComposerThumbs(composerRoot)

  const waitClearedAll = async (maxMs = 450): Promise<boolean> => {
    const end = Date.now() + maxMs
    while (Date.now() < end) {
      const thumbs = visibleThumbs().length
      const txt = composer ? readComposerText(composer).trim() : ''
      if (thumbs === 0 && txt.length === 0) return true
      await sleep(45)
    }
    const thumbs = visibleThumbs().length
    const txt = composer ? readComposerText(composer).trim() : ''
    return thumbs === 0 && txt.length === 0
  }

  const clickTopRightClear = async (): Promise<boolean> => {
    const clearBtn = findTopRightClearButton(composerRoot, addBtn, submitBtn)
    if (!clearBtn) return false
    await trustedClickElement(clearBtn, false)
    if (await waitClearedAll(280)) return true
    if (document.body.contains(clearBtn) && isVisible(clearBtn)) {
      clearBtn.click()
      return waitClearedAll(260)
    }
    return false
  }

  // 1) Tenta primeiro pelo × superior direito ("Apagar comando"), que limpa texto + chips juntos
  await clickTopRightClear()

  // 2) Fallback por miniatura: revela o (×) com hover real e clica especificamente no botão pequeno do (×)
  if (composerRoot && visibleThumbs().length > 0) {
    let consecutiveMisses = 0
    for (let attempt = 0; attempt < 14; attempt += 1) {
      const currentThumbs = visibleThumbs()
      if (currentThumbs.length === 0) break

      // Alterna índice se o primeiro falhou uma vez (evita travar em um chip que precisa de 2º toque)
      const targetIdx = consecutiveMisses % 2 === 1 && currentThumbs.length > 1 ? currentThumbs.length - 1 : 0
      const thumbImg = currentThumbs[targetIdx] ?? currentThumbs[0]

      let chipRoot: HTMLElement = thumbImg.parentElement ?? thumbImg
      for (
        let d = 0;
        d < 4 && chipRoot.parentElement && chipRoot.parentElement !== composerRoot;
        d += 1
      ) {
        const r = chipRoot.parentElement.getBoundingClientRect()
        if (r.width > 140 || r.height > 140) break
        chipRoot = chipRoot.parentElement
      }

      const imgRect = thumbImg.getBoundingClientRect()
      const cx = imgRect.left + imgRect.width / 2
      const cy = imgRect.top + imgRect.height / 2

      await trustedHoverAt(cx, cy)
      for (const ev of ['pointerenter', 'pointerover', 'mouseenter', 'mouseover', 'mousemove'] as const) {
        chipRoot.dispatchEvent(new PointerEvent(ev, { bubbles: true, clientX: cx, clientY: cy }))
        thumbImg.dispatchEvent(new MouseEvent(ev, { bubbles: true, clientX: cx, clientY: cy }))
      }
      await sleep(110)

      const findBestChipRemoveBtn = (): HTMLElement | undefined => {
        const btns = Array.from(chipRoot.querySelectorAll('button, [role="button"]')).filter(
          (btn): btn is HTMLElement => {
            if (btn === addBtn || btn === submitBtn) return false
            if (!isInLayout(btn)) return false
            const r = btn.getBoundingClientRect()
            // Apenas botões compactos de remoção (<= 46px), nunca o wrapper que abre o preview da imagem
            return r.width <= 46 && r.height <= 46
          },
        )
        btns.sort((a, b) => {
          const score = (el: HTMLElement) => {
            const lbl = labelOf(el)
            const hasExplicit = /\b(remove|remover|delete|excluir|close|fechar|cancel|clear)\b/i.test(lbl) ? 0 : 1
            const area = el.getBoundingClientRect().width * el.getBoundingClientRect().height
            return hasExplicit * 100000 + area
          }
          return score(a) - score(b)
        })
        if (btns[0]) return btns[0]

        const atCenter = document.elementFromPoint(cx, cy)
        const centerBtn = atCenter?.closest('button, [role="button"]') as HTMLElement | null
        if (centerBtn && centerBtn !== addBtn && centerBtn !== submitBtn && isInLayout(centerBtn)) {
          const r = centerBtn.getBoundingClientRect()
          if (r.width <= 52 && r.height <= 52) return centerBtn
        }
        return undefined
      }

      const beforeLen = currentThumbs.length
      const waitChipRemoved = async (ms = 260) => {
        const end = Date.now() + ms
        while (Date.now() < end) {
          if (visibleThumbs().length < beforeLen) return true
          await sleep(40)
        }
        return visibleThumbs().length < beforeLen
      }

      const removeBtn = findBestChipRemoveBtn()
      let removed = false
      if (removeBtn) {
        await trustedClickElement(removeBtn, false)
        removed = await waitChipRemoved(240)
        if (!removed && document.body.contains(removeBtn)) {
          removeBtn.click()
          removed = await waitChipRemoved(220)
        }
      }

      if (!removed) {
        await trustedClickAt(cx, cy, true)
        removed = await waitChipRemoved(240)
      }

      if (removed) {
        consecutiveMisses = 0
      } else {
        consecutiveMisses += 1
        // Tenta o × superior direito novamente caso o hover tenha estabilizado o estado
        if (consecutiveMisses >= 2 && (await clickTopRightClear())) {
          break
        }
        if (consecutiveMisses >= 3) break
      }
    }
  }

  // Garante também que o campo de texto esteja vazio
  const currentComposer = findPromptComposer()
  if (currentComposer && readComposerText(currentComposer).trim().length > 0) {
    setComposerText(currentComposer, '')
    await sleep(60)
    // Se ainda sobrou texto no Slate/Lexical, tenta o botão × superior direito mais uma vez
    if (readComposerText(currentComposer).trim().length > 0) {
      await clickTopRightClear()
    }
  }

  lastSyncedRefKey = null
  const remainingThumbs = visibleThumbs().length
  return {
    ok: remainingThumbs === 0,
    remainingThumbs,
  }
}

async function waitPanelItemsReady(panel: HTMLElement, maxMs = 1800): Promise<boolean> {
  const start = Date.now()
  while (Date.now() - start < maxMs) {
    if (!document.body.contains(panel)) return false
    const hasAssetImg = Array.from(panel.querySelectorAll<HTMLImageElement>('img')).some(
      (img) => isVisible(img) && img.getBoundingClientRect().width >= 20,
    )
    if (hasAssetImg) return true
    await sleep(70)
  }
  return document.body.contains(panel)
}

async function switchPanelToTab(panel: HTMLElement, labels: string[]): Promise<boolean> {
  const wanted = new Set(labels.map((l) => l.toLowerCase()))
  const tab = Array.from(panel.querySelectorAll('button, [role="tab"], div, span, a')).find((el) => {
    if (!isVisible(el)) return false
    if (el.children.length > 2) return false
    const txt = (el.textContent ?? '').trim().toLowerCase()
    return wanted.has(txt)
  }) as HTMLElement | undefined

  if (!tab) return false
  const active =
    tab.getAttribute('aria-selected') === 'true' || tab.getAttribute('data-state') === 'active'
  if (active) return false

  tab.click()
  await sleep(140)
  await waitPanelItemsReady(panel, 1200)
  return true
}

function findPanelScrollContainer(panel: HTMLElement): HTMLElement | null {
  const candidates = Array.from(panel.querySelectorAll<HTMLElement>('div, ul, section')).filter(
    (el) => {
      if (!isVisible(el)) return false
      if (el.scrollHeight <= el.clientHeight + 16) return false
      const style = window.getComputedStyle(el)
      return /(auto|scroll|overlay)/.test(style.overflowY)
    },
  )
  candidates.sort((a, b) => {
    const hasImgsA = a.querySelectorAll('img').length > 0 ? 0 : 1
    const hasImgsB = b.querySelectorAll('img').length > 0 ? 0 : 1
    if (hasImgsA !== hasImgsB) return hasImgsA - hasImgsB
    return b.clientHeight - a.clientHeight
  })
  return candidates[0] ?? null
}

/**
 * Abre o painel de elementos do Flow e aguarda as miniaturas carregarem.
 */
async function ensureAssetsPanelOpen(composerRoot: HTMLElement | null): Promise<HTMLElement | null> {
  let panel = findAssetsPanelRoot()
  if (panel && document.body.contains(panel)) {
    await waitPanelItemsReady(panel, 800)
    if (document.body.contains(panel)) return panel
  }

  const addBtn = findAddIngredientsButton(composerRoot)
  if (!addBtn) return null
  addBtn.click()

  let retriedTrusted = false
  const start = Date.now()
  const deadline = start + 2800
  while (Date.now() < deadline) {
    await sleep(60)
    panel = findAssetsPanelRoot()
    if (panel) {
      await waitPanelItemsReady(panel, 1400)
      if (document.body.contains(panel)) return panel
    }
    if (!retriedTrusted && Date.now() - start > 420 && document.body.contains(addBtn)) {
      retriedTrusted = true
      await trustedClickElement(addBtn, false)
    }
  }
  return null
}

async function waitPanelAfterInclude(prevPanel: HTMLElement): Promise<void> {
  await sleep(80)
  const deadline = Date.now() + 360
  while (Date.now() < deadline) {
    const current = findAssetsPanelRoot()
    if (!current || current !== prevPanel || !document.body.contains(prevPanel)) {
      await sleep(50)
      return
    }
    const style = window.getComputedStyle(current)
    if (Number(style.opacity) === 1) {
      return
    }
    await sleep(45)
  }
}

async function selectUploadedAssetsInPanel(
  files: SerializedRefFile[],
  composerRoot: HTMLElement | null,
): Promise<{ attached: boolean; missing: string[]; panelSample: string }> {
  const includeBtnPattern =
    /(incluir no comando|add to prompt|adicionar ao prompt|adicionar ao comando|usar no comando)/i

  const missing: string[] = []
  let attachedCount = 0
  let lastPanelSample = ''
  let switchedTabAwayFromAll = false

  for (const file of files) {
    const exactName = file.name.toLowerCase()
    const stem = exactName.replace(/\.[^.]+$/, '')
    const searchKeys = Array.from(
      new Set([exactName, stem, file.tagName.toLowerCase()].filter((k) => k.length >= 2)),
    )

    const tryAttachOnce = async (): Promise<boolean> => {
      const p = await ensureAssetsPanelOpen(composerRoot)
      if (!p) {
        lastPanelSample = 'painel "+" não abriu'
        return false
      }

      const findSearchInput = () =>
        Array.from(
          p.querySelectorAll<HTMLInputElement>(
            'input[type="search"], input[type="text"], input:not([type])',
          ),
        ).find(isVisible)

      // Limpa busca residual e só volta para "Tudo" se uma tentativa anterior mudou de aba
      const initialSearch = findSearchInput()
      if (initialSearch && initialSearch.value.trim()) {
        setComposerText(initialSearch, '')
        await sleep(160)
      }
      if (switchedTabAwayFromAll) {
        await switchPanelToTab(p, ['tudo', 'all'])
        switchedTabAwayFromAll = false
      }

      const findIn = (key: string): HTMLElement | undefined => {
        const searchInp = findSearchInput()
        const candidates = Array.from(
          p.querySelectorAll('button, [role="option"], [role="listitem"], li, div'),
        ).filter((el) => {
          if (!isVisible(el)) return false
          if (searchInp && (el === searchInp || el.contains(searchInp))) return false
          const lbl = labelOf(el)
          if (includeBtnPattern.test(lbl)) return false
          if (lbl.length > 180) return false
          const imgAlt = (el.querySelector('img')?.getAttribute('alt') ?? '').toLowerCase()
          const combined = `${lbl} ${imgAlt}`
          return combined.includes(key)
        })

        candidates.sort((a, b) => {
          const score = (el: Element) => {
            const hasImg = el.querySelector('img') ? 0 : 1
            const lbl = `${labelOf(el)} ${(el.querySelector('img')?.getAttribute('alt') ?? '').toLowerCase()}`
            const isExact = lbl.includes(exactName) ? 0 : 1
            const r = el.getBoundingClientRect()
            return hasImg * 1_000_000 + isExact * 100_000 + r.width * r.height
          }
          return score(a) - score(b)
        })

        return candidates[0] as HTMLElement | undefined
      }

      const findAnyKeyInView = (): HTMLElement | undefined => {
        for (const key of searchKeys) {
          const hit = findIn(key)
          if (hit) return hit
        }
        return undefined
      }

      // Percorre a lista virtualizada do topo até o fim caso itens tenham ficado fora do viewport
      const scanByScrolling = async (): Promise<HTMLElement | undefined> => {
        const immediate = findAnyKeyInView()
        if (immediate) return immediate

        const scroller = findPanelScrollContainer(p)
        if (!scroller) return undefined

        scroller.scrollTop = 0
        await sleep(50)
        const atTop = findAnyKeyInView()
        if (atTop) return atTop

        const step = Math.max(120, Math.floor(scroller.clientHeight * 0.65))
        for (let pos = step; pos <= scroller.scrollHeight; pos += step) {
          scroller.scrollTop = pos
          await sleep(45)
          const hit = findAnyKeyInView()
          if (hit) return hit
          if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2) break
        }
        return undefined
      }

      // 1) Busca e rola na aba atual ("Tudo")
      let foundHit = await scanByScrolling()

      // 2) Se ainda não achou, tenta aba "Imagens" e "Envios"
      if (!foundHit) {
        for (const tabLabels of [
          ['imagens', 'images'],
          ['envios', 'uploads'],
        ]) {
          if (await switchPanelToTab(p, tabLabels)) {
            switchedTabAwayFromAll = true
            foundHit = await scanByScrolling()
            if (foundHit) break
          }
        }
        if (!foundHit && switchedTabAwayFromAll) {
          await switchPanelToTab(p, ['tudo', 'all'])
          switchedTabAwayFromAll = false
        }
      }

      // 3) Último fallback: barra "Pesquisar recursos" usando digitação real e sempre limpa depois
      const pSearch = findSearchInput()
      if (!foundHit && pSearch) {
        const query = stem || file.tagName.toLowerCase()
        setComposerText(pSearch, '')
        pSearch.focus()
        await trustedTypeText(query)
        await sleep(340)
        foundHit = findAnyKeyInView()
        if (!foundHit) {
          setComposerText(pSearch, '')
          await sleep(160)
        }
      }

      if (!foundHit) {
        const imgRows = Array.from(p.querySelectorAll('img'))
          .filter((img) => isVisible(img))
          .map((img) => labelOf(img.parentElement?.parentElement ?? img))
          .filter(Boolean)
        lastPanelSample = (
          imgRows.length > 0
            ? imgRows
            : Array.from(p.querySelectorAll('button, [role="option"], [role="listitem"], li'))
                .filter(isVisible)
                .map((el) => labelOf(el))
                .filter(Boolean)
        )
          .slice(0, 8)
          .join(' | ')
        return false
      }

      const countBeforeThis = countComposerIngredients(composerRoot)
      const findIncludeBtn = () =>
        Array.from(p.querySelectorAll('button')).find(
          (btn) => isVisible(btn) && includeBtnPattern.test(labelOf(btn)),
        )
      const isBtnEnabled = (btn: HTMLButtonElement | undefined) =>
        Boolean(btn && !btn.disabled && btn.getAttribute('aria-disabled') !== 'true')

      // 1) Seleciona o item UMA ÚNICA VEZ (evita clique duplo que alterna seleção on/off) e aguarda habilitar
      const clickableRow =
        (foundHit.closest('[role="option"], [role="listitem"], [tabindex], button, li') as HTMLElement | null) ??
        foundHit
      clickableRow.scrollIntoView({ behavior: 'instant', block: 'nearest' })
      await sleep(30)
      await trustedClickElement(clickableRow, false)

      let includeBtn = findIncludeBtn()
      const waitEnableEnd = Date.now() + 1100
      while (Date.now() < waitEnableEnd && !isBtnEnabled(includeBtn)) {
        await sleep(50)
        includeBtn = findIncludeBtn()
      }

      if (!isBtnEnabled(includeBtn) && document.body.contains(clickableRow)) {
        clickableRow.click()
        const retryEnableEnd = Date.now() + 600
        while (Date.now() < retryEnableEnd && !isBtnEnabled(includeBtn)) {
          await sleep(50)
          includeBtn = findIncludeBtn()
        }
      }

      if (!isBtnEnabled(includeBtn)) {
        lastPanelSample = `item "${labelOf(clickableRow).slice(0, 40)}" selecionado, mas "Incluir no comando" desabilitado`
        return false
      }

      // 2) Clica em "Incluir no comando" e CONFIRMA que a miniatura entrou no composer
      includeBtn!.click()
      const confirmEnd = Date.now() + 1100
      while (Date.now() < confirmEnd) {
        if (countComposerIngredients(composerRoot) > countBeforeThis) {
          await waitPanelAfterInclude(p)
          const cleanupSearch = findSearchInput()
          if (cleanupSearch && document.body.contains(cleanupSearch) && cleanupSearch.value.trim()) {
            setComposerText(cleanupSearch, '')
            await sleep(40)
          }
          return true
        }
        await sleep(45)
      }

      if (document.body.contains(includeBtn!) && isVisible(includeBtn!)) {
        await trustedClickElement(includeBtn!, false)
        const confirmEnd2 = Date.now() + 1100
        while (Date.now() < confirmEnd2) {
          if (countComposerIngredients(composerRoot) > countBeforeThis) {
            await waitPanelAfterInclude(p)
            return true
          }
          await sleep(45)
        }
      }

      lastPanelSample = `"Incluir no comando" clicado para "${file.name}", mas miniatura não apareceu no composer`
      return false
    }

    let ok = await tryAttachOnce()
    if (!ok) {
      await sleep(120)
      ok = await tryAttachOnce()
    }

    if (ok) {
      attachedCount += 1
    } else {
      missing.push(file.tagName)
    }
  }

  return {
    attached: attachedCount >= files.length && countComposerIngredients(composerRoot) >= files.length,
    missing,
    panelSample: lastPanelSample,
  }
}

/** Garante lista única por nome/tag para nunca adicionar a mesma referência 2x no mesmo prompt. */
function dedupeRefFiles(files: SerializedRefFile[]): SerializedRefFile[] {
  const seen = new Set<string>()
  const out: SerializedRefFile[] = []
  for (const f of files) {
    const key = `${f.name.trim().toLowerCase()}|${f.tagName.trim().toLowerCase()}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(f)
  }
  return out
}

/**
 * Fase 2 (por cena): NUNCA faz upload de arquivos.
 * 1) Limpa tudo antes (texto + TODAS as miniaturas da cena anterior). Aborta se restar qualquer miniatura.
 * 2) Seleciona cada referência ÚNICA diretamente pelo painel "+" da biblioteca do Flow (determinístico e rápido).
 */
async function syncReferences(
  files: SerializedRefFile[],
  cacheKey: string,
): Promise<{ ok: boolean; error?: string }> {
  const composer = findPromptComposer()
  const composerRoot = findComposerRoot(composer)

  // Sempre limpa texto + referências anteriores antes de montar a cena atual
  const cleared = await clearComposerCompletely(composerRoot)
  if (!cleared.ok) {
    return {
      ok: false,
      error: `Não foi possível limpar as referências anteriores no Flow (restaram ${cleared.remainingThumbs} miniatura(s)). Clique no X "Apagar comando" no Flow e clique em Retomar.`,
    }
  }

  const uniqueFiles = dedupeRefFiles(files)
  if (uniqueFiles.length === 0) {
    lastSyncedRefKey = ''
    return { ok: true }
  }

  const panel = await ensureAssetsPanelOpen(composerRoot)
  if (!panel) {
    return {
      ok: false,
      error: 'Não foi possível abrir o painel "+" de referências do Google Flow.',
    }
  }

  const pick = await selectUploadedAssetsInPanel(uniqueFiles, composerRoot)
  if (findAssetsPanelRoot()) {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await sleep(60)
  }

  const attachedCount = countComposerIngredients(composerRoot)
  if (pick.missing.length === 0 && attachedCount >= uniqueFiles.length) {
    const spinnerDeadline = Date.now() + 2000
    while (Date.now() < spinnerDeadline && hasComposerLoadingSpinner(composerRoot)) {
      await sleep(70)
    }
    lastSyncedRefKey = cacheKey
    return { ok: true }
  }

  const missingLabel =
    pick.missing.length > 0
      ? pick.missing.map((t) => `[${t}]`).join(', ')
      : uniqueFiles.map((f) => `[${f.tagName}]`).join(', ')
  return {
    ok: false,
    error: pick.panelSample
      ? `Referência(s) ${missingLabel} não encontrada(s) na biblioteca do Flow (use "1. Subir referências" antes se ainda não subiu). Itens no painel: ${pick.panelSample}`
      : `Referência(s) ${missingLabel} não encontrada(s) no painel de elementos do Flow. Clique em "1. Subir referências" antes de iniciar a fila.`,
  }
}

// ---------------------------------------------------------------------------
// 5. Preencher prompt e disparar geração
// ---------------------------------------------------------------------------

function setComposerText(composer: HTMLElement, text: string) {
  composer.focus()
  if (composer instanceof HTMLTextAreaElement || composer instanceof HTMLInputElement) {
    const proto =
      composer instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
    if (setter) setter.call(composer, text)
    else composer.value = text
    composer.dispatchEvent(new Event('input', { bubbles: true }))
    composer.dispatchEvent(new Event('change', { bubbles: true }))
    return
  }

  // Editores contenteditable (Slate / Lexical / ProseMirror)
  const selection = window.getSelection()
  const range = document.createRange()
  range.selectNodeContents(composer)
  selection?.removeAllRanges()
  selection?.addRange(range)
  if (!text) {
    const deleted = document.execCommand('delete', false)
    if (!deleted) {
      composer.textContent = ''
      composer.dispatchEvent(
        new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward', data: null }),
      )
    }
    return
  }
  const inserted = document.execCommand('insertText', false, text)
  if (!inserted) {
    composer.textContent = text
    composer.dispatchEvent(
      new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }),
    )
  }
}

function appendComposerText(composer: HTMLElement, text: string) {
  const existing = readComposerText(composer).trim()
  if (!existing) {
    setComposerText(composer, text)
    return
  }
  const chunk = ` ${text}`
  composer.focus()
  if (composer instanceof HTMLTextAreaElement || composer instanceof HTMLInputElement) {
    setComposerText(composer, `${existing}${chunk}`)
    return
  }
  const selection = window.getSelection()
  const range = document.createRange()
  range.selectNodeContents(composer)
  range.collapse(false)
  selection?.removeAllRanges()
  selection?.addRange(range)
  const inserted = document.execCommand('insertText', false, chunk)
  if (!inserted) {
    setComposerText(composer, `${existing}${chunk}`)
  }
}

function readComposerText(composer: HTMLElement): string {
  if (composer instanceof HTMLTextAreaElement || composer instanceof HTMLInputElement) {
    return composer.value
  }
  return composer.innerText || composer.textContent || ''
}

async function fillAndSubmitPrompt(cleanPrompt: string): Promise<{ ok: boolean; error?: string }> {
  const blocker = detectBlocker()
  if (blocker) return { ok: false, error: blocker }

  const composer = findPromptComposer()
  if (!composer) {
    return { ok: false, error: 'Campo de prompt do Google Flow não encontrado na aba atual.' }
  }

  const beforeInFlight = countInFlightGenerations()
  appendComposerText(composer, cleanPrompt)
  await sleep(40)

  if (!readComposerText(composer).trim()) {
    return { ok: false, error: 'Não foi possível preencher o texto no campo de prompt do Flow.' }
  }

  const submitBtn = findSubmitButton(composer)
  if (!submitBtn) {
    return { ok: false, error: 'Botão de gerar/enviar do Flow não encontrado.' }
  }
  // Aguarda rapidamente caso o botão "iniciar geração" ainda esteja habilitando
  const enableDeadline = Date.now() + 3000
  while (
    Date.now() < enableDeadline &&
    (submitBtn.disabled || submitBtn.getAttribute('aria-disabled') === 'true')
  ) {
    await sleep(40)
  }
  if (submitBtn.disabled || submitBtn.getAttribute('aria-disabled') === 'true') {
    return { ok: false, error: 'Botão de gerar está desabilitado no Flow. Verifique se as referências terminaram de carregar.' }
  }

  // Dispara clique real isTrusted (CDP) imediatamente no botão de enviar
  await trustedClickElement(submitBtn, false)

  const verifySubmitted = async (waitMs: number): Promise<boolean> => {
    const deadline = Date.now() + waitMs
    while (Date.now() < deadline) {
      await sleep(150)
      const afterBlocker = detectBlocker()
      if (afterBlocker) throw new Error(afterBlocker)
      const currentText = readComposerText(composer).trim()
      const currentInFlight = countInFlightGenerations()
      if (currentText.length === 0 || currentInFlight > beforeInFlight) {
        return true
      }
    }
    return false
  }

  try {
    if (await verifySubmitted(3800)) return { ok: true }
    // Segunda tentativa com clique direto + Enter caso o primeiro clique tenha apenas focado
    submitBtn.click()
    await trustedClickElement(submitBtn, false)
    if (await verifySubmitted(2200)) return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }

  return {
    ok: false,
    error: 'O botão Enviar foi clicado mas o Flow não iniciou a geração. Tente clicar em Iniciar novamente.',
  }
}

// ---------------------------------------------------------------------------
// 6. Modo Seleção na Galeria (#1, #2, #3...) + Disparo de Download 4K
// ---------------------------------------------------------------------------

function ensureOverlayRoot(): HTMLDivElement {
  if (overlayRoot && document.body.contains(overlayRoot)) return overlayRoot
  const existing = document.getElementById(OVERLAY_ID) as HTMLDivElement | null
  if (existing) {
    overlayRoot = existing
    return existing
  }
  const div = document.createElement('div')
  div.id = OVERLAY_ID
  Object.assign(div.style, {
    position: 'fixed',
    inset: '0',
    pointerEvents: 'none',
    zIndex: '2147483640',
  })
  document.body.appendChild(div)
  overlayRoot = div
  return div
}

function isSelectableGalleryImage(el: EventTarget | null): HTMLImageElement | null {
  if (!(el instanceof HTMLImageElement)) return null
  if (el.closest(`#${OVERLAY_ID}`)) return null
  const composerRoot = findComposerRoot(findPromptComposer())
  if (composerRoot && composerRoot.contains(el)) return null
  if (el.closest('header, nav')) return null
  const rect = el.getBoundingClientRect()
  if (rect.width < 120 || rect.height < 120) return null
  if (el.naturalWidth > 0 && el.naturalWidth < 200) return null
  return el
}

function nextAvailableSceneNumber(from = 1): number {
  for (let n = Math.max(1, from); n <= Math.max(maxSceneNumber, 999); n += 1) {
    if (!selectedCards.has(n)) return n
  }
  return from
}

function serializeSelections(): SelectedFlowCardSummary[] {
  return [...selectedCards.values()]
    .sort((a, b) => a.sceneNumber - b.sceneNumber)
    .map((entry) => ({ sceneNumber: entry.sceneNumber, src: entry.src }))
}

function notifySelectionsChanged() {
  try {
    void chrome.runtime.sendMessage({
      type: 'FLOW_SELECTIONS_UPDATED',
      selections: serializeSelections(),
      nextSceneNumber: targetSceneNumber,
    })
  } catch {
    /* extensão recarregada */
  }
}

function matchesCardSrc(img: HTMLImageElement, targetSrc: string): boolean {
  if (!targetSrc) return false
  if (img.currentSrc === targetSrc || img.src === targetSrc) return true
  const stripQuery = (u: string) => u.split('?')[0]
  return stripQuery(img.currentSrc || img.src) === stripQuery(targetSrc)
}

function resolveCardElement(entry: SelectedCardEntry): HTMLImageElement | null {
  if (document.body.contains(entry.element) && isVisible(entry.element)) {
    return entry.element
  }
  // Re-localiza pelo src se o React virtualizou/re-renderizou o card
  for (const img of document.querySelectorAll<HTMLImageElement>('img')) {
    if (isVisible(img) && (img.currentSrc === entry.src || img.src === entry.src)) {
      entry.element = img
      return img
    }
  }
  const fallbackMatches = Array.from(document.querySelectorAll<HTMLImageElement>('img')).filter(
    (img) => isVisible(img) && matchesCardSrc(img, entry.src),
  )
  if (fallbackMatches.length === 1) {
    entry.element = fallbackMatches[0]!
    return fallbackMatches[0]!
  }
  return null
}

function findGalleryScrollContainer(): HTMLElement | null {
  let best: HTMLElement | null = null
  let bestScrollable = 0
  for (const el of document.querySelectorAll<HTMLElement>('*')) {
    if (el === document.body || el === document.documentElement) continue
    if (el.closest(`#${OVERLAY_ID}`)) continue
    const style = window.getComputedStyle(el)
    if (style.overflowY !== 'auto' && style.overflowY !== 'scroll') continue
    const delta = el.scrollHeight - el.clientHeight
    if (delta > 200 && el.clientWidth >= 300 && delta > bestScrollable) {
      best = el
      bestScrollable = delta
    }
  }
  return best
}

async function resolveCardElementWithScroll(entry: SelectedCardEntry): Promise<HTMLImageElement | null> {
  const immediate = resolveCardElement(entry)
  if (immediate) return immediate

  const scroller = findGalleryScrollContainer()
  if (scroller) {
    const maxScroll = scroller.scrollHeight - scroller.clientHeight
    const step = Math.max(280, Math.floor(scroller.clientHeight * 0.7))
    for (let y = 0; y <= maxScroll + step; y += step) {
      scroller.scrollTop = Math.min(y, maxScroll)
      await sleep(160)
      const found = resolveCardElement(entry)
      if (found) return found
      if (y >= maxScroll) break
    }
  } else {
    const maxScroll = document.documentElement.scrollHeight - window.innerHeight
    const step = Math.max(280, Math.floor(window.innerHeight * 0.7))
    for (let y = 0; y <= maxScroll + step; y += step) {
      window.scrollTo(0, Math.min(y, maxScroll))
      await sleep(160)
      const found = resolveCardElement(entry)
      if (found) return found
      if (y >= maxScroll) break
    }
  }

  return null
}

function repaintOverlay() {
  repaintScheduled = false
  if (!selectionModeEnabled && selectedCards.size === 0) {
    if (overlayRoot) overlayRoot.innerHTML = ''
    return
  }
  const root = ensureOverlayRoot()
  root.innerHTML = ''

  for (const entry of selectedCards.values()) {
    const img = resolveCardElement(entry)
    if (!img) continue
    const rect = img.getBoundingClientRect()
    if (rect.bottom < 0 || rect.top > window.innerHeight) continue

    const frame = document.createElement('div')
    Object.assign(frame.style, {
      position: 'fixed',
      left: `${rect.left}px`,
      top: `${rect.top}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
      border: '3px solid #35e58b',
      borderRadius: '12px',
      boxSizing: 'border-box',
      boxShadow: '0 0 0 1px rgba(0,0,0,0.45) inset',
      pointerEvents: 'none',
    })

    const badge = document.createElement('div')
    badge.textContent = `#${entry.sceneNumber}`
    Object.assign(badge.style, {
      position: 'absolute',
      top: '8px',
      left: '8px',
      padding: '3px 9px',
      borderRadius: '999px',
      background: '#35e58b',
      color: '#06130c',
      fontFamily: 'system-ui, -apple-system, sans-serif',
      fontSize: '13px',
      fontWeight: '800',
      boxShadow: '0 2px 8px rgba(0,0,0,0.45)',
    })
    frame.appendChild(badge)
    root.appendChild(frame)
  }
}

function scheduleRepaint() {
  if (repaintScheduled) return
  repaintScheduled = true
  requestAnimationFrame(repaintOverlay)
}

function handleGallerySelectionClick(event: MouseEvent) {
  if (!selectionModeEnabled) return
  const target = event.target
  const img =
    isSelectableGalleryImage(target) ??
    (target instanceof HTMLElement
      ? isSelectableGalleryImage(target.querySelector('img'))
      : null)
  if (!img) return

  event.preventDefault()
  event.stopPropagation()

  // Se a imagem já estava marcada, desmarca
  for (const [num, entry] of selectedCards.entries()) {
    if (entry.element === img || (entry.src && entry.src === img.src)) {
      selectedCards.delete(num)
      targetSceneNumber = num
      scheduleRepaint()
      notifySelectionsChanged()
      return
    }
  }

  const assigned = targetSceneNumber >= 1 ? targetSceneNumber : nextAvailableSceneNumber(1)
  selectedCards.set(assigned, {
    sceneNumber: assigned,
    element: img,
    src: img.currentSrc || img.src,
  })
  targetSceneNumber = nextAvailableSceneNumber(assigned + 1)
  scheduleRepaint()
  notifySelectionsChanged()
}

if (!alreadyLoaded) {
  document.addEventListener('click', handleGallerySelectionClick, true)
  window.addEventListener('scroll', scheduleRepaint, true)
  window.addEventListener('resize', scheduleRepaint)
}

async function triggerDownload4KForScene(
  sceneNumber: number,
): Promise<{ triggered: boolean; fallbackManual?: boolean; reason?: string }> {
  const entry = selectedCards.get(sceneNumber)
  if (!entry) {
    return {
      triggered: false,
      fallbackManual: true,
      reason: `Imagem #${sceneNumber} não está marcada na galeria.`,
    }
  }

  const img = await resolveCardElementWithScroll(entry)
  if (!img) {
    return {
      triggered: false,
      fallbackManual: true,
      reason: `Imagem #${sceneNumber} não encontrada visível na galeria do Flow.`,
    }
  }

  // Pausa modo seleção temporariamente enquanto aciona o menu nativo do Flow
  const prevSelectionMode = selectionModeEnabled
  selectionModeEnabled = false

  try {
    const closeMenus = async () => {
      await trustedKey('Escape')
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await sleep(100)
    }

    await closeMenus()
    img.scrollIntoView({ behavior: 'instant', block: 'center' })
    await sleep(220)

    const imgRect = img.getBoundingClientRect()

    // Encontra o container do card que engloba os botões de ação (♡ | ↓ | ⋮)
    let card: HTMLElement = img.parentElement ?? img
    for (let depth = 0; depth < 6 && card.parentElement && card.parentElement !== document.body; depth += 1) {
      const rect = card.getBoundingClientRect()
      if (rect.width > imgRect.width + 140 || rect.height > imgRect.height + 180) break
      const smallBtns = Array.from(card.querySelectorAll<HTMLElement>('button, [role="button"]')).filter((b) => {
        if (b.contains(img)) return false
        const r = b.getBoundingClientRect()
        return r.width > 0 && r.width <= 84 && r.height > 0 && r.height <= 64
      })
      if (smallBtns.length >= 2) break
      card = card.parentElement
    }

    const hoverCard = async () => {
      const r = img.getBoundingClientRect()
      const hoverX = Math.max(r.left + 8, r.right - 22)
      const hoverY = r.top + 22
      await trustedHoverAt(r.left + r.width / 2, r.top + r.height / 2)
      await trustedHoverAt(hoverX, hoverY)
      for (const ev of ['pointerenter', 'pointerover', 'mouseenter', 'mouseover', 'mousemove'] as const) {
        card.dispatchEvent(new MouseEvent(ev, { bubbles: true, clientX: hoverX, clientY: hoverY }))
        img.dispatchEvent(new MouseEvent(ev, { bubbles: true, clientX: hoverX, clientY: hoverY }))
      }
      await sleep(240)
    }

    await hoverCard()

    const collectCardButtons = () => {
      const rImg = img.getBoundingClientRect()
      return Array.from(document.querySelectorAll<HTMLElement>('button, [role="button"]')).filter((btn) => {
        if (!isInLayout(btn) || btn.closest(`#${OVERLAY_ID}`)) return false
        if (btn === card || btn.contains(img)) return false
        const r = btn.getBoundingClientRect()
        if (r.width > 88 || r.height > 64) return false
        if (card.contains(btn)) return true
        return (
          r.left >= rImg.left - 12 &&
          r.right <= rImg.right + 20 &&
          r.top >= rImg.top - 16 &&
          r.bottom <= rImg.bottom + 16
        )
      })
    }

    const cardButtons = collectCardButtons()
    const cardButtonSet = new Set<Element>(cardButtons)

    const findFloatingMenuItem = (pattern: RegExp, exclude?: Element | null): HTMLElement | undefined => {
      const popovers = Array.from(
        document.querySelectorAll(
          '[role="menu"], [role="listbox"], [data-radix-menu-content], [data-radix-popper-content-wrapper], [data-state="open"]',
        ),
      ).filter(isVisible)
      const scopes: ParentNode[] = popovers.length > 0 ? [...popovers, document] : [document]

      for (const scope of scopes) {
        const items = Array.from(
          scope.querySelectorAll('[role="menuitem"], [role="option"], button, li, div, a'),
        ).filter((el) => {
          if (exclude && (el === exclude || exclude.contains(el))) return false
          if (el === img || el.contains(img) || cardButtonSet.has(el)) return false
          if (el.closest(`#${OVERLAY_ID}`)) return false
          if (!isVisible(el)) return false
          const r = el.getBoundingClientRect()
          if (r.height > 110 || r.height < 18 || r.width < 36 || r.width > 460) return false
          const lbl = labelOf(el)
          return lbl.length > 0 && lbl.length <= 180 && pattern.test(lbl)
        })
        if (items.length > 0) {
          items.sort((a, b) => {
            const roleA = a.getAttribute('role') === 'menuitem' || a.getAttribute('role') === 'option' ? 0 : 1
            const roleB = b.getAttribute('role') === 'menuitem' || b.getAttribute('role') === 'option' ? 0 : 1
            if (roleA !== roleB) return roleA - roleB
            const ra = a.getBoundingClientRect()
            const rb = b.getBoundingClientRect()
            return ra.width * ra.height - rb.width * rb.height
          })
          return items[0] as HTMLElement
        }
      }
      return undefined
    }

    const downloadTriggerPattern = /\b(fazer\s+(?:o\s+)?download|download|baixar)\b/i
    const fourKPattern = /(?:^|[^a-z0-9])4k(?:[^a-z0-9]|$)|4k\s*aprimorada|upscaled|2160p/i
    const directDownloadPattern = /\b(download|baixar|fazer\s+(?:o\s+)?download|upscale.*4k|4k)\b/i
    const moreBtnPattern = /\b(more_vert|more_horiz|more options|mais op[cç][oõ]es|op[cç][oõ]es|more|menu)\b/i

    const explicitMore = cardButtons.find((btn) => moreBtnPattern.test(labelOf(btn)))
    const topRightButtons = cardButtons
      .filter((btn) => {
        const r = btn.getBoundingClientRect()
        return r.width <= 56 && r.height <= 56 && r.top <= imgRect.top + 80 && r.right >= imgRect.right - 110
      })
      .sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right)

    const moreBtn = explicitMore ?? topRightButtons.find((btn) => !directDownloadPattern.test(labelOf(btn))) ?? topRightButtons[0]
    const directBtn = cardButtons.find((btn) => btn !== moreBtn && directDownloadPattern.test(labelOf(btn)))

    const pickFromOpenMenu = async (triggerEl?: Element | null): Promise<HTMLElement | undefined> => {
      let option4k: HTMLElement | undefined
      let downloadMenuItem: HTMLElement | undefined

      const menuDeadline = Date.now() + 1100
      while (Date.now() < menuDeadline) {
        option4k = findFloatingMenuItem(fourKPattern, triggerEl)
        if (option4k) return option4k
        downloadMenuItem = findFloatingMenuItem(downloadTriggerPattern, triggerEl)
        if (downloadMenuItem && !/\b(1k|2k)\b/i.test(labelOf(downloadMenuItem))) break
        downloadMenuItem = undefined
        await sleep(50)
      }

      if (downloadMenuItem) {
        const dlRect = downloadMenuItem.getBoundingClientRect()
        const hx = dlRect.left + dlRect.width / 2
        const hy = dlRect.top + dlRect.height / 2
        await trustedHoverAt(hx, hy)
        for (const ev of ['pointerenter', 'pointerover', 'mouseenter', 'mouseover', 'mousemove'] as const) {
          downloadMenuItem.dispatchEvent(new MouseEvent(ev, { bubbles: true, clientX: hx, clientY: hy }))
        }

        const subDeadline = Date.now() + 850
        while (Date.now() < subDeadline) {
          option4k = findFloatingMenuItem(fourKPattern, downloadMenuItem)
          if (option4k) return option4k
          await sleep(50)
        }

        await trustedClickElement(downloadMenuItem, false)
        const clickSubDeadline = Date.now() + 850
        while (Date.now() < clickSubDeadline) {
          option4k = findFloatingMenuItem(fourKPattern, downloadMenuItem)
          if (option4k) return option4k
          await sleep(50)
        }
      }

      return undefined
    }

    let option4k: HTMLElement | undefined

    // 1) Tenta primeiro pelo botão ⋮ (mais seguro: abre o menu sem disparar download 1K direto)
    if (moreBtn) {
      await trustedClickElement(moreBtn, false)
      option4k = await pickFromOpenMenu(moreBtn)
    }

    // 2) Se ⋮ não trouxe 4K (ou não existe), tenta o botão direto de download no card
    if (!option4k && directBtn) {
      await closeMenus()
      await hoverCard()
      await trustedClickElement(directBtn, false)
      option4k = await pickFromOpenMenu(directBtn)
    }

    // 3) Fallback final: menu de contexto (botão direito) diretamente na imagem
    if (!option4k) {
      await closeMenus()
      const cx = imgRect.left + imgRect.width / 2
      const cy = imgRect.top + imgRect.height / 2
      img.dispatchEvent(
        new MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          button: 2,
          clientX: cx,
          clientY: cy,
        }),
      )
      option4k = await pickFromOpenMenu(null)
    }

    if (!option4k) {
      return {
        triggered: false,
        fallbackManual: true,
        reason: `Menu de download 4K não abriu no card #${sceneNumber}. Clique manualmente em ⋮ → Fazer o download → 4K Aprimorada.`,
      }
    }

    // Clica exatamente em "4K Aprimorada"
    await trustedClickElement(option4k, false)
    await sleep(200)
    return { triggered: true }
  } finally {
    selectionModeEnabled = prevSelectionMode
    scheduleRepaint()
  }
}

// ---------------------------------------------------------------------------
// Listener de comandos vindos do Side Panel / Service Worker
// ---------------------------------------------------------------------------

function runDiagnose(): FlowDiagnosticReport {
  const promptInput = findPromptComposer()
  const submitButton = findSubmitButton(promptInput)
  const fileInput = findImageFileInput()
  const inFlightCount = countInFlightGenerations()
  const blocker = detectBlocker()

  return {
    ready: Boolean(promptInput && submitButton) && !blocker,
    url: window.location.href,
    checks: {
      promptInput: Boolean(promptInput),
      submitButton: Boolean(submitButton),
      fileInput: Boolean(fileInput),
      inFlightCount,
      blocker,
    },
  }
}

if (!alreadyLoaded) {
  chrome.runtime.onMessage.addListener((message: ContentRequest, _sender, sendResponse) => {
  void (async () => {
    try {
      switch (message.type) {
        case 'FLOW_DIAGNOSE':
          sendResponse({ ok: true, report: runDiagnose() })
          return

        case 'FLOW_GET_INFLIGHT':
          sendResponse({
            ok: true,
            inFlightCount: countInFlightGenerations(),
            blocker: detectBlocker(),
          })
          return

        case 'FLOW_PRELOAD_REFERENCES': {
          const blocker = detectBlocker()
          if (blocker) {
            sendResponse({ ok: false, blocked: true, error: blocker })
            return
          }
          const pre = await preloadProjectReferences(message.files, Boolean(message.force))
          sendResponse(pre)
          return
        }

        case 'FLOW_DISPATCH_SCENE': {
          const blocker = detectBlocker()
          if (blocker) {
            sendResponse({ ok: false, blocked: true, error: blocker })
            return
          }
          const refRes = await syncReferences(message.files, message.referenceCacheKey)
          if (!refRes.ok) {
            sendResponse({ ok: false, error: refRes.error })
            return
          }
          if (message.files.length > 0) {
            const attached = countComposerIngredients(findComposerRoot(findPromptComposer()))
            if (attached === 0) {
              sendResponse({
                ok: false,
                error: 'Nenhuma referência ficou anexada no composer do Flow antes do envio.',
              })
              return
            }
          }
          const submitRes = await fillAndSubmitPrompt(message.cleanPrompt)
          sendResponse({
            ok: submitRes.ok,
            error: submitRes.error,
            inFlightCount: countInFlightGenerations(),
          })
          return
        }

        case 'FLOW_SET_SELECTION_MODE':
          selectionModeEnabled = message.enabled
          targetSceneNumber = message.nextSceneNumber
          maxSceneNumber = message.maxSceneNumber
          scheduleRepaint()
          sendResponse({
            ok: true,
            selections: serializeSelections(),
            nextSceneNumber: targetSceneNumber,
          })
          return

        case 'FLOW_SET_TARGET_SCENE':
          targetSceneNumber = Math.max(1, Math.floor(message.sceneNumber))
          sendResponse({ ok: true, nextSceneNumber: targetSceneNumber })
          return

        case 'FLOW_UNSELECT_SCENE':
          selectedCards.delete(message.sceneNumber)
          targetSceneNumber = message.sceneNumber
          scheduleRepaint()
          sendResponse({
            ok: true,
            selections: serializeSelections(),
            nextSceneNumber: targetSceneNumber,
          })
          return

        case 'FLOW_CLEAR_SELECTIONS':
          selectedCards.clear()
          targetSceneNumber = 1
          scheduleRepaint()
          sendResponse({ ok: true, selections: [], nextSceneNumber: 1 })
          return

        case 'FLOW_GET_SELECTIONS':
          sendResponse({
            ok: true,
            selections: serializeSelections(),
            nextSceneNumber: targetSceneNumber,
          })
          return

        case 'FLOW_TRIGGER_DOWNLOAD_4K': {
          const res = await triggerDownload4KForScene(message.sceneNumber)
          sendResponse({ ok: res.triggered, ...res })
          return
        }

        default:
          sendResponse({ ok: false, error: 'Comando desconhecido.' })
      }
    } catch (error) {
      sendResponse({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  })()
  return true
  })
}
