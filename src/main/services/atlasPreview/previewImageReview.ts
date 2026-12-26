/**
 * Conferência das imagens antes da aprovação. A comparação de parecidas é local e gratuita;
 * a revisão de rosto, pose e boca usa a IA conectada e só roda quando o usuário pede.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { runFfmpegResult } from '../audio/ffmpeg'
import type { NeuralChatRuntimeDeps } from '../neural/NeuralChatService'
import { runReleaseAi } from '../production/releaseAi'
import { FRAME_PROBLEMS, type FrameFlag, type FrameLookalikes, type FrameProblem, type PreviewImageReview } from '../../../shared/atlasPreview/imageReview'
import { displayImage, type PreviewProject } from '../../../shared/atlasPreview/contracts'

export interface ReviewFrame { sceneId: string; title: string; path: string }

/** Diferença de brilho entre pontos vizinhos (dHash) e as cores médias de 4 × 4 blocos. */
type Signature = { edges: boolean[]; colors: Buffer }
/** Até aqui, de 64 bordas e da cor média (0 a 255), duas imagens são o mesmo plano aos olhos de quem assiste. */
const MAX_EDGE_DISTANCE = 8
const MAX_COLOR_DISTANCE = 20

async function signature(file: string, dir: string): Promise<Signature | null> {
  const gray = path.join(dir, 'gray'), color = path.join(dir, 'color')
  for (const f of [gray, color]) fs.rmSync(f, { force: true })
  const out = (size: string, format: string, target: string) =>
    ['-vf', `scale=${size}:flags=area,format=${format}`, '-frames:v', '1', '-f', 'rawvideo', target]
  const run = await runFfmpegResult(['-y', '-v', 'error', '-i', file, ...out('9:8', 'gray', gray), ...out('4:4', 'rgb24', color)], { allowNonZero: true, timeoutMs: 30_000 })
  if (run.code !== 0 || !fs.existsSync(gray) || !fs.existsSync(color)) return null
  const luma = fs.readFileSync(gray), colors = fs.readFileSync(color)
  if (luma.length < 72 || colors.length < 48) return null
  const edges: boolean[] = []
  for (let y = 0; y < 8; y += 1) for (let x = 0; x < 8; x += 1) edges.push(luma[y * 9 + x]! > luma[y * 9 + x + 1]!)
  return { edges, colors }
}

function looksAlike(a: Signature, b: Signature): boolean {
  const edges = a.edges.reduce((n, edge, i) => n + Number(edge !== b.edges[i]), 0)
  if (edges > MAX_EDGE_DISTANCE) return false
  let color = 0
  for (let i = 0; i < 48; i += 1) color += Math.abs(a.colors[i]! - b.colors[i]!)
  return color / 48 <= MAX_COLOR_DISTANCE
}

export async function findLookalikeFrames(frames: readonly ReviewFrame[]): Promise<FrameLookalikes> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-frames-'))
  const read: { sceneId: string; signature: Signature }[] = []
  const unreadable: string[] = []
  try {
    for (const frame of frames) {
      const found = fs.existsSync(frame.path) ? await signature(frame.path, dir) : null
      if (found) read.push({ sceneId: frame.sceneId, signature: found })
      else unreadable.push(frame.sceneId)
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
  const pairs: FrameLookalikes['pairs'] = []
  for (let i = 0; i < read.length; i += 1) {
    for (let j = i + 1; j < read.length; j += 1) {
      if (looksAlike(read[i]!.signature, read[j]!.signature)) pairs.push({ sceneIds: [read[i]!.sceneId, read[j]!.sceneId] })
    }
  }
  return { pairs, unreadable }
}

/** Imagens por pergunta: cabe no limite de anexos e a IA ainda compara as vizinhas. */
const BATCH = 8
const text = { type: 'string' } as const
const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['flags'],
  properties: {
    flags: {
      type: 'array',
      items: { type: 'object', additionalProperties: false, required: ['n', 'problem', 'note'], properties: { n: { type: 'integer' }, problem: { type: 'string', enum: Object.keys(FRAME_PROBLEMS) }, note: text } },
    },
  },
}

