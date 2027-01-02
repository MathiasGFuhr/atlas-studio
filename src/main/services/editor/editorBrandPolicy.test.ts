import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ATLAS_BRANDING_FORBIDDEN_CODE } from '../../../shared/editor/brandPolicy'
import { buildSafeBlenderPythonScript, BlenderHeadlessService } from '../creativeRuntime/BlenderHeadlessService'
import { CreativeCodeLabRuntimeService } from '../creativeRuntime/CreativeCodeLabRuntimeService'
import { createCreativeRuntimeMcpExtension } from '../creativeRuntime/CreativeRuntimeMcpExtension'
import { RemotionCompositionEngine } from '../creativeRuntime/RemotionCompositionEngine'
import { buildClosingCreditsPlatesHtml, buildProductionCreditsList } from './artistOutroCreditsGenerator'
import { buildArtistWatermarkHtml } from './artistWatermarkGenerator'
import { mapHyperFramesSlotToTemplateInvocation } from './hyperframesPoc'
import { buildVideoWatermark } from './videoWatermark'
import { createEmptyTimeline } from '../../../shared/editor/timelineOps'
import type { EditorProject } from '../../../shared/editor/types'

describe('editorBrandPolicy (processo principal — bloqueio de marca Atlas nos motores de vídeo)', () => {
  let tempDir = ''

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-brand-policy-'))
  })

  afterEach(() => {
    if (tempDir && fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true })
    }
  })

  it('CreativeCodeLabRuntimeService bloqueia HTML ou parameters com marca Atlas antes de renderizar', async () => {
    const service = new CreativeCodeLabRuntimeService()
    const badHtmlRes = await service.executeAndInspect({
      compositionId: 'abertura_bad',
      projectId: 'proj-1',
      engine: 'hyperframes_html',
      title: 'Abertura',
      width: 1280,
      height: 720,
      fps: 24,
      durationSec: 2,
      transparentBackground: true,
      compositionRole: 'title_overlay',
      outputFormat: 'webm_vp9_alpha',
      htmlSource: '<div>FEAR IS A HORSE</div><div>YRSA HALD · ATLAS AI STUDIO</div><script>window.__ATLAS_SEEK__=()=>{}</script>',
      parameters: {},
      runtimeHomeOverride: tempDir,
    })
    expect(badHtmlRes.ok).toBe(false)
    expect(badHtmlRes.error).toContain(ATLAS_BRANDING_FORBIDDEN_CODE)

    const badParamsRes = await service.executeAndInspect({
      compositionId: 'abertura_bad_params',
      projectId: 'proj-1',
      engine: 'hyperframes_html',
      title: 'Abertura',
      width: 1280,
      height: 720,
      fps: 24,
      durationSec: 2,
      transparentBackground: true,
      compositionRole: 'title_overlay',
      outputFormat: 'webm_vp9_alpha',
      htmlSource: '<div id="t"></div><script>window.__ATLAS_SEEK__=()=>{}</script>',
      parameters: { subtitle: 'YRSA HALD · Atlas IA' },
      runtimeHomeOverride: tempDir,
    })
    expect(badParamsRes.ok).toBe(false)
    expect(badParamsRes.error).toContain(ATLAS_BRANDING_FORBIDDEN_CODE)
  })

  it('RemotionCompositionEngine bloqueia tsxSource ou inputProps com marca Atlas antes do bundling', async () => {
    const engine = new RemotionCompositionEngine()
    const badPropsRes = await engine.renderComposition({
      compositionId: 'intro_bad_props',
      projectId: 'proj-1',
      title: 'Abertura',
      tsxSource: `
        import React from 'react'
        import { AbsoluteFill } from 'remotion'
        export default function Main({ subtitle }: { subtitle?: string }) {
          return <AbsoluteFill><div>{subtitle}</div></AbsoluteFill>
        }
      `,
      inputProps: { subtitle: 'YRSA HALD · ATLAS AI STUDIO' },
      durationSec: 3,
      transparentBackground: true,
      compositionRole: 'title_overlay',
      outputFormat: 'webm_vp9_alpha',
      runtimeHomeOverride: tempDir,
    })
    expect(badPropsRes.ok).toBe(false)
    expect(badPropsRes.error).toContain(ATLAS_BRANDING_FORBIDDEN_CODE)
  })

  it('BlenderHeadlessService bloqueia marca Atlas e não usa "ATLAS STUDIO" como título padrão', async () => {
    const defaultScript = buildSafeBlenderPythonScript({
      req: {
        sceneId: 's1',
        projectId: 'p1',
        archetype: '3d_extruded_title',
        width: 1280,
        height: 720,
        fps: 24,
        durationSec: 2,
        artisticRationale: 'Teste',
      },
      blendFilePath: path.join(tempDir, 's1.blend'),
      framesOutputPrefix: path.join(tempDir, 'frame_'),
    })
    expect(defaultScript).not.toContain('"ATLAS STUDIO"')

    const blender = new BlenderHeadlessService()
    const badRes = await blender.prepareAndRenderScene({
      sceneId: 's2',
      projectId: 'p1',
      archetype: '3d_extruded_title',
      titleText: 'FEAR IS A HORSE',
      subtitleText: 'YRSA HALD · ATLAS AI STUDIO',
      width: 1280,
      height: 720,
      fps: 24,
      durationSec: 2,
      artisticRationale: 'Teste',
      runtimeHomeOverride: tempDir,
    })
    expect(badRes.ok).toBe(false)
    expect(badRes.error).toContain(ATLAS_BRANDING_FORBIDDEN_CODE)
  })

  it('artistOutroCreditsGenerator e artistWatermarkGenerator nunca inserem "Atlas Studio" ou "Atlas IA"', () => {
    const credits = buildProductionCreditsList({
      artistName: 'Yrsa Hald',
      bandMembers: [{ name: 'Erik Lind', instrument: 'Violão' }],
      productionCredit: 'Atlas Studio',
    })
    expect(JSON.stringify(credits)).not.toMatch(/atlas/i)

    const soloCredits = buildProductionCreditsList({ artistName: 'Yrsa Hald' })
    expect(JSON.stringify(soloCredits)).not.toMatch(/atlas/i)

    const plates = buildClosingCreditsPlatesHtml({
      artistName: 'Yrsa Hald',
      songTitle: 'Fear Is a Horse',
      finalMessage: 'Obrigado por assistir.',
      credits: soloCredits,
      year: 2027,
    })
    const combined = `${plates.act1MessageHtml}\n${plates.act2CreditsHtml}\n${plates.act3SignatureHtml}`
    expect(combined).not.toMatch(/atlas\s*(studio|ai|ia)/i)

    const emptyWm = buildArtistWatermarkHtml({ artistName: '' })
    expect(emptyWm.html).not.toMatch(/atlas\s*studio/i)
  })

  it('hyperframesPoc não coloca "ATLAS STUDIO" ou "Atlas Studio" nas variáveis dos slots', () => {
    const titleRecipe = mapHyperFramesSlotToTemplateInvocation({
      slotId: 'opening',
      kind: 'cinematic_title',
      status: 'planned_contract',
      trackId: 't1',
      title: 'Fear Is a Horse',
      artistName: 'Yrsa Hald',
      startSec: 0,
      endSec: 4,
      styleProfile: 'atlas-noir',
      compositionSpecVersion: '1.0',
    })
    expect(JSON.stringify(titleRecipe.variables)).not.toMatch(/atlas/i)

    const outroRecipe = mapHyperFramesSlotToTemplateInvocation({
      slotId: 'outro',
      kind: 'custom_outro',
      status: 'planned_contract',
      trackId: 't1',
      title: 'Fear Is a Horse',
      startSec: 170,
      endSec: 180,
      compositionSpecVersion: '1.0',
    })
    expect(JSON.stringify(outroRecipe.variables)).not.toMatch(/atlas/i)
  })

  it('buildVideoWatermark bloqueia tentativa explícita de inserir marca Atlas', async () => {
    const project = {
      id: 'ed-brand-1',
      name: 'Fear Is a Horse',
      channelId: null,
      channelName: 'Yrsa Hald',
      musicProjectId: null,
      musicTrackId: null,
      musicName: 'Fear Is a Horse',
      timeline: createEmptyTimeline('16:9'),
      timelineVersion: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    } as unknown as EditorProject

    await expect(
      buildVideoWatermark(project, { artistName: 'Yrsa Hald · Atlas AI Studio', outputDir: tempDir }),
    ).rejects.toThrow(ATLAS_BRANDING_FORBIDDEN_CODE)

    await expect(
      buildVideoWatermark(project, { songTitle: 'Fear Is a Horse — Atlas IA', outputDir: tempDir }),
    ).rejects.toThrow(ATLAS_BRANDING_FORBIDDEN_CODE)
  })

  it('CreativeRuntimeMcpExtension devolve retryable_error com ATLAS_BRANDING_FORBIDDEN ao bloquear Code Lab, Remotion e Blender', async () => {
    const ext = createCreativeRuntimeMcpExtension({ runtimeHomeOverride: tempDir })

    const codeLabRes = await ext.execute('execute_creative_code', {
      compositionId: 'intro_atlas_block',
      projectId: 'proj-1',
      engine: 'hyperframes_html',
      title: 'Abertura',
      htmlSource: '<div>YRSA HALD · ATLAS AI STUDIO</div><script>window.__ATLAS_SEEK__=()=>{}</script>',
      transparentBackground: true,
      compositionRole: 'title_overlay',
      outputFormat: 'webm_vp9_alpha',
    })
    expect(codeLabRes.status).toBe('retryable_error')
    expect(codeLabRes.error?.code).toBe(ATLAS_BRANDING_FORBIDDEN_CODE)

    const remotionRes = await ext.execute('render_remotion_video', {
      compositionId: 'remotion_atlas_block',
      projectId: 'proj-1',
      title: 'Abertura',
      durationSec: 3,
      tsxSource: `
        import React from 'react'
        import { AbsoluteFill } from 'remotion'
        export default function Main() {
          return <AbsoluteFill><div>YRSA HALD · ATLAS AI STUDIO</div></AbsoluteFill>
        }
      `,
      transparentBackground: true,
      compositionRole: 'title_overlay',
      outputFormat: 'webm_vp9_alpha',
    })
    expect(remotionRes.status).toBe('retryable_error')
    expect(remotionRes.error?.code).toBe(ATLAS_BRANDING_FORBIDDEN_CODE)

    const blenderRes = await ext.execute('render_blender_scene', {
      sceneId: 'title3d_atlas_block',
      projectId: 'proj-1',
      archetype: '3d_extruded_title',
      titleText: 'ATLAS IA',
      artisticRationale: 'Teste',
    })
    expect(blenderRes.status).toBe('retryable_error')
    expect(blenderRes.error?.code).toBe(ATLAS_BRANDING_FORBIDDEN_CODE)
  })
})
