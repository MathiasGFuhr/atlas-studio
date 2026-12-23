import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { editorRepository } from '../../repositories/editorRepository'
import { estimateTextEm } from '../../../shared/shortCaptions'
import type { EditorAsset } from '../../../shared/editor/types'
import { runFfmpegResult } from '../audio/ffmpeg'
import { resolveDrawtextFontFiles } from '../editor/editorExport'

const WIDTH = 1200
const VERSION = 'v1'

/** PNG transparente só com o nome do cantor, ocupando toda a largura: marca central dos Shorts. */
export async function ensureShortNameWatermark(artistName: string, outputDir: string): Promise<{ filePath: string; width: number; height: number }> {
  const name = artistName.replace(/\s+/g, ' ').trim().slice(0, 60).toUpperCase()
  if (!name) throw new Error('O canal deste Short não tem nome de cantor.')
  const words = name.split(' ')
  // Nome longo em duas linhas equilibradas, para continuar legível no celular.
  let lines = [name]
  if (estimateTextEm(name) > 13 && words.length > 1) {
    const splits = words.slice(1).map((_, i) => [words.slice(0, i + 1).join(' '), words.slice(i + 1).join(' ')])
    lines = splits.sort((a, b) => Math.max(...a.map((l) => estimateTextEm(l))) - Math.max(...b.map((l) => estimateTextEm(l))))[0]!
  }
  const fontPx = Math.min(200, Math.floor((WIDTH * 0.96) / Math.max(...lines.map((line) => estimateTextEm(line)))))
  const lineHeight = Math.round(fontPx * 1.2)
  const height = lineHeight * lines.length + Math.round(fontPx * 0.3)
  const hash = crypto.createHash('sha256').update(`${VERSION}|${name}`).digest('hex').slice(0, 12)
  const filePath = path.join(outputDir, `nome-${hash}.png`)
  if (fs.existsSync(filePath) && fs.statSync(filePath).size > 256) return { filePath, width: WIDTH, height }

  fs.mkdirSync(outputDir, { recursive: true })
  const esc = (file: string) => file.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "'\\\\\\''")
  const fonts = resolveDrawtextFontFiles()
  const font = fonts['arial bold'] ?? fonts.arial
  const temp = path.join(outputDir, `.${hash}-${crypto.randomUUID().slice(0, 8)}`)
  const textFiles = lines.map((line, index) => {
    const file = `${temp}-${index}.txt`
    fs.writeFileSync(file, line, 'utf8')
    return file
  })
  try {
    const draw = textFiles.map((file, index) =>
      `drawtext=textfile='${esc(file)}'${font ? `:fontfile='${esc(font)}'` : ''}:expansion=none:fontsize=${fontPx}:fontcolor=white` +
      `:borderw=${Math.max(2, Math.round(fontPx * 0.035))}:bordercolor=black@0.75:x=(w-text_w)/2:y=${Math.round(fontPx * 0.15) + lineHeight * index}+(${lineHeight}-text_h)/2`)
    const result = await runFfmpegResult([
      '-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', `color=c=black@0.0:s=${WIDTH}x${height}:d=0.1,format=rgba`,
      '-vf', `format=rgba,${draw.join(',')}`, '-frames:v', '1', `${temp}.png`,
    ], { timeoutMs: 20_000 })
    if (result.code !== 0 || !fs.existsSync(`${temp}.png`)) throw new Error('Não foi possível criar a marca d’água com o nome do cantor.')
    fs.renameSync(`${temp}.png`, filePath)
  } finally {
    for (const file of [...textFiles, `${temp}.png`]) fs.rmSync(file, { force: true })
  }
  return { filePath, width: WIDTH, height }
}

export async function ensureShortNameWatermarkAsset(projectId: string, artistName: string, outputDir: string): Promise<EditorAsset> {
  const mark = await ensureShortNameWatermark(artistName, outputDir)
  return editorRepository.findAssetBySource(projectId, mark.filePath) ?? editorRepository.createAsset({
    projectId, kind: 'image', origin: 'file', name: `Marca do Short · ${artistName.trim()}`, sourcePath: mark.filePath,
    duration: 5, width: mark.width, height: mark.height, fps: 24, hasAudio: false,
  })
}
