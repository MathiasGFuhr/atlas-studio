/**
 * Atlas Studio — Design Lab: produção completa usada na vitrine da Partitura.
 * Dados ilustrativos (letra, cenas e estados) sobre frames e áudio já existentes no disco.
 * Nenhuma geração externa foi executada para montar este material.
 */
const ROOT = 'D:\\Projetos\\AtlasStudio-Design-Data\\fixtures\\media\\partitura'
export const partituraMedia = (name: string) => `${ROOT}\\${name}`

export const PARTITURA_DURATION = 242
export const PARTITURA_AUDIO = partituraMedia('onde-a-luz-permanece-guia.mp3')

type SectionType =
  | 'intro' | 'verse' | 'chorus' | 'instrumental_break' | 'bridge' | 'solo' | 'final_chorus' | 'outro'

const SECTIONS: Array<[string, SectionType, number, number, 'baixa' | 'media' | 'alta' | 'climax', string]> = [
  ['Intro', 'intro', 0, 14, 'baixa', 'Sala vazia antes da voz'],
  ['Verso 1', 'verse', 14, 46, 'media', 'Confissão em voz baixa'],
  ['Refrão 1', 'chorus', 46, 74, 'alta', 'A luz se acende pela primeira vez'],
  ['Interlúdio', 'instrumental_break', 74, 86, 'baixa', 'Respiro'],
  ['Verso 2', 'verse', 86, 116, 'media', 'A memória ganha rosto'],
  ['Refrão 2', 'chorus', 116, 146, 'alta', 'Certeza'],
  ['Ponte', 'bridge', 146, 172, 'baixa', 'Quase silêncio'],
  ['Solo', 'solo', 172, 190, 'alta', 'O palco responde'],
  ['Refrão final', 'final_chorus', 190, 226, 'climax', 'Entrega completa'],
  ['Final', 'outro', 226, 242, 'baixa', 'A sala permanece acesa'],
]

const LYRICS: Array<[number, number, string]> = [
  [14.4, 20.2, 'Quando a noite pesa sobre o silêncio da casa'],
  [21.0, 26.8, 'Há uma luz acesa esperando o teu retorno'],
  [28.6, 34.4, 'Guardei a tua voz no fundo de um retrato'],
  [35.6, 44.2, 'E a água devagar revelou o teu rosto'],
  [46.4, 52.6, 'Onde a luz permanece, o medo não faz morada'],
  [53.4, 59.0, 'Onde a luz permanece, eu sei por onde andar'],
  [60.2, 66.0, 'Se o mundo escurecer do lado de fora'],
  [66.8, 73.0, 'Deixa a porta aberta, eu volto a cantar'],
  [86.4, 92.2, 'Atravessei desertos que cabiam no peito'],
  [93.0, 99.4, 'Contei cada passo pelo som do teu nome'],
  [101.0, 107.0, 'E quando a areia quis apagar meu caminho'],
  [107.8, 114.8, 'Uma nota caiu e acendeu o horizonte'],
  [116.4, 122.6, 'Onde a luz permanece, o medo não faz morada'],
  [123.4, 129.2, 'Onde a luz permanece, eu sei por onde andar'],
  [130.4, 136.4, 'Se o mundo escurecer do lado de fora'],
  [137.2, 144.6, 'Deixa a porta aberta, eu volto a cantar'],
  [147.2, 154.0, 'Fica mais um pouco'],
  [156.0, 163.4, 'A noite ainda não terminou'],
  [165.0, 171.2, 'Fica, que eu acendo a sala inteira'],
  [190.4, 197.0, 'Onde a luz permanece, o medo não faz morada'],
  [198.0, 204.2, 'Onde a luz permanece, aprendi a ficar'],
  [205.6, 212.4, 'O mundo pode escurecer do lado de fora'],
  [213.2, 224.6, 'Aqui dentro a canção não vai se apagar'],
]

type Estado = 'pronta' | 'frame' | 'qc' | 'reprovada' | 'gerando' | 'planejada'
type Cat = 'V' | 'I' | 'B'

