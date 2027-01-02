/**
 * Política de proibição de marca Atlas em vídeos editados.
 *
 * Regra absoluta: o Editor IA e os geradores de mídia do Atlas Studio NUNCA podem colocar
 * "Atlas", "Atlas IA", "Atlas AI", "Atlas Studio", "Atlas AI Studio", "@atlas" ou qualquer
 * crédito/assinatura do aplicativo em títulos, subtítulos, créditos, marca d'água, Remotion,
 * Creative Code Lab ou cenas 3D. Créditos visíveis no vídeo pertencem exclusivamente ao artista,
 * à música e aos dados reais cadastrados.
 */

export const ATLAS_BRANDING_FORBIDDEN_CODE = 'ATLAS_BRANDING_FORBIDDEN'

export const NO_ATLAS_VIDEO_BRANDING_RULE =
  'PROIBIÇÃO ABSOLUTA DE MARCA ATLAS NO VÍDEO: NUNCA coloque "Atlas", "Atlas IA", "Atlas AI", "Atlas Studio", "Atlas AI Studio", "@atlas" ou qualquer crédito, assinatura, selo, subtítulo, rodapé ou marca d’água do aplicativo ou da IA em nenhum vídeo, título, subtítulo, lower third, abertura, encerramento, ficha técnica, composição Remotion, HTML/Code Lab ou cena 3D. Créditos e assinaturas visíveis no vídeo pertencem EXCLUSIVAMENTE ao artista, à música e aos dados reais cadastrados.'

const COMPOUND_ATLAS_BRAND_RE =
  /\batlas[\s._/·•—–-]*(?:ia|ai)(?:[\s._/·•—–-]*studios?|[\s._/·•—–-]*director)?\b|\batlas[\s._/·•—–-]*(?:studios?|preview|flow|neural|motion|editor|director|noir)\b/i

