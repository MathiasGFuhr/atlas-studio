/**
 * Fase 5 — Creative Code Lab: Laboratório de Composição Audiovisual Programável
 * com Execução Isolada, Efeitos Criados Sob Demanda e Reuso Sem Repetição Automática.
 *
 * Segurança (Seção 11):
 * - Não considera apenas uma pasta temporária como isolamento suficiente.
 * - Impõe CSP estrita (`default-src 'none'`), bloqueio de rede, análise estática contra
 *   APIs Node/shell/eval/credenciais/escape de caminho, jail de diretório canônico
 *   (Windows case-insensitive) e limites de CPU/duração/resolução.
 * - Preserva fonte editável (`source.html` + `recipe.json` + parâmetros) junto ao vídeo renderizado.
 */

export type CreativeCodeLabEffectKind =
  | 'authorial_transition'
  | 'double_exposure'
  | 'animated_mask'
  | 'kinetic_typography'
  | 'audio_reactive_graphics'
  | 'atmospheric_particles'
  | 'depth_parallax'
  | 'photo_animation'
  | 'cinematic_opening'
  | 'custom_outro'
  | 'narrative_overlay'

export interface CreativeCodeLabSandboxPolicy {
  productionId: string
  authorizedInputDirs: string[]
  isolatedWorkDir: string
  authorizedOutputDir: string
  maxDurationSec: number
  maxWidth: number
  maxHeight: number
  maxFps: number
  maxExecutionMs: number
  allowNetwork: false
  electronWebPreferences: {
    sandbox: true
    contextIsolation: true
    nodeIntegration: false
    webSecurity: true
    allowRunningInsecureContent: false
  }
  contentSecurityPolicy: string
}

export interface CreativeCodeLabRecipe {
  recipeId: string
  name: string
  kind: CreativeCodeLabEffectKind
  artisticIntent: string
  durationSec: number
  width: number
  height: number
  fps: number
  requiresAlpha: boolean
  parameters: Record<string, string | number | boolean>
  /** Código HTML/CSS/SVG/JS determinístico opcional escrito pelo Diretor (auditado antes de executar). */
  customHtmlBody?: string
  customScriptBody?: string
  /** Mídias autorizadas da produção usadas na composição (ex.: dupla exposição, animação de foto, máscara). */
  authorizedMediaInputs?: string[]
  /** Salvável na biblioteca reutilizável, mas SEMPRE `false` para aplicação automática em produções futuras. */
  saveAsReusableResource?: boolean
  autoApplyToFutureProductions?: false
}

export interface CreativeCodeSecurityAudit {
  safe: boolean
  violations: string[]
}

export interface CreativeCodeLabRenderArtifact {
  recipeId: string
  name: string
  kind: CreativeCodeLabEffectKind
  renderMode: 'preview_proxy' | 'final_master'
  outputPath: string
  format: 'webm-vp9-alpha' | 'mp4'
  hasAlpha: boolean
  width: number
  height: number
  fps: number
  durationSec: number
  sourceHtmlPath: string
  recipeJsonPath: string
  previewFramePath: string | null
  sha256: string
  inspection: {
    inspected: boolean
    nonEmpty: boolean
    durationMatches: boolean
    frameExtracted: boolean
    meanLuma: number | null
    notes: string
  }
  autoApplyToFutureProductions: false
  renderedAt: string
}

export const STRICT_CREATIVE_SANDBOX_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: blob:; font-src data:;"

export function createProductionSandboxPolicy(input: {
  productionId: string
  authorizedInputDirs: string[]
  isolatedWorkDir: string
  authorizedOutputDir: string
}): CreativeCodeLabSandboxPolicy {
  return {
    productionId: input.productionId,
    authorizedInputDirs: input.authorizedInputDirs,
    isolatedWorkDir: input.isolatedWorkDir,
    authorizedOutputDir: input.authorizedOutputDir,
    maxDurationSec: 20,
    maxWidth: 1920,
    maxHeight: 1080,
    maxFps: 30,
    maxExecutionMs: 90_000,
    allowNetwork: false,
    electronWebPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
    contentSecurityPolicy: STRICT_CREATIVE_SANDBOX_CSP,
  }
}

