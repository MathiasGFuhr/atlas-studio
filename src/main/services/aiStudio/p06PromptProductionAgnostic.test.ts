import { describe, expect, it } from 'vitest'
import type { CoverageMapRecord } from '../../../shared/aiStudio/coverageMap'
import type {
  AiStudioRun,
  ArtistIdentityProfile,
  CreativeConceptProposal,
} from '../../../shared/aiStudio/types'
import { buildVisualBibleP06Prompt, type CanonicalArtistVisualBundle } from './AiStudioVisualBibleP06Engine'

/** Resíduos da produção piloto que nunca podem aparecer no prompt de outra produção. */
const PILOT_RESIDUES = [
  'Cadeira à Mesa',
  'cadeira vazia',
  'teatro',
  'ferradura',
  'balcões',
  'Daniel',
  'Caio Moreira',
  'PERF-04',
  '15 first-frames',
  '5 músicos',
  '27 imagens',
]

function buildSoloArenaPrompt(): string {
  const run = {
    requestedFormat: 'cinematic',
    aspectRatio: '16:9',
    sunoStyle: 'synth-pop, female vocals, 118 bpm',
    imageModel: 'Nano Banana Pro',
  } as unknown as AiStudioRun

  const approvedConcept = {
    title: 'Neon Sobre o Asfalto',
    format: 'cinematic',
    artisticConcept: 'Cantora solo atravessando uma arena esportiva vazia à noite, iluminada só por letreiros de neon.',
    summaryScript: 'A cantora canta sozinha no centro da quadra; a câmera orbita ao redor dela.',
    locations: ['Arena esportiva coberta vazia à noite', 'Corredor de acesso aos vestiários'],
    wardrobeLooks: ['Jaqueta metalizada prata com calça preta de vinil'],
    bandAndMicSetup: 'Microfone de pedestal cromado no centro da quadra.',
    cinematographyLanguage: 'Steadicam em órbita lenta, lentes 35mm e 85mm.',
    artistMovementDirection: 'Caminhada lenta e giros controlados ao redor do pedestal.',
    editingStrategy: 'Cortes no tempo forte, sem B-roll de público.',
  } as unknown as CreativeConceptProposal

  const artistProfile = {
    stageName: 'Lia Navarro',
    formationType: 'solo',
    distinctiveMarks: 'Pinta pequena acima do lábio, lado anatômico direito.',
    immutablePhysicalTraits: 'Cabelo preto curto, olhos castanhos.',
    facialIdentityNotes: '',
    bandMembers: [],
    referenceMicrophones: [],
  } as unknown as ArtistIdentityProfile

  const visualBundle: CanonicalArtistVisualBundle = {
    inspectedImages: [],
    imagePaths: [],
    allowedImageRoots: [],
    permanentRefIdsByRole: { singerPermId: 'perm-cantor-lia_navarro', bandSheetPermId: null, musicianPermIds: [] },
    permanentExistingAssetsCount: 3,
  }

  const coverageMap = {
    version: 1,
    masterDurationSec: 180,
    timelineSlots: [{}, {}, {}],
    performanceUnits: [
      {
        perfId: 'PERF-01',
        category: 'vocal_required',
        deliveryMode: 'singing',
        editStartSec: 0,
        editEndSec: 12,
        label: 'Abertura no centro da quadra',
        participants: ['Lia Navarro'],
        instruments: [],
        cameraDirection: 'órbita lenta',
      },
      {
        perfId: 'PERF-02',
        category: 'vocal_required',
        deliveryMode: 'singing',
        editStartSec: 40,
        editEndSec: 55,
        label: 'Refrão sob o placar apagado',
        participants: ['Lia Navarro'],
        instruments: [],
        cameraDirection: 'close-up frontal',
      },
    ],
    editorialReservations: [
      {
        resId: 'RES-01',
        category: 'editorial_deferred',
        visualSubType: 'atmospheric_broll',
        startSec: 90,
        endSec: 96,
        label: 'Corredor dos vestiários',
        desiredVisualContent: 'Lia caminhando pelo corredor com luz de neon piscando.',
      },
    ],
  } as unknown as CoverageMapRecord

  return buildVisualBibleP06Prompt({
    projectName: 'Projeto de teste',
    run,
    approvedConcept,
    artistProfile,
    visualBundle,
    coverageMap,
    musicalInterpretation: null,
    durationSec: 180,
    antiRepetitionBlock: '(nenhuma produção anterior)',
  })
}

describe('P06 — prompt da Bíblia Visual sem conteúdo de produção específica', () => {
  it('artista solo em arena: o prompt usa só os dados da produção atual', () => {
    const prompt = buildSoloArenaPrompt()
    const lower = prompt.toLowerCase()

    for (const residue of PILOT_RESIDUES) {
      expect(lower, `resíduo da produção piloto no prompt: "${residue}"`).not.toContain(residue.toLowerCase())
    }

    expect(prompt).toContain('"Neon Sobre o Asfalto"')
    expect(prompt).toContain('Lia Navarro (artista solo, sem banda cadastrada)')
    expect(prompt).toContain('"Arena esportiva coberta vazia à noite"')
    expect(prompt).toContain('os 2 first-frames iniciais de performance')
    expect(prompt).toContain('RES-01 — Corredor dos vestiários')
    expect(prompt).toContain('proporção 16:9')
    expect(prompt).toContain('Microfone de pedestal cromado no centro da quadra.')
    expect(prompt).toContain('8. PÚBLICO SÓ SE O CONCEITO PREVIR')
    expect(prompt).not.toContain('complementares da banda')
  })
})
