import React from 'react'
import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { buildRichMusicalEditingMap } from '@shared/creativeEngine/mediaAndMusicIntelligence'
import { AiDirectorLibraryPanel, buildHumanProgressSteps } from './AiDirectorLibraryPanel'
import type { CreativeDirectorSessionSnapshot } from '@shared/creativeEngine/sessionContracts'
import type { EditorTimeline } from '@shared/editor/types'

vi.mock('../../lib/api', () => ({
  getAtlasApi: () => ({
    claude: {
      status: vi.fn(async () => null),
      onAuthStateChanged: () => () => {},
    },
    codex: {
      status: vi.fn(async () => null),
      onAuthStateChanged: () => () => {},
    },
    antigravity: {
      status: vi.fn(async () => null),
      onAuthStateChanged: () => () => {},
    },
    settings: {
      get: vi.fn(async () => null),
      update: vi.fn(async () => null),
    },
    agents: {
      getCapabilities: vi.fn(async () => null),
    },
    editor: {
      runAiDirector: vi.fn(),
    },
  }),
}))

const sampleTimeline: EditorTimeline = {
  aspect: '16:9',
  fps: 30,
  tracks: [{ id: 't1', kind: 'video', name: 'Vídeo 1', muted: false, locked: false, hidden: false }],
  clips: [],
  watermarks: [],
}

