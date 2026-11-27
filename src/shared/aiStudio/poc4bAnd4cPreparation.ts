import type { ComfyApiWorkflow } from '../comfy'
import type { ComfyWorkflowPreset } from '../comfyWorkflows'
import { comfyDurationSeconds } from '../lipSyncRefs'
import {
  POC_4C_LIPSYNC_WORKFLOW_SELECTION,
  resolveLipsyncWorkflowProfile,
  resolveWorkflowFrameMath,
  verifyWorkflowCompilationPreservesFixedParameters,
  type LipsyncWorkflowSelection,
} from './lipsyncWorkflowProfiles'
import {
  checkSceneGenerationReadiness,
  type BoundSceneReferenceToken,
  type VisualDependencyGraphState,
} from './visualDependencyEngine'

export interface Poc4bSceneV03PreparationPlan {
  stage: 'PoC-4B'
  executionAuthorized: false
  sceneId: 'V03'
  sceneNumber: 3
  conceptTitle: string
  characterSheetPertinence: {
    included: boolean
    rationale: string
  }
  excludedIrrelevantRefIds: string[]
  boundReferences: BoundSceneReferenceToken[]
  readinessStatus: {
    readyForImmediateDispatch: boolean
    blockerCode: string | null
    blockerMessage: string
  }
  wardrobeTattooCompliancePolicy: {
    selectedStrategy: 'full_length_long_sleeves_covering_forearms'
    alternativeStrategy: 'rolled_sleeves_with_faithful_forearm_tattoos'
    promptEnforcementClause: string
  }
  finalFlowPromptWithBoundTokens: string
  wardrobeRevisionPromptsIfAuthorized: {
    /** Prompt PRIORITÁRIO: edição seletiva da v1 (apenas mangas), preservando rosto, pose, cenário e demais traços. */
    ref01CantorV2SelectiveEditPrompt: string
    ref01CantorV2LongSleevesPrompt: string
    ref02CharacterSheetV2LongSleevesPrompt: string
  }
}

export interface Poc4cLipsyncV03PreparationPlan {
  stage: 'PoC-4C'
  executionAuthorized: false
  runpodStartAuthorized: false
  comfyRemoteDispatchAuthorized: false
  structuralAuditDisclaimer: string
  sceneId: 'V03'
  sceneNumber: 3
  audioSpec: {
    relativeAudioPath: string
    audioSha256: string | null
    pcmDurationSec: number
    editorialDurationSec: number
    syncOffsetSec: number
    editStartSec: number
    editEndSec: number
    genStartSec: number
    genEndSec: number
    sampleRateHz: number
    channels: number
    bitsPerSample: number
  }
  workflowCompatibility: {
    workflowPreset: ComfyWorkflowPreset
    profileId: string
    workflowName: string
    totalNodesCount: number
    templateSha256: string
    fixedParametersDigest: string
    topologyDigest: string
    selectionPolicy: {
      selectedForThisStage: LipsyncWorkflowSelection
      aiStudioLockedToSingleWorkflow: false
      selectablePresets: string[]
      manualUserConfigurationTouched: false
      note: string
    }
    /** `true` somente se a compilação de cena alterou apenas os campos dinâmicos permitidos. */
    originalParametersPreservedUnchanged: boolean
    compilationVerification: {
      changedFieldPaths: string[]
      unexpectedChangedFieldPaths: string[]
      allowedDynamicFields: string[]
    }
    immutableHyperparameters: {
      checkpoint: string
      textEncoder: string
      distilledLora: { name: string; strengthModel: number }
      gemmaLora: { name: string; strengthModel: number; strengthClip: number }
      spatialUpscaler: string
      outputResolution: string
      stage1LatentResolution: string
      fps: number
      sampler: string
      stage1Sigmas: string
      stage2Sigmas: string
      cfg: number
    }
    durationAndFrameMath: {
      inputAudioGenDurationSec: number
      durationPaddingSec: number
      injectedDurationNodeId: string
      injectedDurationSec: number
      frameExpressionNodeId: string | null
      frameExpressionFormula: string | null
      computedLatentFrames: number | null
      satisfies8nPlus1Rule: boolean | null
      eightNDecomposition: string
      vaeDecodeTemporalSizeLimit: number | null
      fitsWithinVaeTemporalLimit: boolean | null
      rawGeneratedVideoDurationSec: number | null
      postDownloadTrimToAudioSec: number
      requiredSpanWithSyncOffsetSec: number
      editorialWindowFullyCovered: boolean
      unresolvedReason: string | null
    }
    compiledWorkflowPreviewInputs: {
      imageNodeId: string
      audioNodeId: string
      promptNodeId: string
      durationNodeId: string
      enhanceNodeId: string | null
      enhanceDisabled: boolean
    }
  }
  finalLtxPrompt: string
  registeredRunpodInfrastructure: {
    primaryPodId: string
    primaryPodName: string
    primaryGpuType: string
    primaryVramGb: number
    primaryDataCenterId: string
    primaryCostUsdPerHr: number
    secondaryPodId: string
    secondaryGpuType: string
    secondaryVramGb: number
    dryRunStartsCurrentlyEnabled: boolean
    noteOnCurrentSavedPreset: string
  }
}