/** [início, fim, categoria, imagem, estado, enquadramento, lente, câmera, luz] */
const SCENES: Array<[number, number, Cat, string, Estado, string, string, string, string]> = [
  [0, 8, 'B', 'gota-1', 'pronta', 'Detalhe', '100mm macro', 'Câmera parada', 'Um único recorte quente'],
  [8, 14, 'B', 'palco', 'pronta', 'Plano geral', '35mm', 'Aproximação lenta', 'Feixe de tungstênio em névoa'],
  [14, 27.5, 'V', 'voz-1', 'pronta', 'Plano médio', '50mm', 'Deriva lateral mínima', 'Contraluz âmbar, preenchimento verde'],
  [27.5, 35, 'B', 'retrato-1', 'pronta', 'Detalhe de cima', '85mm', 'Câmera parada', 'Luz de segurança vermelha'],
  [35, 46, 'V', 'voz-close-2', 'pronta', 'Primeiro plano', '85mm', 'Câmera parada', 'Contraluz âmbar'],
  [46, 59.5, 'V', 'voz-t13', 'pronta', 'Plano médio', '50mm', 'Aproximação no ataque da voz', 'Contraluz aberta'],
  [59.5, 66.3, 'B', 'ondas-1', 'pronta', 'Detalhe', '100mm macro', 'Órbita lenta', 'Ouro rasante sobre água'],
  [66.3, 74, 'V', 'voz-3', 'pronta', 'Plano médio', '50mm', 'Câmera na mão, contida', 'Contraluz âmbar'],
  [74, 86, 'I', 'refletor-2', 'pronta', 'Plano conjunto', '35mm', 'Travelling lateral', 'Fresnel com gelatina'],
  [86, 93, 'B', 'dunas-1', 'pronta', 'Plano geral', '24mm', 'Voo baixo', 'Horizonte verde, noite'],
  [93, 107.4, 'V', 'voz-2', 'pronta', 'Plano médio', '50mm', 'Deriva lateral mínima', 'Pontos quentes ao fundo'],
  [107.4, 116, 'B', 'ondas-2', 'frame', 'Detalhe', '100mm macro', 'Câmera parada', 'Ouro rasante sobre água'],
  [116, 129.8, 'V', 'voz-t15_5', 'gerando', 'Plano médio', '50mm', 'Aproximação no ataque da voz', 'Contraluz aberta'],
  [129.8, 137, 'B', 'sala-4', 'frame', 'Plano geral', '24mm', 'Recuo lento', 'Feixe do projetor'],
  [137, 146, 'V', 'voz-close-3', 'frame', 'Primeiro plano', '85mm', 'Câmera parada', 'Contraluz âmbar'],
  [146, 155, 'B', 'retrato-3', 'frame', 'Detalhe de cima', '85mm', 'Câmera parada', 'Âmbar lateral'],
  [155, 164.2, 'V', 'voz-4', 'reprovada', 'Primeiro plano', '85mm', 'Câmera parada', 'Queda para penumbra'],
  [164.2, 172, 'B', 'dunas-3', 'frame', 'Plano geral', '24mm', 'Voo baixo', 'Horizonte verde, noite'],
  [172, 181, 'I', 'refletor-3', 'frame', 'Plano conjunto', '35mm', 'Grua subindo', 'Fresnel em varredura'],
  [181, 190, 'I', 'refletor-1', 'qc', 'Plano conjunto', '35mm', 'Travelling lateral', 'Fresnel com gelatina'],
  [190, 204.8, 'V', 'voz-t18', 'qc', 'Plano geral', '35mm', 'Recuo revelando a sala', 'Tela como fonte de luz'],
  [204.8, 213, 'B', 'sala-2', 'frame', 'Plano geral', '24mm', 'Câmera parada', 'Feixe do projetor'],
  [213, 226, 'V', '', 'planejada', 'Primeiro plano', '85mm', 'Aproximação final', 'Contraluz âmbar'],
  [226, 242, 'B', '', 'planejada', 'Plano geral', '24mm', 'Câmera parada', 'A sala fica acesa'],
]

const CATEGORY = { V: 'VOCAL_PERFORMANCE', I: 'INSTRUMENTAL_PERFORMANCE', B: 'NARRATIVE_BROLL' } as const

const sectionAt = (t: number) => SECTIONS.find((s) => t >= s[2] && t < s[3]) ?? SECTIONS[SECTIONS.length - 1]!
const lyricsBetween = (a: number, b: number) =>
  LYRICS.filter(([s, e]) => e > a + 0.5 && s < b - 0.5).map((l) => l[2]).join('\n')

const counters: Record<Cat, number> = { V: 0, I: 0, B: 0 }
const NUMBERED = SCENES.map((row, i) => {
  counters[row[2]] += 1
  return { row, n: i + 1, id: `${row[2]}${String(counters[row[2]]).padStart(2, '0')}` }
})

export const PARTITURA_CAPTIONS = LYRICS.map(([start, end, text]) => ({ start, end, text }))

export const PARTITURA_CUTS = SECTIONS.map(([name, type, start, end], i) => ({
  id: `dl-cut-${i + 1}`,
  start,
  end,
  label: name,
  kind: type === 'verse' || type.includes('chorus') || type === 'bridge' ? 'canto' : 'banda',
  section: name.toUpperCase(),
  lipSyncEligible: type === 'verse' || type.includes('chorus') || type === 'bridge',
}))

