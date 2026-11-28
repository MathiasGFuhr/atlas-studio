import { describe, expect, it } from 'vitest'
import { alignLyricsToAudioCues, parseSunoLyrics } from './lyricAlignment'
import { planNaturalMusicCuts } from './cutPlanner'
import {
  auditLtx25CinematicPrompt,
  auditLtx25InstrumentalPrompt,
  validateScenePromptsBatch,
} from './promptValidators'
import {
  applyTimelinePatchOperations,
  validateTimelineAgainstMaster,
} from './timelinePatchOps'
import { createEmptyTimeline, insertAssetClip, normalizeTimeline } from '../editor/timelineOps'
import type { EditorAsset } from '../editor/types'
import type { MusicAnalysis, MusicCaption } from '../musicAnalysis'

describe('AI Studio — Lyric Alignment, Cut Planner, Prompt Validators & Timeline Sync (Gate G2 & G7)', () => {
  it('alinha letra oficial do Suno preservando grafia, unindo cues quebrados e sinalizando versos omitidos sem inventar timestamps', () => {
    const officialLyrics = [
      '[Intro - Instrumental]',
      '[Verse 1]',
      'Quando a noite escura chegar',
      'Eu sei que a Tua luz vai brilhar',
      'Mesmo se o vento soprar forte demais',
      '[Chorus]',
      'Tu és a rocha que não vai abalar',
    ].join('\n')

    const parsed = parseSunoLyrics(officialLyrics)
    expect(parsed.some((l) => l.isInstrumentalMarker)).toBe(true)

    // Whisper cues: verso 2 quebrado em 2 cues; verso 3 omitido/inaudível na gravação; refrão levemente imperfeito no STT
    const recognizedCues: MusicCaption[] = [
      { start: 4.1, end: 8.2, text: 'quando a noite escura chegar' },
      { start: 8.6, end: 10.4, text: 'eu sei que a tua luz' },
      { start: 10.7, end: 12.9, text: 'vai brilhar' },
      { start: 18.0, end: 23.4, text: 'tu es a rocha que nao vai abalar' },
    ]

    const report = alignLyricsToAudioCues({
      officialLyrics,
      recognizedCues,
    })

    expect(report.lines).toHaveLength(4)
    // Verso 1 cravado
    expect(report.lines[0]?.start).toBe(4.1)
    expect(report.lines[0]?.end).toBe(8.2)
    expect(report.lines[0]?.officialText).toBe('Quando a noite escura chegar')
    // Verso 2 uniu os 2 cues consecutivos [8.6..12.9]
    expect(report.lines[1]?.start).toBe(8.6)
    expect(report.lines[1]?.end).toBe(12.9)
    // Verso 3 não tinha áudio correspondente: NUNCA inventa timestamp!
    expect(report.lines[2]?.start).toBeNull()
    expect(report.lines[2]?.end).toBeNull()
    expect(report.lines[2]?.needsHumanReview).toBe(true)
    // Refrão alinhado com grafia oficial preservada na legenda final
    expect(report.lines[3]?.start).toBe(18.0)
    expect(report.lines[3]?.end).toBe(23.4)
    expect(report.captions.map((c) => c.text)).toContain('Tu és a rocha que não vai abalar')
  })

  it('planeja cortes naturais cobrindo 100% de 36s sem lacunas e separa janela de edição vs janela de geração com syncOffsetSec', () => {
    const duration = 36
    const frameDuration = 0.05
    const frameCount = Math.round(duration / frameDuration)
    const energy = new Array<number>(frameCount).fill(0.22)
    // Intro instrumental suave (0..4s) + pausa em 12s + pausa em 24s
    for (let i = 0; i < 80; i += 1) energy[i] = 0.08
    for (let i = 236; i < 246; i += 1) energy[i] = 0.005
    for (let i = 476; i < 486; i += 1) energy[i] = 0.005

    const analysis: MusicAnalysis = {
      duration,
      sampleRate: 22050,
      energy,
      frameDuration,
      silence: [
        { start: 11.8, end: 12.3 },
        { start: 23.8, end: 24.3 },
      ],
      onsets: [0, 4.0, 12.3, 18.2, 24.3, 30.1],
    }

    const captions: MusicCaption[] = [
      { start: 4.0, end: 11.7, text: 'Primeira estrofe cantada com emoção' },
      { start: 12.4, end: 23.7, text: 'Segunda estrofe crescendo para o refrão' },
      { start: 24.4, end: 32.5, text: 'Refrão principal com força total' },
    ]

    const plan = planNaturalMusicCuts({
      analysis,
      captions,
      minCutSec: 5,
      maxCutSec: 12,
      generationMarginSec: 1.0,
    })

    expect(plan.totalDuration).toBe(36)
    expect(plan.coverageGapSec).toBe(0)
    expect(plan.cuts.length).toBeGreaterThanOrEqual(4)
    expect(plan.cuts[0]?.editStart).toBe(0)
    expect(plan.cuts[plan.cuts.length - 1]?.editEnd).toBe(36)

    for (let i = 1; i < plan.cuts.length; i += 1) {
      expect(plan.cuts[i]?.editStart).toBe(plan.cuts[i - 1]?.editEnd)
    }

    const vocalMid = plan.cuts.find((c) => c.requiresLipSync && c.editStart >= 4)
    expect(vocalMid).toBeDefined()
    expect(vocalMid!.genStart).toBeCloseTo(vocalMid!.editStart - 1.0, 2)
    expect(vocalMid!.syncOffsetSec).toBeCloseTo(1.0, 2)
    expect(vocalMid!.genDuration).toBeGreaterThan(vocalMid!.editDuration)
  })

  it('valida regras duras de prompts para Flow, ComfyUI LTX-2.3, Veo3 e diversidade consecutiva', () => {
    const badBatch = validateScenePromptsBatch({
      format: 'live_show',
      linkedTagNames: ['cantor', 'cenario', 'microfone'],
      scenes: [
        {
          sceneNumber: 1,
          sceneKind: 'vocal_lipsync',
          requiresLipSync: true,
          observableAction: 'Singer standing still holding mic',
          framing: 'medium close-up',
          cameraMotion: 'slow push-in',
          lyricExcerpt: 'Quando a noite escura chegar na estrada',
          flowPrompt: 'Cinematic shot of [cantor] and [drone_nao_vinculado] at [cenario]. Negative prompt: blur',
          ltxPrompt: '[cantor] sings "Quando a noite escura chegar" in extreme profile with 360 orbit camera',
        },
        {
          sceneNumber: 2,
          sceneKind: 'vocal_lipsync',
          requiresLipSync: true,
          observableAction: 'Singer standing still holding mic',
          framing: 'medium close-up',
          cameraMotion: 'slow push-in',
          flowPrompt: 'Cinematic shot of [cantor] at [cenario]',
          ltxPrompt: 'Continuous medium close-up of the singer performing naturally.',
        },
        {
          sceneNumber: 3,
          sceneKind: 'broll',
          requiresLipSync: false,
          observableAction: 'Audience watching stage',
          framing: 'wide shot',
          cameraMotion: 'pan right',
          veoPrompt: 'The lead singer singing into the microphone with lip-sync',
        },
      ],
    })

    expect(badBatch.passed).toBe(false)
    const codes = badBatch.issues.map((i) => i.code)
    expect(codes).toContain('FLOW_NEGATIVE_PROMPT_FORBIDDEN')
    expect(codes).toContain('FLOW_UNLINKED_REFERENCE_TAG')
    expect(codes).toContain('LTX_BRACKETS_FORBIDDEN')
    expect(codes).toContain('LTX_LYRIC_TRANSCRIPTION_FORBIDDEN')
    expect(codes).toContain('LTX_MOUTH_NOT_READABLE')
    expect(codes).toContain('LTX_IMPOSSIBLE_CAMERA')
    expect(codes).toContain('VEO_BROLL_SINGING_FORBIDDEN')
    expect(codes).toContain('CONSECUTIVE_VOCAL_REPETITION')

    const cleanBatch = validateScenePromptsBatch({
      format: 'cinematic',
      linkedTagNames: ['cantor', 'estrada'],
      scenes: [
        {
          sceneNumber: 1,
          sceneKind: 'vocal_lipsync',
          requiresLipSync: true,
          observableAction: 'Walking forward along the wet road at dawn',
          framing: 'medium close-up',
          cameraMotion: 'backward tracking',
          lyricExcerpt: 'Quando a noite escura chegar na estrada',
          flowPrompt:
            'Photorealistic cinematic music video featuring [cantor] walking along [estrada], natural morning light, 50mm.',
          ltxPrompt:
            'A continuous tracking shot following the singer walking forward while singing. Natural alternating steps, mouth clearly visible, preserving facial identity. Audio-driven lip synchronization.',
        },
        {
          sceneNumber: 2,
          sceneKind: 'broll',
          requiresLipSync: false,
          observableAction: 'Raindrops hitting vintage guitar case on wooden porch',
          framing: 'macro detail',
          cameraMotion: 'subtle lateral slider',
          veoPrompt:
            'Macro cinematic shot of morning raindrops falling onto a worn leather guitar case on a porch, shallow depth of field.',
        },
      ],
    })
    expect(cleanBatch.passed).toBe(true)
    expect(cleanBatch.issues.filter((i) => i.severity === 'error')).toHaveLength(0)

    // Validação específica LTX-2.5: bloqueia movimentos agressivos de zoom/push-in que distorcem identidade/tatuagens
    const driftBatch = validateScenePromptsBatch({
      format: 'hybrid',
      linkedTagNames: ['cantor', 'cenario_alpendre_a'],
      scenes: [
        {
          sceneNumber: 3,
          sceneKind: 'vocal_lipsync',
          requiresLipSync: true,
          observableAction: 'Walking calmly on covered porch',
          framing: 'medium shot',
          cameraMotion: 'rapid push-in',
          ltxPrompt:
            'Rapid push-in from medium shot into an extreme close-up with crash zoom on the singer walking on the porch.',
        },
      ],
    })
    expect(driftBatch.passed).toBe(false)
    expect(driftBatch.issues.map((i) => i.code)).toContain('LTX25_IDENTITY_DRIFT_CAMERA_RISK')

    // Prompt cinematográfico completo LTX-2.5 (7/7 eixos + enquadramento LipSync Medium Shot cintura para cima)
    const richLtx25Prompt =
      'Cinematic 16:9 medium shot from the waist up on a fixed 50mm prime lens at f/2.2, smooth backward dolly tracking strictly matched to the singer’s unhurried walking speed at a constant camera-to-subject distance without zoom, pull-back, or aggressive push-in. On the covered rural porch with exposed rustic timber roof rafters, smooth warm-gray concrete floor, weathered ochre pillars on the left opening to an overcast green street, and three tall wooden French doors lit by warm 2700K wall sconces on the right, the Brazilian male singer preserves his exact facial identity, dark brown shoulder-length wavy hair, neat short full beard with natural subtle gray threads, and small simple fine-line black cross tattoo on the anatomical left side of his neck unmirrored and sharp. He wears an unbuttoned matte rust-burgundy twill overshirt over a matte ice-gray open-crewneck cotton t-shirt, dark charcoal jeans, and worn brown leather boots, fabric moving with natural gravity. Soft diffused cool overcast daylight balances the warm interior practicals with authentic skin texture. He walks forward with relaxed shoulders and arms at his sides, performing with natural audio-driven lip synchronization, organic jaw articulation, steady breath, and sincere understated eye emotion.'
    const audit = auditLtx25CinematicPrompt(richLtx25Prompt, {
      distinctiveMarks: ['Pequena tatuagem discreta de cruz preta no lado esquerdo do pescoço'],
    })
    expect(audit.passed).toBe(true)
    expect(audit.score).toBe(7)
    expect(audit.hasIdentityDriftCameraRisk).toBe(false)
    expect(audit.hasDistantLipSyncFramingRisk).toBe(false)
  })

  it('impõe Regra Permanente de Enquadramento LipSync (MCU/MS/CU; bloqueia planos distantes/corpo inteiro/costas; permite planos gerais só como complementares) e valida performance instrumental LTX-2.5', () => {
    const distantLipSync = validateScenePromptsBatch({
      format: 'hybrid',
      linkedTagNames: ['cantor', 'cenario_alpendre_a'],
      scenes: [
        {
          sceneNumber: 1,
          sceneKind: 'vocal_lipsync',
          requiresLipSync: true,
          observableAction: 'Singer walking on porch',
          framing: 'wide shot full body',
          cameraMotion: 'static wide',
          flowPrompt:
            'Wide shot full-body frame of [cantor] walking on [cenario_alpendre_a] from behind.',
          ltxPrompt:
            'Wide shot capturing the singer full body walking down the porch with distant framing and natural lip synchronization.',
        },
        {
          sceneNumber: 2,
          sceneKind: 'broll',
          requiresLipSync: false,
          observableAction: 'Establishing view of community house and street',
          framing: 'wide shot',
          cameraMotion: 'slow static wide',
          flowPrompt: 'Wide establishing shot of [cenario_alpendre_a] in soft morning overcast light.',
          veoPrompt: 'Wide establishing shot of the quiet rural porch and street with gentle breeze in the trees.',
        },
      ],
    })
    expect(distantLipSync.passed).toBe(false)
    const distantCodes = distantLipSync.issues.map((i) => i.code)
    expect(distantCodes).toContain('LIPSYNC_FRAMING_TOO_DISTANT')
    expect(distantCodes).toContain('FLOW_INITIAL_FRAME_TOO_DISTANT_FOR_LIPSYNC')
    expect(distantCodes).toContain('LTX_LIPSYNC_FRAMING_TOO_DISTANT')
    // Cena 2 (plano geral complementar sem lipsync) não recebe nenhum erro de enquadramento!
    expect(distantLipSync.issues.filter((i) => i.sceneNumber === 2 && i.severity === 'error')).toHaveLength(0)

    // Performance instrumental (baterista) em LTX-2.5: proíbe Veo 3 e exige 7/7 eixos de biomecânica
    const badInstrumental = validateScenePromptsBatch({
      format: 'hybrid',
      linkedTagNames: ['baterista', 'cenario_salao_b'],
      scenes: [
        {
          sceneNumber: 17,
          sceneKind: 'vocal_lipsync',
          requiresLipSync: false,
          performanceMode: 'instrumental_performance',
          observableAction: 'Drummer playing chorus groove on acoustic kit',
          framing: 'medium three-quarter shot',
          cameraMotion: 'steady locked 50mm',
          veoPrompt: 'Drummer playing drums in community hall.',
          ltxPrompt: 'Drummer singing into mic while hitting drums.',
        },
      ],
    })
    expect(badInstrumental.passed).toBe(false)
    expect(badInstrumental.issues.map((i) => i.code)).toContain('VEO_INSTRUMENTAL_PERFORMANCE_FORBIDDEN')
    expect(badInstrumental.issues.map((i) => i.code)).toContain('LTX25_INSTRUMENTAL_SINGING_FORBIDDEN')

    const richDrummerPrompt =
      'Cinematic 16:9 medium three-quarter shot on a fixed 50mm prime lens at f/2.2, locked camera at a constant camera-to-subject distance without zoom or rapid push-in. Inside the matte cream mineral-plaster community hall with warm 2700K wall sconces, pale timber ceiling, and cool 5600K overcast daylight streaming from the front wooden French doors onto the burnished concrete floor, the 47-year-old Brazilian male drummer preserves his exact facial identity, short salt-and-pepper hair, sculpted gray goatee, and black-and-gray upper-arm tattoos visible below the rolled sleeves of his open dark pine-green matte twill shirt worn over a heather-gray cotton t-shirt and charcoal twill trousers. Seated behind his dark brown wood-finish acoustic drum kit with cream resonant bass drum head, snare drum, rack tom, floor tom, chrome stands, hi-hat, and bronze crash and ride cymbals, he plays organically in rhythm with the instrumental audio track, showing realistic alternating motion of arms, forearms, wrists, hands, and wooden drumsticks rebounding crisply off the snare and hi-hat, natural bronze cymbal sway and specular shimmer on strikes, and coordinated right-foot kick pedal and left-foot hi-hat pedal ankle motion, with natural shoulder groove and focused musical expression, mouth naturally closed.'
    const instAudit = auditLtx25InstrumentalPrompt(richDrummerPrompt, {
      instrumentKeywords: ['drum', 'cymbal', 'pedal'],
    })
    expect(instAudit.passed).toBe(true)
    expect(instAudit.score).toBe(7)
    expect(instAudit.hasIdentityDriftCameraRisk).toBe(false)
    expect(instAudit.hasUnwantedSingingCue).toBe(false)

    // Lista negada com múltiplos itens separados por vírgula ("without zoom, pull-back, or rapid push-in") não gera falso positivo
    const negatedListAudit = auditLtx25InstrumentalPrompt(
      richDrummerPrompt.replace('without zoom or rapid push-in', 'without zoom, pull-back, or rapid push-in'),
    )
    expect(negatedListAudit.passed).toBe(true)
    expect(negatedListAudit.hasIdentityDriftCameraRisk).toBe(false)

    // Oração positiva de risco após negação distinta ("no blur, rapid push-in") continua bloqueada
    const realDriftAfterNegation = auditLtx25CinematicPrompt(
      'Medium close-up on 50mm lens, no blur, rapid push-in into an extreme close-up on the singer.',
    )
    expect(realDriftAfterNegation.hasIdentityDriftCameraRisk).toBe(true)
    expect(realDriftAfterNegation.passed).toBe(false)
  })

  it('monta piloto de 36s (4 vocais com syncOffsetSec + 4 B-rolls) sem lacunas, protege clipe bloqueado e preserva compatibilidade com Editor manual (G5 & G7)', () => {
    const makeAsset = (id: string, kind: 'audio' | 'video', duration: number, name: string): EditorAsset => ({
      id,
      projectId: 'ed-1',
      kind,
      origin: kind === 'video' ? 'lipsync' : 'file',
      name,
      sourcePath: `D:/fake/${name}`,
      duration,
      width: 1920,
      height: 1080,
      fps: 30,
      hasAudio: true,
      proxyStatus: 'none',
      proxyPath: null,
      thumbsPath: null,
      thumbsCount: 0,
      thumbsTileWidth: 0,
      waveformPath: null,
      available: true,
      createdAt: '2026-11-25T00:00:00.000Z',
    })

    const masterAudio = makeAsset('master-audio', 'audio', 36, 'master.wav')
    // 4 cenas vocais geradas com margem de 1s nos lados (ex.: corte 0..9 -> vídeo gerado 10s; corte 9..18 -> vídeo gerado 11s)
    const v1 = makeAsset('v1', 'video', 10, '1.mp4') // edit 0..9, gen 0..10 (offset 0)
    const v2 = makeAsset('v2', 'video', 11, '2.mp4') // edit 9..18, gen 8..19 (offset 1)
    const v3 = makeAsset('v3', 'video', 11, '3.mp4') // edit 18..27, gen 17..28 (offset 1)
    const v4 = makeAsset('v4', 'video', 10, '4.mp4') // edit 27..36, gen 26..36 (offset 1)
    const b1 = makeAsset('b1', 'video', 4, 'broll-1.mp4')
    const b2 = makeAsset('b2', 'video', 4, 'broll-2.mp4')
    const b3 = makeAsset('b3', 'video', 4, 'broll-3.mp4')
    const b4 = makeAsset('b4', 'video', 4, 'broll-4.mp4')

    const assetsById = new Map<string, EditorAsset>(
      [masterAudio, v1, v2, v3, v4, b1, b2, b3, b4].map((a) => [a.id, a]),
    )

    let timeline = createEmptyTimeline('16:9', 30)
    timeline = insertAssetClip(timeline, masterAudio, { start: 0, exactStart: true }).timeline

    const patched = applyTimelinePatchOperations({
      timeline,
      assetsById,
      operations: [
        { op: 'place_synced_vocal_clip', assetId: 'v1', editStart: 0, editEnd: 9, syncOffsetSec: 0, lockClip: true },
        { op: 'place_synced_vocal_clip', assetId: 'v2', editStart: 9, editEnd: 18, syncOffsetSec: 1, lockClip: false },
        { op: 'place_synced_vocal_clip', assetId: 'v3', editStart: 18, editEnd: 27, syncOffsetSec: 1, lockClip: false },
        { op: 'place_synced_vocal_clip', assetId: 'v4', editStart: 27, editEnd: 36, syncOffsetSec: 1, lockClip: false },
        { op: 'place_broll_overlay', assetId: 'b1', start: 5, duration: 3.5, inPoint: 0, fadeIn: 0.2, fadeOut: 0.2 },
        { op: 'place_broll_overlay', assetId: 'b2', start: 14, duration: 3.5, inPoint: 0, fadeIn: 0.2, fadeOut: 0.2 },
        { op: 'place_broll_overlay', assetId: 'b3', start: 22, duration: 3.5, inPoint: 0, fadeIn: 0.2, fadeOut: 0.2 },
        { op: 'place_broll_overlay', assetId: 'b4', start: 31, duration: 3.5, inPoint: 0, fadeIn: 0.2, fadeOut: 0.2 },
      ],
    })

    // Verifica inPoint/outPoint da cena 2: removeu 1s de margem inicial e 1s de margem final sem deslocar a boca!
    const clipV2 = patched.timeline.clips.find((c) => c.assetId === 'v2')!
    expect(clipV2.start).toBe(9)
    expect(clipV2.inPoint).toBe(1)
    expect(clipV2.outPoint).toBe(10)
    expect(clipV2.muted).toBe(true)

    // Valida cobertura 100% contra o master de 36s
    const validation = validateTimelineAgainstMaster({
      timeline: patched.timeline,
      assetsById,
      expectedMasterDuration: 36,
    })
    expect(validation.valid).toBe(true)
    expect(validation.uncoveredRanges).toHaveLength(0)
    expect(validation.visualCoverageSec).toBe(36)

    // Verifica que serializar e reabrir no Editor manual (normalizeTimeline) preserva tudo, inclusive clip.locked!
    const reopened = normalizeTimeline(JSON.parse(JSON.stringify(patched.timeline)))
    const clipV1Reopened = reopened.clips.find((c) => c.assetId === 'v1')!
    expect(clipV1Reopened.locked).toBe(true)

    // Tentativa da IA de sobrescrever clipe bloqueado (v1 em 0..9) falha com segurança!
    expect(() =>
      applyTimelinePatchOperations({
        timeline: reopened,
        assetsById,
        operations: [
          { op: 'replace_clip_asset', clipId: clipV1Reopened.id, newAssetId: 'b1' },
        ],
      }),
    ).toThrow(/bloqueado pelo usuário/i)
  })
})