/**
 * Constrói o pacote determinístico de preparação da PoC-4B exclusivamente para a cena `V03`,
 * sem executar nenhuma chamada externa e vinculando apenas as referências pertinentes da cena.
 */
export function buildPoc4bSceneV03PreparationPlan(input: {
  graph: VisualDependencyGraphState
  includeCharacterSheet?: boolean
  fileExistsFn?: (localPath: string) => boolean
}): Poc4bSceneV03PreparationPlan {
  const includeSheet = input.includeCharacterSheet ?? true
  const pertinentRefIds = includeSheet
    ? ['ref-01-cantor', 'ref-02-cantor-character-sheet', 'ref-09-cenario-alpendre-a']
    : ['ref-01-cantor', 'ref-09-cenario-alpendre-a']

  const readiness = checkSceneGenerationReadiness(input.graph, {
    sceneId: 'V03',
    pertinentRefIds,
    includeCharacterSheetWhenPertinent: includeSheet,
    fileExistsFn: input.fileExistsFn,
  })

  const sheetTokenClause = includeSheet ? ' referenced with [cantor_character_sheet]' : ''

  const finalFlowPromptWithBoundTokens =
    `Photorealistic 16:9 cinematic medium shot of [cantor]${sheetTokenClause} walking calmly forward along the covered exterior walkway of [cenario_alpendre_a] in soft overcast morning light, singing naturally with empty relaxed hands and his face, lips, teeth, and jaw 100% unobstructed without any microphone. ` +
    `He wears his open heavyweight matte rust-burgundy twill overshirt with full-length unrolled long sleeves buttoned neatly at the wrist cuffs completely covering both forearms down to the wrist bones, layered over an open-crewneck matte ice-gray slub cotton t-shirt and charcoal-washed matte denim trousers, leaving only his untattooed hands visible. ` +
    `He preserves his exact permanent facial identity, weathered natural skin texture, expressive green-gray eyes, shoulder-length wavy medium-brown hair, well-groomed full brown beard, and his small black cross tattoo strictly on the anatomical left side of his neck (visible on the right side of the frame in unmirrored frontal three-quarter orientation). ` +
    `Camera C1 positioned 2.2 meters ahead along the porch corridor on a 35mm prime f/2.2 lens frames him from mid-thigh up with the matte soft-ochre limewashed masonry pillars, exposed weathered timber ceiling beams, continuous warm-gray burnished concrete floor, tall clear-glass wooden French doors, and quiet tree-lined residential street softly receding behind him. ` +
    `Even front-lateral 5800K overcast daylight illuminates his mouth and eyes clearly with gentle interior 2700K sconce warmth visible through the glass, natural skin pores, and unbranded matte fabric weave.`

  const ref01CantorV2SelectiveEditPrompt =
    `Edit the provided photograph of Daniel de Jesus with the smallest possible change and keep everything else identical: the exact same face and expression, weathered natural skin texture, green-gray eyes, shoulder-length wavy medium-brown hair, full brown beard, the small black cross tattoo on the anatomical left side of his neck (right side of the frame, not mirrored), the same standing pose and posture, the same framing and 50mm lens perspective, the same plain neutral matte plaster wall, the same soft diffused 5600K daylight, and the same garments with identical colors, fabrics and proportions (open heavyweight matte rust-burgundy twill overshirt over an open-crewneck matte ice-gray slub cotton t-shirt, matte charcoal-washed denim trousers, worn dark brown matte leather boots). ` +
    `The ONLY change: unroll both overshirt sleeves completely so they run full length down to the wrist bones with the cuffs neatly buttoned at the wrists, naturally covering both forearms entirely so that no forearm skin is visible. Both bare hands remain fully visible below the cuffs. Single undivided full-frame 16:9 photograph with no text, borders or panels.`

  const ref01CantorV2LongSleevesPrompt =
    `Single undivided full-frame 16:9 photograph of one subject in a seamless composition free of split panels, borders, or written captions: Photorealistic 16:9 medium full-body portrait of Daniel de Jesus preserving his exact facial identity, weathered natural skin texture, expressive green-gray eyes, shoulder-length wavy medium-brown hair, well-groomed full brown beard, and his small black cross tattoo strictly on the anatomical left side of his neck (visible on the right side of the frame in frontal orientation). ` +
    `He wears an open heavyweight matte rust-burgundy twill overshirt with full-length unrolled long sleeves buttoned neatly at the wrist cuffs completely covering both forearms down to the wrist bones so no forearm skin is exposed, layered over an open-crewneck matte ice-gray slub cotton t-shirt that keeps his neck and left-side cross tattoo completely visible, paired with matte charcoal-washed denim trousers and worn dark brown matte leather boots. ` +
    `Standing relaxed in soft diffused 5600K natural daylight against a plain neutral matte plaster wall, clean unbranded fabrics, natural skin pores, 50mm prime lens perspective, authentic documentary film photography.`

  const ref02CharacterSheetV2LongSleevesPrompt =
    `Clean photorealistic three-angle character turnaround reference sheet of Daniel de Jesus arranged horizontally on a seamless backdrop free of text labels or dividing lines, showing front view, left three-quarter view clearly displaying his small black cross tattoo on the anatomical left side of his neck, and right three-quarter view with a clean right neck. ` +
    `He preserves his exact permanent facial structure, green-gray eyes, shoulder-length wavy medium-brown hair, full trimmed brown beard, and wears his exact approved matte rust-burgundy twill overshirt open with full-length unrolled long sleeves buttoned at the wrist cuffs completely covering both forearms down to the wrists in all three views, over an open-crewneck matte ice-gray cotton t-shirt, charcoal-washed trousers, and dark brown matte leather boots. ` +
    `Uniform soft neutral 5600K studio daylight on a plain matte light-gray seamless backdrop, unbranded matte textiles, realistic skin texture, crisp 50mm lens optics.`

  return {
    stage: 'PoC-4B',
    executionAuthorized: false,
    sceneId: 'V03',
    sceneNumber: 3,
    conceptTitle: 'Presença Sem Alarde',
    characterSheetPertinence: {
      included: includeSheet,
      rationale: includeSheet
        ? 'Pertinente em V03: o enquadramento frontal levemente 3/4 durante a caminhada no alpendre se beneficia da consolidação tridimensional de rosto, caimento do figurino e lateralidade da cruz no pescoço esquerdo em ref-02-cantor-character-sheet.'
        : 'Opcionalmente dispensável em plano frontal puro caso apenas ref-01-cantor seja utilizada.',
    },
    excludedIrrelevantRefIds: readiness.excludedIrrelevantRefIds,
    boundReferences: readiness.boundReferences,
    readinessStatus: {
      readyForImmediateDispatch: readiness.ready,
      blockerCode: readiness.errorCode ?? null,
      blockerMessage: readiness.message,
    },
    wardrobeTattooCompliancePolicy: {
      selectedStrategy: 'full_length_long_sleeves_covering_forearms',
      alternativeStrategy: 'rolled_sleeves_with_faithful_forearm_tattoos',
      promptEnforcementClause:
        'full-length unrolled long sleeves buttoned neatly at the wrist cuffs completely covering both forearms down to the wrist bones, leaving only untattooed hands visible',
    },
    finalFlowPromptWithBoundTokens,
    wardrobeRevisionPromptsIfAuthorized: {
      ref01CantorV2SelectiveEditPrompt,
      ref01CantorV2LongSleevesPrompt,
      ref02CharacterSheetV2LongSleevesPrompt,
    },
  }
}

