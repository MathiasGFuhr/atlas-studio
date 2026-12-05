/**
 * Fase 5 — Executor Isolado do Creative Code Lab.
 *
 * Renderiza composições programáveis sob demanda (transições autorais, dupla exposição,
 * máscaras animadas, tipografia cinética, partículas atmosféricas, animação de fotografias,
 * aberturas e encerramentos personalizados) com:
 * 1. Isolamento real: auditoria estática de código + jail canônico de diretórios +
 *    política Electron sandbox (`sandbox: true`, `nodeIntegration: false`, rede bloqueada).
 * 2. Ciclo completo: prévia rápida -> extração de frame -> inspeção real via FFmpeg (`signalstats`) ->
 *    renderização final preservando fonte editável (`source.html` + `recipe.json`).
 * 3. Biblioteca de receitas reutilizáveis com trava `autoApplyToFutureProductions: false`.
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {
  auditCreativeCodeLabRecipeSecurity,
  buildCreativeCodeLabHtmlDocument,
  type CreativeCodeLabRecipe,
  type CreativeCodeLabRenderArtifact,
  type CreativeCodeLabSandboxPolicy,
} from '../../../shared/creativeEngine/creativeCodeLab'
import { runFfmpegResult } from '../audio/ffmpeg'
import { probeVideo } from '../media/ffmpegVideo'

function normalizeWinCase(p: string): string {
  const resolved = path.resolve(p)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

export function isPathInsideDir(candidatePath: string, rootDir: string): boolean {
  const normCandidate = normalizeWinCase(candidatePath)
  const normRoot = normalizeWinCase(rootDir)
  const rel = path.relative(normRoot, normCandidate)
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

export function assertPathInsideSandbox(
  candidatePath: string,
  allowedDirs: readonly string[],
  actionLabel: string,
): string {
  const resolved = path.resolve(candidatePath)
  // Bloqueia explicitamente acesso ao código-fonte do Atlas ou arquivos de segredo/env
  const lower = resolved.toLowerCase().replace(/\\/g, '/')
  if (/\/\.env(\.|$)|\/src\/main\/|\/src\/renderer\/|credentials|secrets\.json/i.test(lower)) {
    throw new Error(`SANDBOX_VIOLATION (${actionLabel}): acesso bloqueado a caminho protegido (${path.basename(resolved)}).`)
  }
  const ok = allowedDirs.some((dir) => isPathInsideDir(resolved, dir))
  if (!ok) {
    throw new Error(
      `SANDBOX_VIOLATION (${actionLabel}): caminho "${resolved}" está fora dos diretórios autorizados da produção.`,
    )
  }
  return resolved
}

function escapeDrawtext(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/:/g, '\\:')
    // Na sintaxe level-1 do FFmpeg, '\'' dentro de '...' fecha a aspa simples;
    // substituir por apóstrofo tipográfico evita quebra ou injeção no filtergraph.
    .replace(/'/g, '\u2019')
    .replace(/%/g, '\\%')
    .replace(/\r?\n/g, ' ')
}

function hexToFfmpegColor(raw: unknown, fallback: string): string {
  const str = typeof raw === 'string' && /^#[0-9a-f]{6}$/i.test(raw.trim()) ? raw.trim() : fallback
  return `0x${str.slice(1)}`
}

async function measureFrameMeanLuma(framePath: string): Promise<number | null> {
  try {
    const res = await runFfmpegResult(
      ['-hide_banner', '-i', framePath, '-vf', 'signalstats,metadata=print:file=-', '-f', 'null', '-'],
      { timeoutMs: 15_000, allowNonZero: true, label: 'CreativeCodeLab · Inspeção Luma' },
    )
    const combined = `${res.stdout}\n${res.stderr}`
    const match = /lavfi\.signalstats\.YAVG=([0-9.]+)/.exec(combined)
    return match ? Number(Number(match[1]).toFixed(2)) : null
  } catch {
    return null
  }
}

export class CreativeCodeLabRunner {
  /**
   * Renderiza prévia leve (640x360 @ 15fps) ou versão final de uma receita criativa,
   * respeitando o sandbox da produção e inspecionando o resultado renderizado via FFmpeg.
   */
  async renderRecipe(input: {
    recipe: CreativeCodeLabRecipe
    policy: CreativeCodeLabSandboxPolicy
    mode: 'preview_proxy' | 'final_master'
  }): Promise<CreativeCodeLabRenderArtifact> {
    const { recipe, policy, mode } = input

    // 1. Auditoria estática obrigatória de segurança do código/parâmetros
    const audit = auditCreativeCodeLabRecipeSecurity(recipe, policy)
    if (!audit.safe) {
      throw new Error(`SANDBOX_SECURITY_REJECTED: ${audit.violations.join(' ')}`)
    }

    // 2. Validação de jail de todos os arquivos de entrada da produção
    const validatedInputs: string[] = []
    for (const rawIn of recipe.authorizedMediaInputs ?? []) {
      const safePath = assertPathInsideSandbox(rawIn, policy.authorizedInputDirs, 'read_input')
      if (!fs.existsSync(safePath)) {
        throw new Error(`Asset autorizado não encontrado para composição: ${path.basename(safePath)}`)
      }
      validatedInputs.push(safePath)
    }

    // 3. Diretório de saída isolado dentro da pasta autorizada da produção
    const recipeDir = assertPathInsideSandbox(
      path.join(policy.authorizedOutputDir, recipe.recipeId),
      [policy.authorizedOutputDir, policy.isolatedWorkDir],
      'write_output',
    )
    fs.mkdirSync(recipeDir, { recursive: true })

    // 4. Preserva projeto fonte 100% editável (HTML declarativo + JSON da receita + parâmetros)
    const sourceHtmlPath = path.join(recipeDir, 'index.html')
    const recipeJsonPath = path.join(recipeDir, 'recipe.json')
    fs.writeFileSync(sourceHtmlPath, buildCreativeCodeLabHtmlDocument(recipe), 'utf8')
    fs.writeFileSync(
      recipeJsonPath,
      JSON.stringify(
        {
          ...recipe,
          autoApplyToFutureProductions: false,
          sandboxPolicySummary: {
            productionId: policy.productionId,
            allowNetwork: policy.allowNetwork,
            electronWebPreferences: policy.electronWebPreferences,
            contentSecurityPolicy: policy.contentSecurityPolicy,
          },
        },
        null,
        2,
      ),
      'utf8',
    )

    const width = mode === 'preview_proxy' ? Math.min(640, recipe.width) : recipe.width
    const height = mode === 'preview_proxy' ? Math.min(360, recipe.height) : recipe.height
    const fps = mode === 'preview_proxy' ? Math.min(15, recipe.fps) : recipe.fps
    const format: 'webm-vp9-alpha' | 'mp4' = recipe.requiresAlpha ? 'webm-vp9-alpha' : 'mp4'
    const ext = format === 'webm-vp9-alpha' ? 'webm' : 'mp4'
    const outputPath = path.join(recipeDir, `${recipe.recipeId}_${mode}.${ext}`)

    const ffArgs = this.buildFfmpegArgsForRecipe({
      recipe,
      validatedInputs,
      width,
      height,
      fps,
      format,
      outputPath,
    })

    await runFfmpegResult(ffArgs, {
      timeoutMs: policy.maxExecutionMs,
      timeoutMessage: `Creative Code Lab excedeu o tempo limite (${policy.maxExecutionMs}ms) ao renderizar "${recipe.recipeId}".`,
      failMessage: `Falha ao renderizar composição "${recipe.recipeId}" no Creative Code Lab.`,
      label: `CreativeCodeLab · ${recipe.name}`,
    })

    if (!fs.existsSync(outputPath) || fs.statSync(outputPath).size < 256) {
      throw new Error(`Artefato renderizado vazio em ${outputPath}.`)
    }

    // 5. Inspeção técnica real do resultado renderizado (duração + extração de frame + signalstats YAVG)
    const probed = await probeVideo(outputPath)
    const midTime = Math.max(0.05, Math.min(probed.duration - 0.05, probed.duration * 0.5))
    const previewFramePath = path.join(recipeDir, `${recipe.recipeId}_${mode}_inspect.png`)
    const frameArgs =
      format === 'webm-vp9-alpha'
        ? ['-y', '-hide_banner', '-c:v', 'libvpx-vp9', '-ss', midTime.toFixed(3), '-i', outputPath, '-frames:v', '1', previewFramePath]
        : ['-y', '-hide_banner', '-ss', midTime.toFixed(3), '-i', outputPath, '-frames:v', '1', previewFramePath]
    await runFfmpegResult(frameArgs, {
      timeoutMs: 20_000,
      label: 'CreativeCodeLab · Frame de Inspeção',
    })

    const frameExtracted = fs.existsSync(previewFramePath) && fs.statSync(previewFramePath).size > 100
    const meanLuma = frameExtracted ? await measureFrameMeanLuma(previewFramePath) : null
    const durationMatches = Math.abs(probed.duration - recipe.durationSec) <= 0.45
    const fileBuf = fs.readFileSync(outputPath)
    const sha256 = crypto.createHash('sha256').update(fileBuf).digest('hex')

    return {
      recipeId: recipe.recipeId,
      name: recipe.name,
      kind: recipe.kind,
      renderMode: mode,
      outputPath,
      format,
      hasAlpha: recipe.requiresAlpha,
      width: probed.width || width,
      height: probed.height || height,
      fps: probed.fps || fps,
      durationSec: Number(probed.duration.toFixed(3)),
      sourceHtmlPath,
      recipeJsonPath,
      previewFramePath: frameExtracted ? previewFramePath : null,
      sha256,
      inspection: {
        inspected: true,
        nonEmpty: fileBuf.length > 256,
        durationMatches,
        frameExtracted,
        meanLuma,
        notes: `Render ${mode} inspecionado: ${probed.width}x${probed.height}, ${probed.duration.toFixed(2)}s, YAVG=${meanLuma ?? 'n/a'}.`,
      },
      autoApplyToFutureProductions: false,
      renderedAt: new Date().toISOString(),
    }
  }

  private buildFfmpegArgsForRecipe(input: {
    recipe: CreativeCodeLabRecipe
    validatedInputs: string[]
    width: number
    height: number
    fps: number
    format: 'webm-vp9-alpha' | 'mp4'
    outputPath: string
  }): string[] {
    const { recipe, validatedInputs, width, height, fps, format, outputPath } = input
    const dur = recipe.durationSec.toFixed(3)
    const accent = hexToFfmpegColor(recipe.parameters.accentColor, '#D8B46E')
    const bgHex = hexToFfmpegColor(recipe.parameters.backgroundColor, '#0D1218')
    const title = escapeDrawtext(String(recipe.parameters.title ?? recipe.name).slice(0, 72))
    const subtitle = escapeDrawtext(String(recipe.parameters.subtitle ?? '').slice(0, 80))
    const titleSize = Math.max(18, Math.round(height * 0.068))
    const subSize = Math.max(12, Math.round(height * 0.03))

    const encodeArgs =
      format === 'webm-vp9-alpha'
        ? [
            '-c:v',
            'libvpx-vp9',
            '-pix_fmt',
            'yuva420p',
            '-auto-alt-ref',
            '0',
            '-b:v',
            '0',
            '-crf',
            '30',
            '-deadline',
            'realtime',
            '-cpu-used',
            '6',
            '-metadata:s:v:0',
            'alpha_mode=1',
            '-an',
            outputPath,
          ]
        : [
            '-c:v',
            'libx264',
            '-preset',
            'ultrafast',
            '-crf',
            '20',
            '-pix_fmt',
            'yuv420p',
            '-movflags',
            '+faststart',
            '-an',
            outputPath,
          ]

    // Caso 1: Dupla exposição real entre 2 vídeos/imagens autorizados da produção
    if (recipe.kind === 'double_exposure' && validatedInputs.length >= 2) {
      const blendOpacity = Math.max(0.2, Math.min(0.8, Number(recipe.parameters.blendOpacity ?? 0.45)))
      const graph = [
        `[0:v]fps=${fps},scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},format=rgba[a]`,
        `[1:v]fps=${fps},scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},format=rgba,colorchannelmixer=aa=${blendOpacity.toFixed(2)}[b]`,
        `[a][b]blend=all_mode=screen:all_opacity=${blendOpacity.toFixed(2)},fade=t=in:st=0:d=0.35,fade=t=out:st=${Math.max(0, recipe.durationSec - 0.35).toFixed(3)}:d=0.35[vout]`,
      ].join(';')
      return [
        '-y',
        '-hide_banner',
        '-t',
        dur,
        '-i',
        validatedInputs[0]!,
        '-t',
        dur,
        '-i',
        validatedInputs[1]!,
        '-filter_complex',
        graph,
        '-map',
        '[vout]',
        ...encodeArgs,
      ]
    }

    // Caso 2: Animação orgânica de fotografia / depth parallax com zoompan determinístico
    if ((recipe.kind === 'photo_animation' || recipe.kind === 'depth_parallax') && validatedInputs.length >= 1) {
      const totalFrames = Math.max(2, Math.round(recipe.durationSec * fps))
      const zoomEnd = Math.max(1.04, Math.min(1.28, Number(recipe.parameters.zoomEnd ?? 1.12)))
      const zoomStep = ((zoomEnd - 1) / totalFrames).toFixed(6)
      const vf = [
        `scale=${Math.round(width * 1.25)}:${Math.round(height * 1.25)}:force_original_aspect_ratio=increase`,
        `zoompan=z='min(${zoomEnd.toFixed(2)},1+${zoomStep}*on)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=${width}x${height}:fps=${fps}`,
        `fade=t=in:st=0:d=0.35`,
        `fade=t=out:st=${Math.max(0, recipe.durationSec - 0.35).toFixed(3)}:d=0.35`,
      ].join(',')
      return [
        '-y',
        '-hide_banner',
        '-loop',
        '1',
        '-t',
        dur,
        '-i',
        validatedInputs[0]!,
        '-vf',
        vf,
        ...encodeArgs,
      ]
    }

    // Caso 3: Composição gráfica/tipográfica/atmosférica/transição autoral com ou sem alpha
    const baseSource = recipe.requiresAlpha
      ? `color=c=black@0.0:s=${width}x${height}:r=${fps}:d=${dur},format=rgba`
      : `color=c=${bgHex}:s=${width}x${height}:r=${fps}:d=${dur},format=rgba`

    const fadeDur = Math.min(0.45, recipe.durationSec * 0.25).toFixed(3)
    const fadeOutStart = Math.max(0, recipe.durationSec - Number(fadeDur)).toFixed(3)
    const filters: string[] = []

    if (recipe.kind === 'authorial_transition' || recipe.kind === 'animated_mask') {
      const barH = Math.max(8, Math.round(height * 0.012))
      filters.push(
        `drawbox=x='(iw*t/${dur})-(iw*0.18)':y=0:w='iw*0.36':h=ih:color=${accent}@0.65:t=fill`,
        `drawbox=x=0:y='ih/2-${Math.round(barH / 2)}':w=iw:h=${barH}:color=0xFFF3D1@0.85:t=fill`,
      )
    } else if (recipe.kind === 'atmospheric_particles' || recipe.kind === 'audio_reactive_graphics') {
      const yBase = Math.round(height * 0.78)
      const barW = Math.max(6, Math.round(width * 0.018))
      for (let i = 0; i < 8; i += 1) {
        const bx = Math.round(width * (0.2 + i * 0.08))
        const amp = Math.round(height * (0.06 + (i % 3) * 0.04))
        filters.push(
          `drawbox=x=${bx}:y='${yBase}-abs(sin(t*${(2.4 + i * 0.5).toFixed(1)}+${i}))*${amp}':w=${barW}:h='${Math.round(height * 0.04)}+abs(sin(t*${(2.4 + i * 0.5).toFixed(1)}+${i}))*${amp}':color=${accent}@0.75:t=fill`,
        )
      }
      if (title) {
        filters.push(
          `drawtext=text='${title}':fontsize=${subSize}:fontcolor=0xFFF3D1:x=(w-text_w)/2:y=${Math.round(height * 0.88)}`,
        )
      }
    } else {
      // Tipografia cinética / abertura cinematográfica / encerramento / overlay narrativo
      const ruleY = Math.round(height * 0.56)
      const ruleW = Math.round(width * 0.28)
      const ruleX = Math.round((width - ruleW) / 2)
      filters.push(
        `drawbox=x=${ruleX}:y=${ruleY}:w=${ruleW}:h=2:color=${accent}@0.9:t=fill`,
        `drawtext=text='${title}':fontsize=${titleSize}:fontcolor=0xFFF3D1:x=(w-text_w)/2:y='(h*0.44)-text_h/2'`,
      )
      if (subtitle) {
        filters.push(
          `drawtext=text='${subtitle}':fontsize=${subSize}:fontcolor=${accent}:x=(w-text_w)/2:y='(h*0.62)-text_h/2'`,
        )
      }
    }

    filters.push(
      `fade=t=in:st=0:d=${fadeDur}:alpha=${recipe.requiresAlpha ? '1' : '0'}`,
      `fade=t=out:st=${fadeOutStart}:d=${fadeDur}:alpha=${recipe.requiresAlpha ? '1' : '0'}`,
    )

    return [
      '-y',
      '-hide_banner',
      '-f',
      'lavfi',
      '-i',
      baseSource,
      '-vf',
      filters.join(','),
      ...encodeArgs,
    ]
  }

  /**
   * Salva uma receita bem-sucedida como recurso reutilizável da biblioteca criativa,
   * sempre marcada com `autoApplyToFutureProductions: false` para nunca gerar repetição automática.
   */
  saveReusableRecipe(recipe: CreativeCodeLabRecipe, libraryRootDir: string): string {
    const dir = path.resolve(libraryRootDir, 'reusable-effects')
    fs.mkdirSync(dir, { recursive: true })
    const safeId = String(recipe.recipeId ?? '')
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 96)
    if (!safeId) {
      throw new Error('SANDBOX_VIOLATION (saveReusableRecipe): recipeId inválido.')
    }
    const outPath = assertPathInsideSandbox(path.join(dir, `${safeId}.json`), [dir], 'saveReusableRecipe')
    const tmpPath = `${outPath}.${process.pid}.${Date.now()}.tmp`
    fs.writeFileSync(
      tmpPath,
      JSON.stringify(
        {
          ...recipe,
          recipeId: safeId,
          saveAsReusableResource: true,
          autoApplyToFutureProductions: false,
          savedAt: new Date().toISOString(),
        },
        null,
        2,
      ),
      'utf8',
    )
    fs.renameSync(tmpPath, outPath)
    return outPath
  }
}
