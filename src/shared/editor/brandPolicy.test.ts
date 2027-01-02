import { describe, expect, it } from 'vitest'
import {
  ATLAS_BRANDING_FORBIDDEN_CODE,
  NO_ATLAS_VIDEO_BRANDING_RULE,
  assertNoAtlasVideoBranding,
  findForbiddenAtlasBrandingInCode,
  findForbiddenAtlasBrandingInValue,
  findForbiddenAtlasVideoBranding,
} from './brandPolicy'
import { buildAgenticChatPrompt } from './agenticChatContext'
import { buildCreativeExcellenceLines } from './creativeExcellence'
import { buildStageBriefing, buildStagedPlanningBriefing, type StagedEditJob } from './stagedEdit'
import { applyEditorAiDirectorPlan, buildEditorAiDirectorPrompt } from './aiDirector'
import { EDITOR_TEXT_TEMPLATES } from './textTemplatesCatalog'
import { buildVideoWatermarkHtml, watermarkSongTitle } from './watermarkDesign'
import { DEFAULT_REMOTION_STARTER_TSX, auditRemotionTsxSafety } from '../creativeRuntime/remotion'
import { applyTimelinePatchOperations, validateTimelineAgainstMaster } from '../aiStudio/timelinePatchOps'
import { createEmptyTimeline, insertTextClip, makeTrack } from './timelineOps'
import { buildOpenCreativeDirectorPrompt } from '../creativeEngine/montageLabAndDirector'