/**
 * Constrói e valida estruturalmente (sem executar e sem alterar hiperparâmetros do workflow selecionado)
 * a preparação da PoC-4C para o primeiro teste real de lipsync na cena `V03`.
 *
 * O workflow é um PARÂMETRO (LTX-2.3, LTX-2.5 ou personalizado) resolvido por `resolveLipsyncWorkflowProfile`;
 * a PoC-4C usa explicitamente `ltx-2.3` sem ler nem alterar a configuração manual salva do usuário.
 */
export function buildPoc4cLipsyncV03PreparationPlan(input?: {
  audioSha256?: string | null
  relativeAudioPath?: string
  durationPaddingSec?: number
  workflowSelection?: LipsyncWorkflowSelection
  /** Workflow personalizado já convertido para o formato API (usado com `preset: 'custom'`). */
  customLtxWorkflow?: ComfyApiWorkflow
}): Poc4cLipsyncV03PreparationPlan {
  const selection = input?.workflowSelection ?? POC_4C_LIPSYNC_WORKFLOW_SELECTION
  const customWorkflow = input?.customLtxWorkflow
  const profile = resolveLipsyncWorkflowProfile(
    customWorkflow && selection.preset !== 'custom'
      ? { preset: 'custom', customWorkflowId: 'custom-ltx' }
      : selection,
    { customWorkflow },
  )
  const effectiveSelection = profile.selection

  const genDurationSec = 9.96
  const editDurationSec = 7.66
  const syncOffsetSec = 1.15
  const padding = input?.durationPaddingSec ?? 1
  const injectedDurationSec = comfyDurationSeconds(genDurationSec, padding) ?? 10

  const verification = verifyWorkflowCompilationPreservesFixedParameters(profile, {
    imageName: 'atlas_poc4c_cena-03.png',
    audioName: 'atlas_poc4c_cena-03.wav',
    prompt:
      'A steady backward tracking medium shot glides along the covered ochre-pillar porch matching the unhurried stride of the singer down the concrete walkway. Performing with accurate audio-driven lip synchronization, his unobstructed mouth articulates naturally in time with the vocal track while gentle head tilts convey conversational sincerity as he passes the second soft-ochre pillar with relaxed hands at his sides and full-length wrist-buttoned overshirt sleeves swaying naturally. Consistent facial identity and the unmirrored black cross tattoo on his left neck hold steady in overcast daylight.',
    duration: injectedDurationSec,
    seed: 2026112603,
    outputPrefix: 'atlas/poc4c/cena-03',
  })
  const compiled = verification.compiledWorkflow
  const mapping = profile.mapping
  const fixed = profile.fixedParameters
  const frameMath = resolveWorkflowFrameMath(profile, injectedDurationSec)

  const requiredSpanSec = Number((syncOffsetSec + editDurationSec).toFixed(3))
  const distilledLora = fixed.loras.find((l) => l.strengthClip == null) ?? fixed.loras[0]
  const gemmaLora = fixed.loras.find((l) => l.strengthClip != null) ?? fixed.loras[1] ?? fixed.loras[0]
  const frames = frameMath.computedFrames
  const nBlocks = frames != null ? Math.floor((frames - 1) / 8) : null
  const vaeLimit = fixed.vaeTemporalSizeLimit

  return {
    stage: 'PoC-4C',
    executionAuthorized: false,
    runpodStartAuthorized: false,
    comfyRemoteDispatchAuthorized: false,
    structuralAuditDisclaimer:
      'AVISO METODOLÓGICO OBRIGATÓRIO: Esta verificação estrutural comprova exclusivamente a integridade topológica dos nós, a preservação dos parâmetros fixos do workflow selecionado e a compatibilidade matemática de duração/frames (9,960 s -> Duration=10 s -> 241 frames = 8×30+1 no LTX-2.3). Ela NÃO constitui comprovação de desempenho em GPU real nem de qualidade visual ou sincronismo labial, que dependem da execução autorizada da PoC-4C e inspeção do MP4 gerado.',
    sceneId: 'V03',
    sceneNumber: 3,
    audioSpec: {
      relativeAudioPath: input?.relativeAudioPath ?? '01_Audio/03_scene_03_gen.wav',
      audioSha256:
        input?.audioSha256 ?? 'bbe93fc9975343d27ea3cd89835ce696a9c0f22cfb057a5f326debbd93ee645e',
      pcmDurationSec: genDurationSec,
      editorialDurationSec: editDurationSec,
      syncOffsetSec,
      editStartSec: 13.96,
      editEndSec: 21.62,
      genStartSec: 12.81,
      genEndSec: 22.77,
      sampleRateHz: 48000,
      channels: 2,
      bitsPerSample: 16,
    },
    workflowCompatibility: {
      workflowPreset: effectiveSelection.preset,
      profileId: profile.profileId,
      workflowName: `${profile.label} (IA2V)`,
      totalNodesCount: profile.nodeCount,
      templateSha256: profile.templateSha256,
      fixedParametersDigest: profile.fixedParametersDigest,
      topologyDigest: profile.topologyDigest,
      selectionPolicy: {
        selectedForThisStage: effectiveSelection,
        aiStudioLockedToSingleWorkflow: false,
        selectablePresets: ['ltx-2.3', 'ltx-2.5', 'custom'],
        manualUserConfigurationTouched: false,
        note: 'O AI Studio recebe o workflow como parâmetro da produção (LTX-2.3, LTX-2.5 ou personalizado) sobre os mesmos templates e o mesmo mapeador do modo manual. A configuração manual salva (comfyConfig.workflowPreset, dryRunStarts) nunca é lida nem escrita por esta camada.',
      },
      originalParametersPreservedUnchanged: verification.fixedParametersPreserved,
      compilationVerification: {
        changedFieldPaths: verification.changedFieldPaths,
        unexpectedChangedFieldPaths: verification.unexpectedChangedFieldPaths,
        allowedDynamicFields: profile.allowedDynamicFields,
      },
      immutableHyperparameters: {
        checkpoint: fixed.checkpoints[0] ?? '',
        textEncoder: fixed.textEncoders[0] ?? '',
        distilledLora: {
          name: distilledLora?.name ?? '',
          strengthModel: distilledLora?.strengthModel ?? 0,
        },
        gemmaLora: {
          name: gemmaLora?.name ?? '',
          strengthModel: gemmaLora?.strengthModel ?? 0,
          strengthClip: gemmaLora?.strengthClip ?? 0,
        },
        spatialUpscaler: fixed.upscalers[0] ?? '',
        outputResolution: `${fixed.width ?? 0}x${fixed.height ?? 0}`,
        stage1LatentResolution: `${(fixed.width ?? 0) / 2}x${(fixed.height ?? 0) / 2}`,
        fps: fixed.fps ?? frameMath.fps ?? 0,
        sampler: fixed.samplers[0] ?? '',
        stage1Sigmas: fixed.sigmas[0] ?? '',
        stage2Sigmas: fixed.sigmas[1] ?? '',
        cfg: fixed.cfgValues[0] ?? 0,
      },
      durationAndFrameMath: {
        inputAudioGenDurationSec: genDurationSec,
        durationPaddingSec: padding,
        injectedDurationNodeId: mapping.durationNode,
        injectedDurationSec,
        frameExpressionNodeId: frameMath.frameExpressionNodeId,
        frameExpressionFormula: frameMath.expression,
        computedLatentFrames: frames,
        satisfies8nPlus1Rule: frameMath.satisfies8nPlus1Rule,
        eightNDecomposition:
          frames != null && nBlocks != null
            ? `8 × ${nBlocks} + 1 = ${frames} frames`
            : 'não resolvido estruturalmente',
        vaeDecodeTemporalSizeLimit: vaeLimit,
        fitsWithinVaeTemporalLimit: frames != null && vaeLimit != null ? frames < vaeLimit : null,
        rawGeneratedVideoDurationSec: frameMath.rawVideoDurationSec,
        postDownloadTrimToAudioSec: genDurationSec,
        requiredSpanWithSyncOffsetSec: requiredSpanSec,
        editorialWindowFullyCovered: genDurationSec >= requiredSpanSec,
        unresolvedReason: frameMath.unresolvedReason,
      },
      compiledWorkflowPreviewInputs: {
        imageNodeId: mapping.imageNode,
        audioNodeId: mapping.audioNode,
        promptNodeId: mapping.promptNode,
        durationNodeId: mapping.durationNode,
        enhanceNodeId: mapping.enhanceNode,
        enhanceDisabled: mapping.enhanceNode
          ? compiled[mapping.enhanceNode]?.inputs?.value === false
          : true,
      },
    },
    finalLtxPrompt: String(compiled[mapping.promptNode]?.inputs?.[mapping.promptField] ?? ''),
    registeredRunpodInfrastructure: {
      primaryPodId: '2inl1lviprhx28',
      primaryPodName: 'changing_yellow_rooster',
      primaryGpuType: 'NVIDIA RTX PRO 4500 Blackwell Server Edition',
      primaryVramGb: 32,
      primaryDataCenterId: 'US-KS-2',
      primaryCostUsdPerHr: 0.72,
      secondaryPodId: 'ci65nrph0i59bc',
      secondaryGpuType: 'NVIDIA L40S',
      secondaryVramGb: 48,
      dryRunStartsCurrentlyEnabled: true,
      noteOnCurrentSavedPreset:
        'Na configuração manual atual do usuário, comfyConfig.workflowPreset está em "ltx-2.5" com dryRunStarts=true. Nenhuma alteração automática foi aplicada; quando a PoC-4C for autorizada, o despacho usará explicitamente o template original "ltx-2.3" sobre o pod RTX PRO 4500 Blackwell 32 GB sem modificar seus parâmetros internos nem a configuração manual salva.',
    },
  }
}
