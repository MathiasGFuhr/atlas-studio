import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import { buildEditorExportPlan } from './exportPlan'
import { createEmptyTimeline, insertTextClip } from './timelineOps'

const ffmpeg = createRequire(import.meta.url)('ffmpeg-static') as string

/** Pixels claros de um quadro preto com o texto aplicado pelo filtro real do plano. */
function litPixels(title: string): number {
  const timeline = insertTextClip(createEmptyTimeline('16:9'), 'classic-bold', { start: 0, duration: 2, exactStart: true, title }).timeline
  const graph = buildEditorExportPlan({ timeline, assets: {}, width: 640, height: 360, outputPath: 'x.mp4' }).filterGraph
  const from = graph.indexOf('drawtext='), filter = graph.slice(from, graph.indexOf('[tx', from))
  const raw = execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=black:s=640x360:d=1', '-vf', filter, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'])
  return raw.reduce((n, v) => n + (v > 100 ? 1 : 0), 0)
}

describe('texto da exportação no FFmpeg real', () => {
  // O FFmpeg terminava com sucesso e tela vazia nesses casos.
  it.each(["I can't stop", "Gota d'água", '100% love', 'Verso: um, dois; [três]'])('desenha %s', (title) => {
    expect(litPixels(title)).toBeGreaterThan(200)
  })

  it('mantém a barra invertida', () => {
    expect(litPixels('a\\b')).toBeGreaterThan(litPixels('ab'))
  })

  it('quebra manual vira uma segunda linha', () => {
    expect(litPixels('AAAA\nAAAA')).toBeGreaterThan(litPixels('AAAA') * 1.7)
  })
})