describe('brandPolicy — proibição de marca Atlas na edição de vídeos', () => {
  describe('detecção de texto visível proibido', () => {
    it.each([
      'YRSA HALD · ATLAS AI STUDIO',
      'FEAR IS A HORSE — ATLAS IA',
      'Atlas IA',
      'ATLAS IA',
      'Atlas AI',
      'ATLAS AI',
      'Atlas Studio',
      'ATLAS STUDIO',
      'Atlas AI Studio',
      'Atlas IA Studio',
      'Atlas AI Director',
      'Atlas Preview',
      'Atlas Flow',
      'Atlas Neural',
      'AtlasMotion',
      'Atlas Motion',
      '@atlas',
      '@atlasstudio',
      '@atlasai',
      '@atlasia',
      '#atlasstudio',
      '#atlasia',
      '#atlasai',
      'PRODUÇÃO ORIGINAL · ATLAS STUDIO',
      'A FILM BY ATLAS',
      'Produzido por Atlas',
      'Editado por Atlas',
      'Powered by Atlas',
      'equipe Atlas',
      '— Atlas',
      'YRSA HALD · ATLAS',
      'ATLAS | OFFICIAL VIDEO',
      'ATLAS',
      '  atlas  ',
    ])('bloqueia marca Atlas proibida em "%s"', (text) => {
      expect(findForbiddenAtlasVideoBranding(text)).not.toBeNull()
      expect(() => assertNoAtlasVideoBranding(text)).toThrow(ATLAS_BRANDING_FORBIDDEN_CODE)
    })

    it.each([
      '',
      'FEAR IS A HORSE',
      'YRSA HALD',
      'Daniel de Jesus',
      'Seu Filho Vai Voltar',
      'OFFICIAL MUSIC VIDEO',
      'Holding Up the World Like Atlas',
      'Mount Atlas',
      'Atlas of the Heart',
      'Across the Atlas Mountains',
    ])('permite texto artístico legítimo "%s"', (text) => {
      expect(findForbiddenAtlasVideoBranding(text)).toBeNull()
      expect(() => assertNoAtlasVideoBranding(text)).not.toThrow()
    })
  })

  describe('detecção em código criativo (Remotion TSX, HTML/Code Lab, Blender Python)', () => {
    it('bloqueia texto visível com Atlas AI Studio ou Atlas IA em TSX Remotion', () => {
      const badTsx = `
        import React from 'react'
        import { AbsoluteFill } from 'remotion'
        export default function Main() {
          return <AbsoluteFill><div>FEAR IS A HORSE</div><div>YRSA HALD · ATLAS AI STUDIO</div></AbsoluteFill>
        }
      `
      expect(findForbiddenAtlasBrandingInCode(badTsx, 'tsx')).not.toBeNull()

      const badTsx2 = `
        import React from 'react'
        import { AbsoluteFill } from 'remotion'
        export default function Main({ subtitle = 'Atlas IA' }) {
          return <AbsoluteFill><span>{subtitle}</span></AbsoluteFill>
        }
      `
      expect(findForbiddenAtlasBrandingInCode(badTsx2, 'tsx')).not.toBeNull()

      const badStandalone = `
        import React from 'react'
        import { AbsoluteFill } from 'remotion'
        export default function Main() {
          return <AbsoluteFill><span>ATLAS</span></AbsoluteFill>
        }
      `
      expect(findForbiddenAtlasBrandingInCode(badStandalone, 'tsx')).not.toBeNull()
    })

    it('permite props.atlas, staticFile e comentários internos legítimos em TSX Remotion', () => {
      const goodTsx = `
        import React from 'react'
        import { AbsoluteFill, OffthreadVideo, staticFile } from 'remotion'
        // Composição criada para o vídeo (usa props.atlas.media)
        export default function Main(props: any) {
          const src = staticFile(props.atlas.media.clipA)
          const beats = props.atlas.beats.downbeatTimesSec
          return (
            <AbsoluteFill data-count={beats.length}>
              <OffthreadVideo src={src} />
              <div>FEAR IS A HORSE</div>
              <div>YRSA HALD</div>
            </AbsoluteFill>
          )
        }
      `
      expect(findForbiddenAtlasBrandingInCode(goodTsx, 'tsx')).toBeNull()
    })

    it('bloqueia marca Atlas em HTML/Code Lab mas permite window.__ATLAS_SEEK__ e APIs internas', () => {
      const badHtml = `<div class="sub">YRSA HALD · ATLAS AI STUDIO</div><script>window.__ATLAS_SEEK__ = () => {};</script>`
      expect(findForbiddenAtlasBrandingInCode(badHtml, 'html')).not.toBeNull()

      const badHtml2 = `<div class="credit">Editado por Atlas IA</div>`
      expect(findForbiddenAtlasBrandingInCode(badHtml2, 'html')).not.toBeNull()

      const goodHtml = `
        <!-- Comentário interno do template -->
        <style>body { font-family: 'Atlas Instrument Serif', Georgia, serif; }</style>
        <div class="title">FEAR IS A HORSE</div>
        <div class="sub">YRSA HALD</div>
        <script>
          window.__ATLAS_SEEK__ = function(frame, timeSec, progress) {
            void window.__ATLAS_META__;
            void window.__ATLAS_PARAMS__;
            void window.__ATLAS_AUDIO__;
          };
          window.__atlasRenderReady = true;
        </script>
      `
      expect(findForbiddenAtlasBrandingInCode(goodHtml, 'html')).toBeNull()
    })

    it('bloqueia marca Atlas em Python Blender mas permite nomes internos de cena/câmera/material', () => {
      const badPy = `
        import bpy
        font_curve.body = "ATLAS AI STUDIO"
      `
      expect(findForbiddenAtlasBrandingInCode(badPy, 'python')).not.toBeNull()

      const goodPy = `
        # Atlas Studio Creative Runtime — Blender Headless 3D Script
        import bpy
        world = bpy.data.worlds.new("AtlasWorld")
        cam_data = bpy.data.cameras.new("AtlasCamera")
        mat = bpy.data.materials.new("AtlasGoldMaterial")
        font_curve.body = "FEAR IS A HORSE"
        sub_curve.body = "YRSA HALD"
      `
      expect(findForbiddenAtlasBrandingInCode(goodPy, 'python')).toBeNull()
    })

    it('inspeciona recursivamente inputProps e parameters ignorando metadados internos', () => {
      expect(
        findForbiddenAtlasBrandingInValue({
          headline: 'FEAR IS A HORSE',
          subtitle: 'YRSA HALD · ATLAS AI STUDIO',
        }),
      ).not.toBeNull()

      expect(
        findForbiddenAtlasBrandingInValue({
          credits: [{ role: 'Produção', name: 'Atlas IA' }],
        }),
      ).not.toBeNull()

      expect(
        findForbiddenAtlasBrandingInValue({
          headline: 'FEAR IS A HORSE',
          subtitle: 'YRSA HALD',
          atlas: { media: { a: 'atlas-assets/a.mp4' }, meta: { compositionId: 'intro' } },
        }),
      ).toBeNull()
    })
  })

  describe('guardrails integrados nos módulos de edição', () => {
    it('timeline_apply_patch bloqueia add_text_overlay e update_text_clip com marca Atlas', () => {
      const tl = createEmptyTimeline('16:9')
      expect(() =>
        applyTimelinePatchOperations({
          timeline: tl,
          assetsById: new Map(),
          authority: 'full',
          operations: [
            {
              op: 'add_text_overlay',
              start: 0,
              durationSec: 4,
              title: 'FEAR IS A HORSE',
              subtitle: 'YRSA HALD · ATLAS AI STUDIO',
              templateId: 'classic-minimal',
            },
          ],
        }),
      ).toThrow(ATLAS_BRANDING_FORBIDDEN_CODE)

      const withCleanText = insertTextClip(tl, 'classic-minimal', {
        start: 0,
        duration: 4,
        title: 'FEAR IS A HORSE',
        subtitle: 'YRSA HALD',
      })
      expect(() =>
        applyTimelinePatchOperations({
          timeline: withCleanText.timeline,
          assetsById: new Map(),
          authority: 'full',
          operations: [
            {
              op: 'update_text_clip',
              clipId: withCleanText.clipId!,
              subtitle: 'YRSA HALD · Atlas IA',
            },
          ],
        }),
      ).toThrow(ATLAS_BRANDING_FORBIDDEN_CODE)
    })

    it('validateTimelineAgainstMaster aponta erro quando um clipe de texto existente contém marca Atlas', () => {
      const base = createEmptyTimeline('16:9')
      const withBadText = insertTextClip(base, 'classic-minimal', {
        start: 0,
        duration: 4,
        title: 'FEAR IS A HORSE',
        subtitle: 'YRSA HALD · ATLAS AI STUDIO',
      })
      const report = validateTimelineAgainstMaster({
        timeline: withBadText.timeline,
        assetsById: new Map(),
      })
      expect(report.issues.some((i) => i.code === 'TIMELINE_FORBIDDEN_ATLAS_BRANDING' && i.severity === 'error')).toBe(true)
    })

    it('auditRemotionTsxSafety bloqueia composição Remotion com marca Atlas', () => {
      const res = auditRemotionTsxSafety(`
        import React from 'react'
        import { AbsoluteFill } from 'remotion'
        export default function Main() {
          return <AbsoluteFill><h1>FEAR IS A HORSE</h1><p>YRSA HALD · ATLAS AI STUDIO</p></AbsoluteFill>
        }
      `)
      expect(res.safe).toBe(false)
      expect(res.violations.join(' ')).toContain(ATLAS_BRANDING_FORBIDDEN_CODE)
    })

    it('applyEditorAiDirectorPlan ignora operações de texto que tentam inserir marca Atlas', () => {
      const track = makeTrack('video', 'Vídeo')
      const tl = {
        ...createEmptyTimeline('16:9'),
        tracks: [track],
      }
      const res = applyEditorAiDirectorPlan(tl, [], {
        summary: 'Teste',
        editorialNotes: [],
        operations: [
          {
            type: 'add_text_overlay',
            templateId: 'title-cinematic',
            title: 'FEAR IS A HORSE',
            subtitle: 'YRSA HALD · ATLAS AI STUDIO',
            start: 0,
            duration: 4,
            reason: 'Abertura',
          },
          {
            type: 'add_motion_title',
            templateId: '001',
            title: 'ATLAS IA',
            subtitle: 'YRSA HALD',
            start: 0,
            duration: 4,
            reason: 'Abertura',
          },
        ],
      })
      expect(res.appliedOperationsCount).toBe(0)
      expect(res.ignoredOperationsCount).toBe(2)
      expect(res.timeline.clips).toHaveLength(0)
    })

    it('catálogos e defaults não contêm marca Atlas nos textos prontos do vídeo', () => {
      for (const tpl of EDITOR_TEXT_TEMPLATES) {
        expect(findForbiddenAtlasVideoBranding(tpl.defaultTitle), `template ${tpl.id} defaultTitle="${tpl.defaultTitle}"`).toBeNull()
        expect(findForbiddenAtlasVideoBranding(tpl.defaultSubtitle), `template ${tpl.id} defaultSubtitle="${tpl.defaultSubtitle}"`).toBeNull()
        expect(tpl.defaultTitle).not.toMatch(/atlas/i)
        expect(tpl.defaultSubtitle).not.toMatch(/atlas/i)
      }
      expect(findForbiddenAtlasBrandingInCode(DEFAULT_REMOTION_STARTER_TSX, 'tsx')).toBeNull()
      expect(DEFAULT_REMOTION_STARTER_TSX).not.toMatch(/atlas\s+studio/i)
      expect(buildVideoWatermarkHtml({ artistName: '', songTitle: 'Fear Is a Horse', design: { layout: 'serif' } })).not.toMatch(/atlas\s+studio/i)
      expect(watermarkSongTitle('Atlas IA · Fear Is a Horse')).toBe('Fear Is a Horse')
      expect(watermarkSongTitle('Atlas AI Studio · Fear Is a Horse')).toBe('Fear Is a Horse')
    })

    it('todos os prompts do Editor IA proíbem explicitamente marca Atlas no vídeo', () => {
      const chatPrompt = buildAgenticChatPrompt({
        userText: 'Edite o clipe com uma abertura',
        mode: 'execute',
        autonomyMode: 'autonomous_direction',
        provider: 'claude',
        scopes: ['edit', 'music'],
        context: {
          editorProjectId: 'ed-1',
          mcpProjectId: 'proj-1',
          runId: null,
          projectName: 'Fear Is a Horse',
          aspect: '16:9',
          fps: 24,
          durationSec: 180,
          timelineVersion: 1,
        },
        historyMessages: [],
        mcpAttached: true,
        exposedTools: ['get_timeline', 'timeline_apply_patch', 'render_remotion_video'],
      })
      expect(chatPrompt).toContain(NO_ATLAS_VIDEO_BRANDING_RULE)
      expect(buildCreativeExcellenceLines({ writesPrompts: false }).join('\n')).toContain('Atlas')
      expect(buildStagedPlanningBriefing(180)).toContain(NO_ATLAS_VIDEO_BRANDING_RULE)

      const fakeJob: StagedEditJob = {
        schemaVersion: 1,
        jobId: 'j1',
        projectId: 'ed-1',
        status: 'running',
        request: 'Edite o clipe inteiro',
        notes: [],
        direction: 'Direção autoral',
        planSource: 'model',
        durationSec: 180,
        stages: [
          {
            index: 0,
            kind: 'segment',
            title: 'Abertura',
            startSec: 0,
            endSec: 30,
            objective: 'Criar abertura',
            status: 'running',
            passes: 1,
            fromVersion: 1,
            toVersion: null,
            toolCalls: 0,
            hitToolLimit: false,
            summary: null,
            error: null,
          },
        ],
        initialSnapshotId: null,
        lastTurnId: 't1',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }
      expect(buildStageBriefing(fakeJob, fakeJob.stages[0]!, false)).toContain(NO_ATLAS_VIDEO_BRANDING_RULE)

      const directorPrompt = buildEditorAiDirectorPrompt({
        projectName: 'Fear Is a Horse',
        assets: [],
        preset: 'auto_polish',
        instruction: 'Edite o clipe',
        autonomyMode: 'autonomous_direction',
        timeline: createEmptyTimeline('16:9'),
      })
      expect(directorPrompt).toContain(NO_ATLAS_VIDEO_BRANDING_RULE)

      const openPrompt = buildOpenCreativeDirectorPrompt({
        projectName: 'Fear Is a Horse',
        provider: 'claude',
        brief: {
          briefId: 'b1',
          musicName: 'Fear Is a Horse',
          artistName: 'Yrsa Hald',
          visualLanguage: '',
          emotionalIntent: '',
          narrativeStrategy: '',
          editingRhythm: { cadenceDescription: '', targetShotDurationSec: { min: 2, max: 5 }, restraintPreferred: false, avoidMechanicalBeatCutting: true },
          photographicTreatment: {
            lookDescription: '',
            baseColorGrade: { exposure: 0, contrast: 1, saturation: 1, temperature: 5600 },
            climaxColorGrade: { exposure: 0, contrast: 1, saturation: 1, temperature: 5600 },
            bridgeColorGrade: { exposure: 0, contrast: 1, saturation: 1, temperature: 5600 },
          },
          cutBehavior: '',
          continuityStrategy: '',
          graphicElements: { approach: '', useCustomCodeLab: false, useHyperFramesAlpha: false, typographyMood: 'editorial_minimal', avoidTemplateIds: [] },
          openingStrategy: { kind: 'atmospheric_landscape_slow_burn', description: '' },
          climaxConstruction: { kind: 'parallel_narrative_convergence', description: '' },
          endingStrategy: { kind: 'lingering_visual_silence_fade', description: '' },
          stockMediaNeeds: [],
          flowExpansionOpportunities: [],
          researchPrinciplesApplied: [],
          memoryDifferentiationNotes: [],
        },
        timeline: createEmptyTimeline('16:9'),
        musicalMap: {
          durationSec: 180,
          estimatedBpm: 92,
          overallEnergyProfile: 'dynamic',
          beatCount: 0,
          downbeatTimesSec: [],
          breathPauseTimesSec: [],
          sections: [],
          dynamicEvents: [],
          antiMechanicalBeatCutPolicy: 'ok',
        },
        mediaPackage: {
          provider: 'claude',
          aiWatchedRawVideoDirectly: false,
          deliveryMode: 'keyframes_and_metrics',
          epistemicDisclosure: 'Teste',
          structuredClipSummaries: [],
          keyframeAttachments: [],
          totalBudgetBytes: 0,
        },
        continuity: {
          analyzedClipsCount: 0,
          realMediaInspectedCount: 0,
          continuityScore: 100,
          issues: [],
          visualRepetitionRate: 0,
        },
        memoryDiagnosis: {
          artistId: 'a1',
          analyzedProductionsCount: 0,
          repetitionAlerts: [],
          identityAnchorsToPreserve: [],
          avoidRepeatingEffects: [],
          avoidRepeatingTransitions: [],
          avoidRepeatingTitleTemplates: [],
          avoidRepeatingOpeningPatterns: [],
          avoidRepeatingEndingPatterns: [],
        },
        toolkitSnapshot: {
          detectedAt: new Date().toISOString(),
          tools: [],
          renderEngines: [],
          mcps: [],
          externalServices: [],
        },
      } as unknown as Parameters<typeof buildOpenCreativeDirectorPrompt>[0])
      expect(openPrompt).toContain(NO_ATLAS_VIDEO_BRANDING_RULE)
    })
  })
})