const HANDLE_OR_TAG_ATLAS_RE = /[@#]atlas[a-z0-9._-]*/i

const ATTRIBUTION_ATLAS_RE =
  /(?:by|por|from|equipe|time|team|powered\s+by|edit(?:ed|ado)\s+(?:by|por|in|no|com)|produzido\s+por|produced\s+by|made\s+(?:by|with|in)|feito\s+(?:por|com|no)|realiza[çc][ãa]o(?:\s+de)?|apresenta[çc][ãa]o(?:\s+de)?|created\s+(?:by|with|in)|criado\s+(?:por|com|no))\s+atlas\b/i

const SEPARATOR_ATLAS_RE = /[·•—–|]\s*atlas\b|\batlas\s*[·•—–|]/i

const STANDALONE_ATLAS_RE =
  /^[\s"'«»“”‘’()[\]{}.,:;!?—–·•|-]*atlas[\s"'«»“”‘’()[\]{}.,:;!?—–·•|-]*$/i

const INLINE_BRAND_RULES: ReadonlyArray<RegExp> = [
  COMPOUND_ATLAS_BRAND_RE,
  HANDLE_OR_TAG_ATLAS_RE,
  ATTRIBUTION_ATLAS_RE,
  SEPARATOR_ATLAS_RE,
]

function matchInlineAtlasBrand(text: string): string | null {
  for (const rx of INLINE_BRAND_RULES) {
    const match = text.match(rx)
    if (match?.[0]) return match[0].trim()
  }
  return null
}

/**
 * Retorna o trecho proibido encontrado em texto visível destinado ao vídeo, ou `null` se limpo.
 * Permite usos artísticos legítimos em letras/títulos (ex.: "Mount Atlas", "Atlas of the Heart").
 */
export function findForbiddenAtlasVideoBranding(raw: string | null | undefined): string | null {
  const text = String(raw ?? '').trim()
  if (!text) return null
  const inline = matchInlineAtlasBrand(text)
  if (inline) return inline
  if (STANDALONE_ATLAS_RE.test(text)) return text
  return null
}

export function formatAtlasBrandingForbiddenMessage(found: string, fieldLabel?: string): string {
  const where = fieldLabel ? ` em ${fieldLabel}` : ''
  return `${ATLAS_BRANDING_FORBIDDEN_CODE}: Marca "${found}" proibida${where}. É estritamente proibido colocar "Atlas", "Atlas IA", "Atlas AI" ou "Atlas Studio" em vídeos, títulos, subtítulos, créditos, composições ou marca d’água. Remova qualquer referência ao Atlas e use apenas o artista, a música e os dados reais cadastrados.`
}

export function assertNoAtlasVideoBranding(raw: string | null | undefined, fieldLabel?: string): void {
  const found = findForbiddenAtlasVideoBranding(raw)
  if (found) {
    throw new Error(formatAtlasBrandingForbiddenMessage(found, fieldLabel))
  }
}

export function isAtlasBrandingForbiddenError(errorOrMessage: unknown): boolean {
  const msg = errorOrMessage instanceof Error ? errorOrMessage.message : String(errorOrMessage ?? '')
  return msg.includes(ATLAS_BRANDING_FORBIDDEN_CODE)
}

/** Remove comentários e identificadores técnicos internos do runtime antes de auditar texto visível em código. */
function maskInternalRuntimeTokens(code: string, kind: 'tsx' | 'html' | 'python'): string {
  let out = String(code ?? '')
  if (kind === 'html') {
    out = out.replace(/<!--[\s\S]*?-->/g, ' ')
    out = out.replace(/\/\*[\s\S]*?\*\//g, ' ')
    out = out.replace(/(^|[^:])\/\/[^\n]*/gm, '$1 ')
  } else if (kind === 'tsx') {
    out = out.replace(/\/\*[\s\S]*?\*\//g, ' ')
    out = out.replace(/(^|[^:])\/\/[^\n]*/gm, '$1 ')
  } else {
    out = out.replace(/#[^\n]*/g, ' ')
  }

  return out
    .replace(/\bwindow\.__ATLAS_[A-Z0-9_]+__\b/g, '__RUNTIME_HOOK__')
    .replace(/\bwindow\.__atlas[A-Za-z0-9_]+\b/g, '__runtimeHook__')
    .replace(/\bprops\.atlas(?:\.[A-Za-z0-9_]+)*/g, '__runtimeProps__')
    .replace(/\batlas\.(?:media|captions|beats|fonts|meta)\b/g, '__runtimeProp__')
    .replace(/(['"`])(?:atlas-(?:assets|fonts)\/[^'"`]*|AtlasMain|AtlasWrapper|AtlasWorld|AtlasCamera|AtlasGoldMaterial|Atlas Instrument Serif)\1/g, '$1__runtime__$1')
}

const STRING_LITERAL_RE = /'([^'\\\n]*(?:\\.[^'\\\n]*)*)'|"([^"\\\n]*(?:\\.[^"\\\n]*)*)"|`([^`\\]*(?:\\.[^`\\]*)*)`/g
const MARKUP_TEXT_NODE_RE = />([^<>{}]+)</g

/**
 * Audita código fonte criativo (Remotion TSX, HTML/Code Lab ou Blender Python) contra texto
 * visível contendo marca Atlas, preservando APIs técnicas internas (`props.atlas`, `window.__ATLAS_SEEK__`).
 */
export function findForbiddenAtlasBrandingInCode(
  code: string | null | undefined,
  kind: 'tsx' | 'html' | 'python',
): string | null {
  const masked = maskInternalRuntimeTokens(String(code ?? ''), kind)
  const inline = matchInlineAtlasBrand(masked)
  if (inline) return inline

  STRING_LITERAL_RE.lastIndex = 0
  let strMatch: RegExpExecArray | null
  while ((strMatch = STRING_LITERAL_RE.exec(masked)) !== null) {
    const literal = strMatch[1] ?? strMatch[2] ?? strMatch[3] ?? ''
    const found = findForbiddenAtlasVideoBranding(literal)
    if (found) return found
  }

  if (kind === 'tsx' || kind === 'html') {
    MARKUP_TEXT_NODE_RE.lastIndex = 0
    let textMatch: RegExpExecArray | null
    while ((textMatch = MARKUP_TEXT_NODE_RE.exec(masked)) !== null) {
      const nodeText = textMatch[1] ?? ''
      const found = findForbiddenAtlasVideoBranding(nodeText)
      if (found) return found
    }
  }

  return null
}

const DEFAULT_SKIP_OBJECT_KEYS = new Set([
  'atlas',
  'compositionId',
  'recipeId',
  'projectId',
  'editorProjectId',
  'runId',
  'sourceProjectDir',
  'htmlPath',
  'parametersPath',
  'manifestPath',
  'outputPath',
  'filePath',
  'assetId',
  'fontFamily',
])

/** Inspeciona recursivamente objetos de props/parâmetros (Remotion `inputProps`, Code Lab `parameters`). */
export function findForbiddenAtlasBrandingInValue(
  value: unknown,
  options: { skipKeys?: ReadonlySet<string>; maxDepth?: number } = {},
  depth = 0,
): string | null {
  const maxDepth = options.maxDepth ?? 8
  if (depth > maxDepth || value === null || value === undefined) return null
  if (typeof value === 'string') return findForbiddenAtlasVideoBranding(value)
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findForbiddenAtlasBrandingInValue(item, options, depth + 1)
      if (found) return found
    }
    return null
  }
  if (typeof value === 'object') {
    const skip = options.skipKeys ?? DEFAULT_SKIP_OBJECT_KEYS
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      if (skip.has(key)) continue
      const found = findForbiddenAtlasBrandingInValue(nested, options, depth + 1)
      if (found) return found
    }
  }
  return null
}