describe('AiDirectorLibraryPanel — renderização UI Editar com IA', () => {
  it('renderiza interface limpa single-prompt Atlas AI Director (4 provedores, campo único, CTA principal e drawer avançado recolhido)', () => {
    const html = renderToStaticMarkup(
      React.createElement(AiDirectorLibraryPanel, {
        projectId: 'ed-1',
        timeline: sampleTimeline,
        upgradeableImagesCount: 3,
        busy: false,
        canUndo: false,
        selectedProvider: 'claude',
        onProviderChange: () => {},
        onUpgradeFramesNow: () => {},
        onApplyTimeline: () => {},
        onUndo: () => {},
        onOpenSettings: () => {},
        onToast: () => {},
      }),
    )

    expect(html).toContain('ATLAS AI DIRECTOR')
    expect(html).toContain('3 cena(s) já têm vídeo pronto')
    // Consolidação 8A: seletor compacto de provedor (menu recolhido) no lugar dos 4 cartões.
    expect(html).toContain('data-testid="editor-provider-picker"')
    expect(html).not.toContain('Escolha sua IA')
    // Campo de mensagem fixo na parte inferior + botão único de envio.
    expect(html).toContain('data-testid="editor-ai-instruction-input"')
    expect(html).toContain('data-testid="editor-run-open-creative-director"')
    expect(html).toContain('Enviar')
    expect(html).toContain('data-testid="editor-flow-broll-action"')
    expect(html).toContain('Criar B-rolls')
    expect(html).toContain('Permissões e configurações avançadas')
    // Presets legados removidos da tela principal
    expect(html).not.toContain('Direção completa')
    expect(html).not.toContain('Corte seco limpo')
  })

  it('mostra modo local honesto sem aviso de offline e sem ruído de troca de imagens quando 0 pendentes', () => {
    const html = renderToStaticMarkup(
      React.createElement(AiDirectorLibraryPanel, {
        projectId: 'ed-1',
        timeline: sampleTimeline,
        upgradeableImagesCount: 0,
        busy: false,
        canUndo: true,
        selectedProvider: 'manual',
        onProviderChange: () => {},
        onUpgradeFramesNow: () => {},
        onApplyTimeline: () => {},
        onUndo: () => {},
        onOpenSettings: () => {},
        onToast: () => {},
      }),
    )

    // Consolidação 8A: botão único "Enviar" (o envio é unificado; o provedor é selecionado
    // no seletor compacto do cabeçalho).
    expect(html).toContain('data-testid="editor-run-open-creative-director"')
    expect(html).toContain('Enviar')
    expect(html).not.toContain('editor-upgrade-frames-now')
    expect(html).not.toContain('editor-ai-provider-offline-warning')
  })

  it('renderiza Área do Diretor Criativo completa (Seção 21: conceito, toolkit, pesquisa, stock, expansão, Code Lab, Laboratório A/B, decisões, Self-Healing e QC 17)', () => {
    const html = renderToStaticMarkup(
      React.createElement(AiDirectorLibraryPanel, {
        projectId: 'ed-oce-1',
        timeline: sampleTimeline,
        upgradeableImagesCount: 0,
        busy: false,
        canUndo: true,
        selectedProvider: 'claude',
        initialCreativeSession: {
          sessionId: 'sess-1',
          projectId: 'ed-oce-1',
          runId: 'run-1',
          projectName: 'Cartas da Estrada',
          artistId: 'art-1',
          artistName: 'Tomás Braga',
          providerUsed: 'claude',
          modelUsed: 'claude-sonnet-4',
          autonomyMode: 'full_creative_director',
          autonomousModeCleanUi: true,
          status: 'completed',
          startedAt: '2026-12-03T10:00:00Z',
          completedAt: '2026-12-03T10:00:15Z',
          brief: {
            briefId: 'dir-1',
            musicName: 'Cartas da Estrada',
            artistName: 'Tomás Braga',
            visualLanguage: 'Curta-metragem narrativo documental',
            emotionalIntent: 'Nostalgia calorosa crescente até o reencontro',
            narrativeStrategy: 'Fio narrativo progressivo com metáforas visuais',
            editingRhythm: {
              cadenceDescription: 'Cortes respirados acompanhando a narrativa',
              targetShotDurationSec: { min: 3.5, max: 7.5 },
              restraintPreferred: false,
              avoidMechanicalBeatCutting: true,
            },
            photographicTreatment: {
              lookDescription: 'Âmbar terroso e sombras azul-ardósia',
              baseColorGrade: {
                lookName: 'Documentary Warm Film',
                exposure: 0.04,
                contrast: 1.06,
                saturation: 0.94,
                temperature: 0.12,
              },
              climaxColorGrade: {
                lookName: 'Documentary Warm Climax',
                exposure: 0.08,
                contrast: 1.1,
                saturation: 1.02,
                temperature: 0.2,
              },
              bridgeColorGrade: {
                lookName: 'Documentary Cool Bridge',
                exposure: -0.02,
                contrast: 1.02,
                saturation: 0.9,
                temperature: -0.06,
              },
            },
            cutBehavior: 'Corte seco motivado por gesto e frase vocal',
            continuityStrategy: 'Preservar tons de pele naturais e eixo espacial',
            graphicElements: {
              approach: 'Tipografia documental minimalista',
              useCustomCodeLab: true,
              useHyperFramesAlpha: true,
              typographyMood: 'documentary_clean',
              avoidTemplateIds: [],
            },
            openingStrategy: {
              kind: 'documentary_title_card_over_motion',
              description: 'Abertura documental sobre estrada em movimento',
            },
            climaxConstruction: {
              kind: 'parallel_narrative_convergence',
              description: 'Convergência narrativa no clímax',
            },
            endingStrategy: {
              kind: 'lingering_visual_silence_fade',
              description: 'Sustentação final respirada',
            },
            stockMediaNeeds: ['estrada rural amanhecer'],
            flowExpansionOpportunities: ['detalhe_emocional'],
            researchPrinciplesApplied: ['Sustentação temporal'],
            memoryDifferentiationNotes: ['Evita presets repetitivos de obras anteriores'],
          },
          toolkitSnapshot: {
            generatedAt: '2026-12-03T10:00:00Z',
            tools: [
              {
                id: 'atlas.codelab.sandbox',
                name: 'Creative Code Lab Sandbox',
                domain: 'composition',
                providerKind: 'atlas_native',
                available: true,
                capabilities: ['alpha_overlay'],
                inputSchema: {},
                outputSchema: {},
                dependencies: ['ffmpeg-static'],
                permissions: ['sandboxed_code_exec', 'write_project_assets'],
                limitations: [],
                costModel: { kind: 'free_local', note: 'Local CPU', requiresExplicitAuthorization: false },
                license: 'MIT',
              },
            ],
            mcps: [
              {
                id: 'atlas-ai-studio-mcp',
                name: 'Atlas Editor MCP',
                transport: 'stdio_jsonrpc',
                connected: true,
                toolCount: 12,
                tools: ['creative_discover_capabilities'],
                securityBoundary: 'local_only',
              },
            ],
            libraries: [],
            renderEngines: [],
            externalServices: [],
            supportedFormats: {
              videoIn: ['.mp4'],
              videoOut: ['.mp4'],
              alphaOverlay: ['.webm'],
              audioIn: ['.wav'],
              imageIn: ['.jpg'],
              timelineInterchange: ['.otio'],
            },
            visualAnalysis: [],
            musicAnalysis: [],
            composition: [],
            mediaGeneration: [],
            customAdaptersCount: 0,
          },
          musicalMap: buildRichMusicalEditingMap({
            durationSec: 180,
            estimatedBpm: 94,
            genreHint: 'folk narrativo',
          }),
          mediaPackage: {
            provider: 'claude',
            supportsDirectVideoInput: false,
            supportsImageFramesInput: true,
            aiWatchedRawVideoDirectly: false,
            deliveryMode: 'frames_contact_sheet_and_metrics',
            epistemicDisclosure: 'Claude recebeu frames e métricas reais.',
            attachedImagePaths: ['contact_sheet_1.jpg'],
            structuredClipSummaries: [],
          },
          continuity: {
            analyzedClipsCount: 2,
            realMediaInspectedCount: 2,
            issues: [],
            continuityScore: 95,
            visualRepetitionRate: 0,
          },
          memoryDiagnosis: {
            artistId: 'art-1',
            analyzedProductionsCount: 2,
            repetitionAlerts: [],
            avoidRepeatingEffects: [],
            avoidRepeatingTransitions: [],
            avoidRepeatingTitleTemplates: [],
            avoidRepeatingOpeningPatterns: [],
            avoidRepeatingEndingPatterns: [],
            identityAnchorsToPreserve: [],
            simplicityPermitted: true,
            summary: 'Sem repetição excessiva.',
          },
          researchReferences: [
            {
              id: 'ref-1',
              domain: 'en.wikipedia.org',
              url: 'https://en.wikipedia.org/wiki/Music_video',
              title: 'Narrative Road Cinema Principles',
              accessedAt: '2026-12-03T10:00:00Z',
              sanitizedExcerpt: 'Long establishing shots build emotional distance.',
              extractedPrinciples: ['Sustentação temporal'],
              authorialAdaptation: 'Aplicar abertura documental autoral sem copiar obra externa.',
              contributionToDirection: 'Ritmo contemplativo na abertura',
              injectionAttemptDetected: false,
              untrustedData: true,
            },
          ],
          stockProvenance: [
            {
              provenanceId: 'stock-1',
              origin: 'personal_library',
              sourceAssetId: 'estrada-1',
              url: 'file:///estrada.mp4',
              author: 'Tomás Filmmaker',
              license: 'Personal Commercial Owned',
              commercialUseAllowed: true,
              attributionRequired: false,
              attributionText: '',
              usageRestrictions: [],
              obtainedAt: '2026-12-03T10:00:00Z',
              localFilePath: 'C:/tmp/estrada.mp4',
              sha256: 'abc123',
              narrativePurpose: 'Plano de estabelecimento documental da estrada',
            },
          ],
          expansionJobs: [
            {
              jobId: 'flow-exp-1',
              provider: 'google_flow',
              runId: 'run-1',
              projectId: 'ed-oce-1',
              editorProjectId: 'ed-oce-1',
              status: 'queued_async',
              nonBlocking: true,
              outputMediaPath: null,
              inspectionPassed: null,
              artisticRationale: 'detalhe_emocional: Close de mãos segurando carta antiga ao amanhecer',
              policyBlockReasons: [],
              createdAt: '2026-12-03T10:00:05Z',
              updatedAt: '2026-12-03T10:00:05Z',
            },
          ],
          customCompositions: [
            {
              recipeId: 'comp-1',
              name: 'Cartão Documental Alpha',
              kind: 'cinematic_opening',
              renderMode: 'preview_proxy',
              outputPath: 'C:/tmp/opening.webm',
              format: 'webm-vp9-alpha',
              hasAlpha: true,
              previewFramePath: 'C:/tmp/opening.jpg',
              sourceHtmlPath: 'C:/tmp/index.html',
              recipeJsonPath: 'C:/tmp/recipe.json',
              width: 1280,
              height: 720,
              fps: 24,
              durationSec: 4,
              sha256: 'sha256-abc',
              inspection: {
                inspected: true,
                nonEmpty: true,
                durationMatches: true,
                frameExtracted: true,
                meanLuma: 48,
                notes: 'Frame validado',
              },
              autoApplyToFutureProductions: false,
              renderedAt: '2026-12-03T10:00:06Z',
            },
          ],
          montageExperiment: {
            experimentSection: 'Clímax principal',
            createdAt: '2026-12-03T10:00:09Z',
            comparedVariants: [
              {
                variantId: 'variant-narrative',
                label: 'Variante Narrativa Documental',
                approachKind: 'bespoke_direction',
                rationale: 'Sustentação emocional e abertura limpa',
                timeline: sampleTimeline,
                previewSegmentRangeSec: { start: 0, end: 4 },
                renderedPreviewPath: 'C:/tmp/preview.mp4',
                previewInspected: true,
                criteria: {
                  emotionalImpact: 94,
                  continuity: 93,
                  rhythm: 90,
                  narrativeClarity: 94,
                  expressiveness: 91,
                  identity: 96,
                  visualQuality: 95,
                  originality: 92,
                  musicalFit: 93,
                },
                weightedScore: 93,
              },
            ],
            winnerVariantId: 'variant-narrative',
            selectionRationale: 'Maior coesão emocional e fotografia consistente.',
          },
          refinementCycles: [],
          qcScorecard: {
            overallScore: 94,
            approved: true,
            realInspectionPerformed: true,
            summary: 'QC aprovado em todos os 17 critérios profissionais.',
            criteria: {
              musicalFidelity: 95,
              artistIdentity: 96,
              narrativeCoherence: 94,
              editingRhythm: 92,
              spatialContinuity: 95,
              visualContinuity: 94,
              originality: 92,
              naturalness: 95,
              lipSyncIntegrity: 96,
              footageQuality: 94,
              colorGrading: 93,
              legibility: 95,
              effectsQuality: 94,
              emotionalImpact: 94,
              absenceOfExcessiveRepetition: 96,
              absenceOfArtifacts: 95,
              technicalIntegrity: 96,
            },
            defects: [],
          },
          creativeDecisions: ['Abertura documental selecionada para diferenciar das obras anteriores.'],
          improvementsApplied: ['Corrigido equilíbrio de exposição entre plano vocal e B-roll.'],
          selfHealingEvents: [
            {
              step: 'ai_provider_call',
              errorRecovered: 'Timeout transitório CLI',
              recoveryAction: 'Fallback estrutural local sem trocar de provedor.',
              recoveredAt: '2026-12-03T10:00:08Z',
            },
          ],
          openDirectorPrompt: 'Prompt aberto',
          finalTimeline: sampleTimeline,
          addedEditorAssets: [],
        },
        onProviderChange: () => {},
        onUpgradeFramesNow: () => {},
        onApplyTimeline: () => {},
        onUndo: () => {},
        onOpenSettings: () => {},
        onToast: () => {},
      }),
    )

    // Etapa 8B: o painel legado sobreposto ao chat não existe mais; o resultado é uma mensagem
    // da IA dentro do histórico rolável, com detalhes técnicos recolhidos.
    expect(html).not.toContain('editor-open-creative-director-area')
    expect(html).toContain('data-testid="editor-director-result-message"')
    expect(html).toContain('data-testid="editor-technical-details"')
    expect(html).toContain('data-testid="editor-clean-autonomous-badge"')
    expect(html).not.toContain('Edição concluída')
    // O resultado fica DENTRO do histórico (nunca entre o histórico e o compositor).
    const historyStart = html.indexOf('data-testid="editor-conversation-history"')
    const resultAt = html.indexOf('data-testid="editor-director-result-message"')
    const composerAt = html.indexOf('data-testid="editor-chat-composer"')
    expect(historyStart).toBeGreaterThan(-1)
    expect(resultAt).toBeGreaterThan(historyStart)
    expect(composerAt).toBeGreaterThan(resultAt)
    // Após a conclusão o compositor continua pronto para a próxima mensagem.
    expect(html).toContain('data-testid="editor-run-open-creative-director"')
    expect(html).not.toContain('data-testid="editor-director-stop-btn"')
    // Consolidação 8A: detalhes técnicos (QC 17, variantes, referências, toolkit) ficam
    // RECOLHIDOS por padrão — acessíveis via botão do cabeçalho (techDetailsOpen).
    expect(html).not.toContain('QC 17: 94/100')
    expect(html).toContain('Permissões e configurações avançadas')
  })

  it('não quebra ao renderizar snapshot legado/incompleto sem qcScorecard.defects, attachedImagePaths ou comparedVariants (regressão Editar com IA)', () => {
    const legacyBrokenStub = {
      sessionId: 'eddir_legacy_broken_1',
      projectId: 'ed-broken-1',
      runId: null,
      projectName: 'Projeto Piloto',
      artistId: 'default_artist',
      artistName: 'Atlas Studio',
      providerUsed: 'claude',
      modelUsed: null,
      autonomyMode: 'autonomous_direction',
      autonomousModeCleanUi: true,
      status: 'failed',
      operationalStage: 'failed',
      aiProviderError: 'Failed to authenticate: OAuth session expired and could not be refreshed',
      startedAt: '2026-12-10T12:50:22.777Z',
      completedAt: '2026-12-10T12:51:29.130Z',
      brief: {
        briefId: 'running_eddir_legacy_broken_1',
        musicName: 'Projeto Piloto',
        artistName: 'Atlas Studio',
        visualLanguage: 'Sessão de direção em andamento no processo principal.',
        emotionalIntent: '',
        narrativeStrategy: '',
        editingRhythm: {
          cadenceDescription: '',
          targetShotDurationSec: { min: 2, max: 5 },
          restraintPreferred: false,
          avoidMechanicalBeatCutting: true,
        },
        photographicTreatment: {
          lookDescription: '',
          baseColorGrade: { exposure: 0, contrast: 1, saturation: 1, temperature: 5600 },
          climaxColorGrade: { exposure: 0, contrast: 1, saturation: 1, temperature: 5600 },
          bridgeColorGrade: { exposure: 0, contrast: 1, saturation: 1, temperature: 5600 },
        },
        cutBehavior: '',
        continuityStrategy: '',
        graphicElements: {
          approach: '',
          useCustomCodeLab: false,
          useHyperFramesAlpha: false,
          typographyMood: 'editorial_minimal',
          avoidTemplateIds: [],
        },
        openingStrategy: { kind: 'atmospheric_landscape_slow_burn', description: '' },
        climaxConstruction: { kind: 'parallel_narrative_convergence', description: '' },
        endingStrategy: { kind: 'lingering_visual_silence_fade', description: '' },
        stockMediaNeeds: [],
        flowExpansionOpportunities: [],
        researchPrinciplesApplied: [],
        memoryDifferentiationNotes: [],
      },
      toolkitSnapshot: { discoveredAt: '2026-12-10T12:50:22.777Z', tools: [], mcps: [], hardwareSummary: '' },
      musicalMap: {
        durationSec: 0,
        estimatedBpm: null,
        overallEnergyProfile: 'narrative_dynamic',
        beatCount: 0,
        downbeatTimesSec: [],
        breathPauseTimesSec: [],
        sections: [],
        dynamicEvents: [],
        antiMechanicalBeatCutPolicy: '',
      },
      mediaPackage: { provider: 'claude', mode: 'hybrid_keyframe_and_metadata', clipsCount: 0, sampledKeyframesCount: 0, notes: '' },
      continuity: { analyzedClipsCount: 0, realMediaInspectedCount: 0, continuityScore: 100, issues: [], visualRepetitionRate: 0 },
      memoryDiagnosis: {
        artistId: 'default_artist',
        analyzedProductionsCount: 0,
        identityAnchorsToPreserve: [],
        repetitionAlerts: [],
        avoidRepeatingEffects: [],
        avoidRepeatingTransitions: [],
        avoidRepeatingTitleTemplates: [],
        avoidRepeatingOpeningPatterns: [],
        avoidRepeatingEndingPatterns: [],
        simplicityPermitted: true,
        summary: '',
      },
      researchReferences: [],
      stockProvenance: [],
      expansionJobs: [],
      customCompositions: [],
      montageExperiment: { experimentId: 'pending_1', executedAt: '2026-12-10T12:50:22.777Z', winnerVariantId: 'pending', winnerLabel: 'Em edição', comparisonNotes: [], variants: [] },
      refinementCycles: [],
      qcScorecard: { approved: false, overallScore: 0, criteria: {}, blockers: [], notes: [] },
      creativeDecisions: [],
      improvementsApplied: [],
      selfHealingEvents: [],
      openDirectorPrompt: '',
      finalTimeline: sampleTimeline,
      addedEditorAssets: [],
    } as unknown as CreativeDirectorSessionSnapshot

    const html = renderToStaticMarkup(
      React.createElement(AiDirectorLibraryPanel, {
        projectId: 'ed-broken-1',
        timeline: sampleTimeline,
        upgradeableImagesCount: 0,
        busy: false,
        canUndo: false,
        selectedProvider: 'claude',
        initialCreativeSession: legacyBrokenStub,
        onProviderChange: () => {},
        onUpgradeFramesNow: () => {},
        onApplyTimeline: () => {},
        onUndo: () => {},
        onOpenSettings: () => {},
        onToast: () => {},
      }),
    )

    expect(html).toContain('A edição foi interrompida por um erro')
    // Consolidação 8A: erro técnico e QC ficam recolhidos (techDetailsOpen=false por padrão);
    // o painel continua informando honestamente o estado da sessão.
    expect(html).not.toContain('QC 17: Pendente')
    expect(html).not.toContain('Edição concluída')

    const runningSteps = buildHumanProgressSteps(
      {
        ...legacyBrokenStub,
        status: 'running',
        operationalStage: 'editing_timeline',
        events: [{ seq: 2, at: '2026-12-10T12:50:30Z', kind: 'stage', message: 'Aplicando cortes na timeline', stage: 'editing_timeline' }],
      },
      null,
      true,
    )
    expect(runningSteps.find((s) => s.id === 'analyze')?.status).toBe('pending')
    expect(runningSteps.find((s) => s.id === 'edit')?.status).toBe('active')
    expect(runningSteps.find((s) => s.id === 'edit')?.detail).toBe('Aplicando cortes na timeline')
    expect(runningSteps.find((s) => s.id === 'review')?.status).toBe('pending')
  })
})