export function buildPartituraScenes(runId: string, projectId: string) {
  return NUMBERED.map(({ row, n, id }) => {
    const [start, end, cat, , , framing, focalLength, cameraMotion, lighting] = row
    return {
      id: `dl-sc-${String(n).padStart(2, '0')}`,
      runId,
      projectId,
      sceneNumber: n,
      sceneKind: cat === 'B' ? 'broll' : 'vocal_lipsync',
      intervalClass: sectionAt(start)[1],
      requiresLipSync: cat === 'V',
      editStartSec: start,
      editEndSec: end,
      genStartSec: start,
      genEndSec: end,
      syncOffsetSec: 0,
      targetEngine: cat === 'B' ? 'flow_veo3' : 'comfy_ltx23',
      flowPrompt: `${framing}, ${focalLength}. ${lighting}.`,
      ltxPrompt: cat === 'B' ? '' : `${cameraMotion}. ${lighting}.`,
      veoPrompt: cat === 'B' ? `${cameraMotion}. ${lighting}.` : '',
      attributes: {
        sceneId: id,
        category: CATEGORY[cat],
        musicalSection: sectionAt(start)[0],
        section: sectionAt(start)[0],
        lyricExcerpt: cat === 'I' ? '' : lyricsBetween(start, end),
        framing,
        focalLength,
        cameraMotion,
        lighting,
        cameraLabel: focalLength,
        shotScale: framing,
      },
      updatedAt: '2026-12-07T09:30:00.000Z',
    }
  })
}

export function buildPartituraAssets(runId: string, projectId: string) {
  const base = {
    ownerUserId: 'design-lab',
    projectId,
    runId,
    version: 1,
    relativePath: null,
    sha256: 'design-lab',
    fileSize: 100_000,
    width: 1280,
    height: 720,
    modelUsed: null,
    externalJobId: null,
    promptUsed: '',
    creditsUsed: 0,
    usdUsed: 0,
    sourceOrigins: [{ alias: 'identidade' }, { alias: 'cenario' }],
    pilotQcAccepted: false,
    lockedByHuman: false,
    createdAt: '2026-12-07T09:20:00.000Z',
    updatedAt: '2026-12-07T09:25:00.000Z',
  }
  return NUMBERED.flatMap(({ row, n, id }) => {
    const [start, end, cat, image, state] = row
    if (!image) return []
    const localPath = partituraMedia(`${image}.jpg`)
    const approved = state !== 'qc' && state !== 'reprovada'
    const frame = {
      ...base,
      id: `dl-fr-${n}`,
      sceneNumber: n,
      sceneId: id,
      assetRole: 'frame_image',
      localPath,
      mimeType: 'image/jpeg',
      durationSec: null,
      fps: null,
      provider: 'google_flow',
      lockedByHuman: approved,
      approvalStatus: approved ? 'approved' : state === 'reprovada' ? 'rejected' : 'pending',
      qcReport: approved
        ? { decision: 'approved', score: 94, summary: 'Identidade, figurino e luz coerentes.' }
        : state === 'reprovada'
          ? { decision: 'rejected', score: 61, summary: 'O rosto se afasta da referência aprovada.' }
          : null,
    }
    if (state !== 'pronta') return [frame]
    return [
      frame,
      {
        ...base,
        id: `dl-vd-${n}`,
        sceneNumber: n,
        sceneId: id,
        assetRole: cat === 'B' ? 'broll_video' : 'lipsync_video',
        localPath,
        mimeType: 'video/mp4',
        durationSec: end - start,
        fps: 24,
        provider: cat === 'B' ? 'google_flow' : 'comfyui',
        approvalStatus: 'approved',
        qcReport: { decision: 'approved', score: 93, summary: 'Movimento e sincronia aprovados.' },
      },
    ]
  })
}

export function buildPartituraJobs(runId: string, projectId: string) {
  const running = NUMBERED.find(({ row }) => row[4] === 'gerando')
  if (!running) return []
  return [
    {
      jobId: 'dl-job-lipsync',
      requestId: 'dl-req-lipsync',
      ownerUserId: 'design-lab',
      projectId,
      runId,
      toolName: 'comfy_generate_lipsync',
      targetRefId: null,
      sceneNumber: running.n,
      providerJobId: null,
      status: 'running',
      progressPercent: 62,
      stageLabel: 'Renderizando performance',
      lastCheckpoint: null,
      errorCode: null,
      errorMessage: null,
      createdAt: '2026-12-07T09:40:00.000Z',
      updatedAt: '2026-12-07T09:46:00.000Z',
    },
  ]
}
