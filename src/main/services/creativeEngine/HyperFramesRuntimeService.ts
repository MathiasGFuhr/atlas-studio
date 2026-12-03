/**
 * Fase 6 — Serviço Runtime do HyperFrames Motion Engine (Apache-2.0, zero Remotion).
 *
 * Compila contratos `EditorHyperFramesSlotContract` para receitas declarativas
 * executadas no sandbox isolado (`CreativeCodeLabRunner`), com cache determinístico
 * por SHA-256 de `(slotKind + styleProfile + variables + fps + resolution)` e saída
 * WebM VP9 alpha (`yuva420p`) pronta para composição no `exportPlan.ts`.
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { EditorHyperFramesSlotContract } from '../../../shared/editor/progressiveEdit'
import { createProductionSandboxPolicy, type CreativeCodeLabRenderArtifact } from '../../../shared/creativeEngine/creativeCodeLab'
import { compileHyperFramesSlotToRecipe } from '../../../shared/creativeEngine/hyperframesAndExport'
import { CreativeCodeLabRunner } from './CreativeCodeLabRunner'

export interface HyperFramesSlotRenderResult {
  slotId: string
  cacheHit: boolean
  cacheKey: string
  artifact: CreativeCodeLabRenderArtifact
  updatedSlot: EditorHyperFramesSlotContract
}

export class HyperFramesRuntimeService {
  private readonly runner: CreativeCodeLabRunner

  constructor(runner = new CreativeCodeLabRunner()) {
    this.runner = runner
  }

  computeCacheKey(input: {
    slot: EditorHyperFramesSlotContract
    width: number
    height: number
    fps: number
    accentColor: string
    backgroundColor: string
    mode: 'preview_proxy' | 'final_master'
  }): string {
    const canonical = JSON.stringify({
      v: input.slot.compositionSpecVersion,
      kind: input.slot.kind,
      title: input.slot.title,
      subtitle: input.slot.subtitle,
      artistName: input.slot.artistName,
      styleProfile: input.slot.styleProfile,
      durationSec: Number((input.slot.endSec - input.slot.startSec).toFixed(3)),
      width: input.width,
      height: input.height,
      fps: input.fps,
      accentColor: input.accentColor,
      backgroundColor: input.backgroundColor,
      mode: input.mode,
    })
    return crypto.createHash('sha256').update(canonical).digest('hex').slice(0, 16)
  }

  async renderSlot(input: {
    productionId: string
    projectEditorDir: string
    slot: EditorHyperFramesSlotContract
    width?: number
    height?: number
    fps?: number
    accentColor?: string
    backgroundColor?: string
    mode?: 'preview_proxy' | 'final_master'
  }): Promise<HyperFramesSlotRenderResult> {
    const width = input.width ?? 1280
    const height = input.height ?? 720
    const fps = input.fps ?? 24
    const accentColor = input.accentColor ?? '#D8B46E'
    const backgroundColor = input.backgroundColor ?? '#0D1218'
    const mode = input.mode ?? 'final_master'

    const cacheKey = this.computeCacheKey({
      slot: input.slot,
      width,
      height,
      fps,
      accentColor,
      backgroundColor,
      mode,
    })

    const cacheRoot = path.resolve(input.projectEditorDir, 'hyperframes-cache')
    const manifestPath = path.join(cacheRoot, `${cacheKey}.artifact.json`)

    if (fs.existsSync(manifestPath)) {
      try {
        const cached = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as CreativeCodeLabRenderArtifact
        if (cached.outputPath && fs.existsSync(cached.outputPath)) {
          return {
            slotId: input.slot.slotId,
            cacheHit: true,
            cacheKey,
            artifact: cached,
            updatedSlot: { ...input.slot, status: 'rendered_overlay' },
          }
        }
      } catch {
        /* re-renderiza se cache corrompido */
      }
    }

    const recipe = compileHyperFramesSlotToRecipe(input.slot, {
      width,
      height,
      fps,
      accentColor,
      backgroundColor,
    })
    recipe.recipeId = `hf_${cacheKey}`

    const policy = createProductionSandboxPolicy({
      productionId: input.productionId,
      authorizedInputDirs: [input.projectEditorDir],
      isolatedWorkDir: path.join(cacheRoot, '_work'),
      authorizedOutputDir: cacheRoot,
    })
    fs.mkdirSync(cacheRoot, { recursive: true })
    fs.mkdirSync(policy.isolatedWorkDir, { recursive: true })

    const artifact = await this.runner.renderRecipe({ recipe, policy, mode })
    fs.writeFileSync(manifestPath, JSON.stringify(artifact, null, 2), 'utf8')

    return {
      slotId: input.slot.slotId,
      cacheHit: false,
      cacheKey,
      artifact,
      updatedSlot: { ...input.slot, status: 'rendered_overlay' },
    }
  }
}