export async function reviewFramesWithAi(
  frames: readonly ReviewFrame[],
  reference: string | null,
  deps: NeuralChatRuntimeDeps,
): Promise<{ provider: string; flags: FrameFlag[] }> {
  const flags: FrameFlag[] = []
  let provider = ''
  for (let at = 0; at < frames.length; at += BATCH) {
    const batch = frames.slice(at, at + BATCH)
    const offset = reference ? 1 : 0
    const { data, provider: used } = await runReleaseAi(deps, {
      name: 'preview-frame-review',
      schema: SCHEMA,
      images: [...(reference ? [reference] : []), ...batch.map((f) => f.path)],
      prompt: [
        'Você revisa frames de um videoclipe antes da aprovação. Não gere nem edite nada: apenas examine as imagens anexadas, na ordem.',
        reference ? 'A PRIMEIRA imagem é a referência oficial do cantor. Ela não é um frame do clipe e não recebe número.' : '',
        `Depois dela vêm os frames, numerados nesta ordem:\n${batch.map((f, i) => `${i + 1}. imagem ${i + 1 + offset}: cena "${f.title}"`).join('\n')}`,
        'Aponte somente defeito claro que um espectador notaria:',
        '- face: o cantor da cena tem rosto que não é o da referência (ignore músicos e plateia);',
        '- pose: corpo rígido, sorriso de propaganda ou gesto que ninguém faz;',
        '- mouth: cena de canto com a boca coberta, de costas ou longe demais para sincronizar os lábios;',
        '- anatomy: mãos, dedos, membros ou instrumento deformados;',
        '- framing: dois frames desta lista com o mesmo enquadramento e a mesma pose (aponte o segundo).',
        'Em "n" use o número do frame e em "note" diga em português, em uma frase, o que está errado. Sem defeitos, devolva a lista vazia.',
      ].filter(Boolean).join('\n\n'),
    })
    provider = used
    for (const item of Array.isArray(data.flags) ? data.flags : []) {
      const value = (item ?? {}) as Record<string, unknown>
      const frame = typeof value.n === 'number' ? batch[value.n - 1] : undefined
      const note = typeof value.note === 'string' ? value.note.trim().slice(0, 240) : ''
      if (!frame || typeof value.problem !== 'string' || !(value.problem in FRAME_PROBLEMS) || !note) continue
      flags.push({ sceneId: frame.sceneId, problem: value.problem as FrameProblem, note })
    }
  }
  return { provider, flags }
}

const reviewing = new Set<string>()

export async function reviewPreviewImages(project: PreviewProject, withAi: boolean, deps: NeuralChatRuntimeDeps): Promise<PreviewImageReview> {
  if (reviewing.has(project.id)) throw new Error('As imagens desta montagem já estão sendo conferidas.')
  reviewing.add(project.id)
  try {
    const images: Record<string, string> = {}
    const frames: ReviewFrame[] = [...project.scenes].sort((a, b) => a.start - b.start).flatMap((scene) => {
      const image = displayImage(scene)
      if (!image) return []
      images[scene.id] = image.id
      return [{ sceneId: scene.id, title: scene.title, path: image.path }]
    })
    if (!frames.length) throw new Error('Ainda não há imagens nesta montagem para conferir.')
    const local = await findLookalikeFrames(frames)
    const report: PreviewImageReview = { ...local, checked: frames.length - local.unreadable.length, images }
    if (!withAi) return report
    const lookId = project.automation?.references.find((job) => job.key === 'singer')?.referenceId
    const reference = project.references.find((r) => r.id === lookId) ?? project.references.find((r) => r.role === 'singer')
    const readable = frames.filter((f) => !local.unreadable.includes(f.sceneId))
    return { ...report, ai: await reviewFramesWithAi(readable, reference && fs.existsSync(reference.path) ? reference.path : null, deps) }
  } finally {
    reviewing.delete(project.id)
  }
}