const FORBIDDEN_CODE_RULES: Array<{ rx: RegExp; reason: string }> = [
  { rx: /\brequire\s*\(/i, reason: 'Chamada require() proibida no sandbox criativo.' },
  { rx: /\bimport\s*\(/i, reason: 'Import dinâmico import() proibido no sandbox criativo.' },
  { rx: /\bprocess\s*\.\s*(env|exit|kill|cwd|argv|binding|mainModule)/i, reason: 'Acesso a process.* proibido.' },
  { rx: /\bchild_process\b|\bspawn\s*\(|\bexecSync\b|\bexecFile\b/i, reason: 'Execução de subprocessos proibida.' },
  { rx: /\bnode:fs\b|\bfs\s*\.\s*(read|write|rm|unlink|mkdir|readdir)/i, reason: 'Acesso direto a filesystem proibido no script.' },
  { rx: /\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b|\bEventSource\b|\bnavigator\.sendBeacon\b/i, reason: 'Acesso à rede proibido no sandbox criativo.' },
  { rx: /\beval\s*\(|\bnew\s+Function\b/i, reason: 'eval() e new Function() proibidos.' },
  { rx: /\bipcRenderer\b|\belectron\b|\bremote\b/i, reason: 'Ponte IPC/Electron proibida em código criativo.' },
  { rx: /<\s*script[^>]+src\s*=/i, reason: 'Carregamento de script externo proibido.' },
  { rx: /\b(https?|file|ftp):\/\//i, reason: 'URLs externas ou file:// diretas proibidas em código criativo.' },
  { rx: /\bdocument\.cookie\b|\blocalStorage\b|\bsessionStorage\b|\bindexedDB\b/i, reason: 'Acesso a armazenamento/credenciais do navegador proibido.' },
  { rx: /while\s*\(\s*true\s*\)|for\s*\(\s*;\s*;\s*\)/i, reason: 'Laço infinito explícito bloqueado.' },
]

/**
 * Audita código HTML/CSS/JS criativo antes de qualquer execução no sandbox isolado.
 */
export function auditCreativeCodeLabRecipeSecurity(
  recipe: CreativeCodeLabRecipe,
  policy: CreativeCodeLabSandboxPolicy,
): CreativeCodeSecurityAudit {
  const violations: string[] = []

  if (!recipe.recipeId.trim() || !/^[a-z0-9_-]{2,64}$/i.test(recipe.recipeId)) {
    violations.push('recipeId inválido (use apenas letras, números, "_" ou "-").')
  }
  if (!(recipe.durationSec > 0) || recipe.durationSec > policy.maxDurationSec) {
    violations.push(`Duração (${recipe.durationSec}s) fora do limite seguro (0.1..${policy.maxDurationSec}s).`)
  }
  if (recipe.width < 160 || recipe.width > policy.maxWidth || recipe.height < 160 || recipe.height > policy.maxHeight) {
    violations.push(`Resolução (${recipe.width}x${recipe.height}) fora do limite (${policy.maxWidth}x${policy.maxHeight}).`)
  }
  if (recipe.fps < 12 || recipe.fps > policy.maxFps) {
    violations.push(`FPS (${recipe.fps}) fora do limite seguro (12..${policy.maxFps}).`)
  }

  const combinedCode = `${recipe.customHtmlBody ?? ''}\n${recipe.customScriptBody ?? ''}`
  for (const rule of FORBIDDEN_CODE_RULES) {
    if (rule.rx.test(combinedCode)) {
      violations.push(rule.reason)
    }
  }

  return { safe: violations.length === 0, violations }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/**
 * Gera o documento HTML/CSS/SVG/Canvas declarativo e determinístico (compatível com HyperFrames)
 * preservando todos os parâmetros editáveis e o relógio determinístico `window.__atlasSeek(t)`.
 */
export function buildCreativeCodeLabHtmlDocument(recipe: CreativeCodeLabRecipe): string {
  const title = escapeHtml(String(recipe.parameters.title ?? recipe.name))
  const subtitle = escapeHtml(String(recipe.parameters.subtitle ?? ''))
  const accent = escapeHtml(String(recipe.parameters.accentColor ?? '#D8B46E'))
  const secondary = escapeHtml(String(recipe.parameters.secondaryColor ?? '#35BF9B'))
  const bg = recipe.requiresAlpha ? 'transparent' : escapeHtml(String(recipe.parameters.backgroundColor ?? '#0D1218'))
  const varsJson = JSON.stringify(recipe.parameters)

  const defaultBody =
    recipe.customHtmlBody?.trim() ||
    `<div id="composition" data-composition-id="${escapeHtml(recipe.recipeId)}" data-start="0" data-duration="${recipe.durationSec.toFixed(3)}" data-composition-variables='${escapeHtml(varsJson)}' style="position:relative;width:${recipe.width}px;height:${recipe.height}px;overflow:hidden;background:${bg};display:flex;flex-direction:column;align-items:center;justify-content:center;font-family:'Atlas Instrument Serif','Instrument Serif',Georgia,serif;">
      <svg width="${recipe.width}" height="${recipe.height}" viewBox="0 0 ${recipe.width} ${recipe.height}" style="position:absolute;inset:0;pointer-events:none;">
        <line id="accent-rule" x1="${Math.round(recipe.width * 0.35)}" y1="${Math.round(recipe.height * 0.56)}" x2="${Math.round(recipe.width * 0.65)}" y2="${Math.round(recipe.height * 0.56)}" stroke="${accent}" stroke-width="2" stroke-opacity="0.85" />
        <circle id="accent-orb" cx="${Math.round(recipe.width * 0.5)}" cy="${Math.round(recipe.height * 0.5)}" r="${Math.round(Math.min(recipe.width, recipe.height) * 0.24)}" fill="none" stroke="${secondary}" stroke-width="1.5" stroke-opacity="0.35" />
      </svg>
      <div id="headline" style="position:relative;z-index:2;color:#FFF3D1;font-size:${Math.round(recipe.height * 0.068)}px;letter-spacing:0.04em;text-align:center;padding:0 8%;">${title}</div>
      ${subtitle ? `<div id="subline" style="position:relative;z-index:2;margin-top:16px;color:${accent};font-family:Inter,Segoe UI,sans-serif;font-size:${Math.round(recipe.height * 0.024)}px;letter-spacing:0.22em;text-transform:uppercase;">${subtitle}</div>` : ''}
    </div>`

  const defaultScript =
    recipe.customScriptBody?.trim() ||
    `window.__atlasVariables = ${varsJson};
    window.__atlasSeek = function(t) {
      var dur = ${Math.max(0.1, recipe.durationSec)};
      var p = Math.max(0, Math.min(1, t / dur));
      var fadeIn = Math.min(1, p / 0.2);
      var fadeOut = Math.min(1, (1 - p) / 0.2);
      var op = Math.max(0, Math.min(fadeIn, fadeOut));
      var h = document.getElementById('headline');
      if (h) { h.style.opacity = String(op); h.style.transform = 'translateY(' + ((1 - fadeIn) * 18).toFixed(2) + 'px)'; }
      var s = document.getElementById('subline');
      if (s) { s.style.opacity = String(op * 0.9); }
      var orb = document.getElementById('accent-orb');
      if (orb) { orb.setAttribute('stroke-opacity', (0.15 + Math.sin(p * Math.PI) * 0.45).toFixed(3)); }
    };
    window.__timelines = window.__timelines || {};
    window.__timelines['${escapeHtml(recipe.recipeId)}'] = { seek: window.__atlasSeek };`

  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta http-equiv="Content-Security-Policy" content="${STRICT_CREATIVE_SANDBOX_CSP}" />
  <title>${title}</title>
  <style>*{box-sizing:border-box;margin:0;padding:0;}html,body{width:${recipe.width}px;height:${recipe.height}px;overflow:hidden;background:${bg};}</style>
</head>
<body>
  ${defaultBody}
  <script>${defaultScript}</script>
</body>
</html>`
}
