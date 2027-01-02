import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  attachClosingCreditsOverlayClip,
  buildClosingCreditsPlatesHtml,
  buildDefaultFinalMessage,
  buildProductionCreditsList,
  CLOSING_CREDITS_SLOT_ID,
  composePlatesToWebmAlpha,
  generateClosingCreditsWebm,
  normalizeInstrumentCreditRole,
} from './artistOutroCreditsGenerator'
import { createEmptyTimeline } from '../../../shared/editor/timelineOps'
import { runFfmpegResult } from '../audio/ffmpeg'

describe('artistOutroCreditsGenerator (encerramento cinematográfico, mensagem final e ficha técnica)', () => {
  let tempDir = ''

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-outro-credits-'))
  })

  afterEach(() => {
    if (tempDir && fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true })
    }
  })

  it('agrupa instrumentos corretamente e monta ficha técnica equilibrada com banda real', () => {
    expect(normalizeInstrumentCreditRole('Violão acústico sunburst')).toBe('Violão')
    expect(normalizeInstrumentCreditRole('Guitarra elétrica Telecaster sunburst')).toBe('Guitarra')
    expect(normalizeInstrumentCreditRole('Bateria acústica de madeira escura')).toBe('Bateria')
    expect(normalizeInstrumentCreditRole('Baixo elétrico preto')).toBe('Baixo')

    const credits = buildProductionCreditsList({
      artistName: 'Daniel de Jesus',
      bandMembers: [
        { name: 'Rodrigo Lima', instrument: 'Guitarra elétrica Telecaster sunburst' },
        { name: 'Caio Moreira', instrument: 'Violão acústico sunburst' },
        { name: 'Felipe Rocha', instrument: 'Bateria acústica de madeira escura' },
        { name: 'Lucas Ribeiro', instrument: 'Violão acústico preto' },
        { name: 'Marcelo Alves', instrument: 'Baixo elétrico preto' },
      ],
      productionCredit: 'Selo Luz',
    })

    expect(credits).toEqual([
      { role: 'Voz Principal', names: 'Daniel de Jesus' },
      { role: 'Guitarra', names: 'Rodrigo Lima' },
      { role: 'Violões', names: 'Caio Moreira · Lucas Ribeiro' },
      { role: 'Bateria', names: 'Felipe Rocha' },
      { role: 'Baixo', names: 'Marcelo Alves' },
      { role: 'Direção & Produção', names: 'Selo Luz' },
    ])

    const withoutAtlasCredit = buildProductionCreditsList({
      artistName: 'Daniel de Jesus',
      bandMembers: [{ name: 'Rodrigo Lima', instrument: 'Guitarra' }],
      productionCredit: 'Atlas Studio',
    })
    expect(withoutAtlasCredit).toEqual([
      { role: 'Voz Principal', names: 'Daniel de Jesus' },
      { role: 'Guitarra', names: 'Rodrigo Lima' },
    ])
  })

  it('gera HTML determinístico com os 3 atos, escapa XSS e deriva mensagem padrão coerente', () => {
    const defMsg = buildDefaultFinalMessage({
      songTitle: 'Seu Filho Vai Voltar',
      conceptTitle: 'A Cadeira à Mesa',
    })
    expect(defMsg.finalMessage).toContain('cadeira à mesa')

    const plates = buildClosingCreditsPlatesHtml({
      artistName: 'Daniel <script>alert(1)</script> de Jesus',
      songTitle: 'Seu Filho Vai Voltar',
      finalMessage: 'A cadeira à mesa continua preparada.',
      finalSubMessage: 'Para cada família que ora e espera.',
      credits: [{ role: 'Voz Principal', names: 'Daniel de Jesus' }],
      year: 2026,
    })

    expect(plates.initials).toBe('DJ')
    expect(plates.act1MessageHtml).toContain('MENSAGEM FINAL')
    expect(plates.act2CreditsHtml).toContain('FICHA TÉCNICA')
    expect(plates.act3SignatureHtml).toContain('PRODUÇÃO ORIGINAL')
    const combined = `${plates.act1MessageHtml}\n${plates.act2CreditsHtml}\n${plates.act3SignatureHtml}`
    expect(combined).not.toContain('<script>alert')
    expect(combined).not.toContain('<SCRIPT>ALERT')
    expect(combined).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
  })

  it('por cima da cena final: duração da própria cena, arquivo separado e só frase + créditos (sem emblema nem fundo preto)', async () => {
    const base = {
      artistName: 'Daniel de Jesus',
      songTitle: 'Seu Filho Vai Voltar',
      finalMessage: 'A luz que ficou acesa espera por você.',
      finalSubMessage: 'Obrigado por ouvir até o fim.',
      credits: buildProductionCreditsList({ artistName: 'Daniel de Jesus' }),
      outputDir: tempDir,
      width: 640,
      height: 360,
      fps: 12,
      year: 2026,
    }
    const overScene = await generateClosingCreditsWebm({ ...base, durationSec: 5, overClosingScene: true })
    expect(overScene.durationSec).toBe(5)
    expect(path.basename(overScene.filePath)).toMatch(/-scene-[0-9a-f]{12}\.webm$/)
    const full = await generateClosingCreditsWebm({ ...base, durationSec: 5 })
    expect(full.durationSec).toBe(6)
    expect(full.filePath).not.toBe(overScene.filePath)

    // Composição real de 2 pranchas (sem a 3ª e sem cortina preta).
    const png = async (name: string) => {
      const out = path.join(tempDir, name)
      const res = await runFfmpegResult(['-y', '-f', 'lavfi', '-i', 'color=c=white@0.6:s=640x360,format=rgba', '-frames:v', '1', out])
      expect(res.code).toBe(0)
      return out
    }
    const composed = path.join(tempDir, 'over-scene.webm')
    await composePlatesToWebmAlpha({
      plate1Png: await png('p1.png'),
      plate2Png: await png('p2.png'),
      plate3Png: null,
      outputPath: composed,
      width: 640,
      height: 360,
      fps: 12,
      durationSec: 5,
    })
    expect(fs.statSync(composed).size).toBeGreaterThan(500)
  }, 60_000)

  it('gera WebM VP9 alpha com cache determinístico e anexa sem duplicar na timeline', async () => {
    const first = await generateClosingCreditsWebm({
      artistName: 'Daniel de Jesus',
      songTitle: 'Seu Filho Vai Voltar',
      finalMessage: 'A cadeira à mesa continua preparada.',
      finalSubMessage: 'Para cada família que ora e espera — nunca desista.',
      credits: buildProductionCreditsList({ artistName: 'Daniel de Jesus' }),
      outputDir: tempDir,
      width: 640,
      height: 360,
      fps: 12,
      durationSec: 6,
      year: 2026,
    })

    expect(fs.existsSync(first.filePath)).toBe(true)
    expect(path.basename(first.filePath)).toMatch(/alpha.*\.webm$/i)
    expect(first.renderer).toBe('ffmpeg_webm_alpha')

    const second = await generateClosingCreditsWebm({
      artistName: 'Daniel de Jesus',
      songTitle: 'Seu Filho Vai Voltar',
      finalMessage: 'A cadeira à mesa continua preparada.',
      finalSubMessage: 'Para cada família que ora e espera — nunca desista.',
      credits: buildProductionCreditsList({ artistName: 'Daniel de Jesus' }),
      outputDir: tempDir,
      width: 640,
      height: 360,
      fps: 12,
      durationSec: 6,
      year: 2026,
    })
    expect(second.renderer).toBe('cached')
    expect(second.filePath).toBe(first.filePath)

    const tl = createEmptyTimeline('16:9')
    const withOutro = attachClosingCreditsOverlayClip(tl, {
      assetId: 'asset-outro-1',
      startSec: 271.36,
      durationSec: 12.6,
      songTitle: 'Seu Filho Vai Voltar',
      sourcePath: first.filePath,
    })
    const closingClips = withOutro.clips.filter((c) => c.creativeMeta?.recipeId === CLOSING_CREDITS_SLOT_ID)
    expect(closingClips).toHaveLength(1)
    expect(closingClips[0]!.creativeMeta?.hasAlpha).toBe(true)
    expect(withOutro.tracks[0]!.name).toContain('Overlay Gráfico')

    // Segunda chamada sem replaceExisting preserva o existente sem duplicar
    const idempotent = attachClosingCreditsOverlayClip(withOutro, {
      assetId: 'asset-outro-2',
      startSec: 271.36,
      durationSec: 12.6,
      songTitle: 'Seu Filho Vai Voltar',
      sourcePath: first.filePath,
    })
    expect(idempotent.clips.filter((c) => c.creativeMeta?.recipeId === CLOSING_CREDITS_SLOT_ID)).toHaveLength(1)
  })
})
