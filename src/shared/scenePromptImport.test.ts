import { describe, expect, it } from 'vitest'
import {
  extractComfyPromptsFromDirectionDoc,
  extractFlowPromptsFromDirectionDoc,
  inspectScenePromptsForImport,
  looksLikeDirectionDoc,
  looksLikeFlowDirectionDoc,
  parseBlankLineScenePrompts,
  parseFlowPromptsForImport,
  parseScenePromptsForImport,
  stripLeadingSubtitleLines,
} from './scenePromptImport'

const SAMPLE = `
MAGGIE HOLLOWAY — ASK ME AGAIN
16 cenas • 32 prompts

CANTADAS: 12 — cenas 02, 03 e 04.

====================================================================
CENA 01 — O RIFF E A ENTRADA DO PULSO
Categoria: BANDA COMPLETA 1/2 — instrumental.
Referências a anexar: B1 + P1.

1. FLOW — IMAGEM
\`\`\`text
One horizontal 16:9 live-concert photograph.
\`\`\`

2. COMFYUI — ANIMAÇÃO INSTRUMENTAL — SEM CANTO
\`\`\`text
Animate this initial band frame as one continuous shot.
Do not generate new audio.
\`\`\`

====================================================================
CENA 02 — COMPOSTURA NA PRIMEIRA FRASE
Categoria: CANTADA 1/12.
Referências a anexar: D1 + B1 + P1 + M1.

1. FLOW — IMAGEM
\`\`\`text
Generate a single 16:9 photograph of the referenced singer.
\`\`\`

2. COMFYUI — ANIMAÇÃO E LIPSYNC
\`\`\`text
Continue the singer's existing performance in one locked medium close-up.
No head turn, zoom, cut.
\`\`\`
`

describe('extractComfyPromptsFromDirectionDoc', () => {
  it('pega só o bloco ComfyUI de cada cena, com o número original', () => {
    expect(extractComfyPromptsFromDirectionDoc(SAMPLE)).toEqual([
      {
        number: 1,
        text: 'Animate this initial band frame as one continuous shot.\nDo not generate new audio.',
      },
      {
        number: 2,
        text: "Continue the singer's existing performance in one locked medium close-up.\nNo head turn, zoom, cut.",
      },
    ])
  })

  it('não usa o prompt Flow no lugar do Comfy', () => {
    const [first] = extractComfyPromptsFromDirectionDoc(SAMPLE)
    expect(first?.text).not.toMatch(/16:9 live-concert photograph/)
  })

  it('lê 16 cenas no mesmo molde do documento Maggie (FLOW + Comfy, títulos mistos)', () => {
    const comfyTitle = (n: number) =>
      [1, 6, 11, 16].includes(n)
        ? '2. COMFYUI — ANIMAÇÃO INSTRUMENTAL — SEM CANTO'
        : '2. COMFYUI — ANIMAÇÃO E LIPSYNC'
    const doc = [
      'CANTADAS: 12 — cenas 02, 03, 04, 05, 07, 08, 09, 10, 12, 13, 14 e 15.',
      ...Array.from({ length: 16 }, (_, i) => {
        const n = String(i + 1).padStart(2, '0')
        return `====================================================================
CENA ${n} — TÍTULO ${n}
1. FLOW — IMAGEM
\`\`\`text
FLOW cena ${i + 1} não deve entrar
\`\`\`

${comfyTitle(i + 1)}
\`\`\`text
COMFY cena ${i + 1} unique-line
\`\`\`
`
      }),
    ].join('\n')
    const extracted = extractComfyPromptsFromDirectionDoc(doc)
    expect(extracted.map((entry) => entry.number)).toEqual(Array.from({ length: 16 }, (_, i) => i + 1))
    expect(extracted.every((entry) => entry.text === `COMFY cena ${entry.number} unique-line`)).toBe(true)
  })
})

const CORTE_SAMPLE = `
DANIEL DE JESUS — ESTUFA
19 cortes | Flow + ComfyUI + Veo 3

CORTE 01 — Abertura falada
Referências: Cantor + rosto.

FLOW — IMAGEM
/closeup /documentary — Photograph Daniel on stage.

COMFYUI — ANIMAÇÃO E SINCRONIZAÇÃO PELO ÁUDIO
Animate this supplied frame as one continuous spoken-address take.
Use the actual speech audio supplied to the audio-conditioned workflow.
No subtitles, captions, on-screen lyrics or added text.

CORTE 02 — Instrumental — violão
Referências: Banda + cenário.

FLOW — IMAGEM
/closeup /softlight — Photograph Caio with acoustic guitar.

VEO 3 — ANIMAÇÃO
One continuous instrumental shot beginning exactly from the supplied image.

CORTE 03 — Primeiro verso
FLOW — IMAGEM
Portrait of Daniel singing.

COMFYUI — ANIMAÇÃO E SINCRONIZAÇÃO PELO ÁUDIO
Continue this exact composition as a single singing take driven by the supplied vocal audio.
Keep his attention on the listener.
No subtitles, captions, on-screen lyrics or added text.
`

describe('parseScenePromptsForImport', () => {
  it('reconhece o documento de direção', () => {
    expect(looksLikeDirectionDoc(SAMPLE)).toBe(true)
    expect(parseScenePromptsForImport(SAMPLE)).toHaveLength(2)
  })

  it('continua aceitando a lista 1- 2- 3-', () => {
    expect(
      parseScenePromptsForImport('1- prompt um\n\n3- prompt três'),
    ).toEqual([
      { number: 1, text: 'prompt um' },
      { number: 3, text: 'prompt três' },
    ])
  })

  it('lê documento com cabeçalhos "1- CENA 01" e extrai somente os blocos ComfyUI', () => {
    const doc = [
      'DANIEL DE JESUS — SHOW DE CINCO MÚSICAS',
      'Flow: imagem inicial | ComfyUI: animação de todos os cortes',
      ...Array.from({ length: 15 }, (_, index) => {
        const number = index + 1
        const padded = String(number).padStart(2, '0')
        return `${number}- CENA ${padded} — Direção do corte ${padded}
Direção: texto que não deve entrar no campo.
Referências: [cantor] [banda] [cenario]

FLOW — IMAGEM
\`\`\`
FLOW cena ${number} não deve entrar
\`\`\`

ComfyUI
\`\`\`
LIPSYNC cena ${number} deve entrar sozinho
\`\`\``
      }),
    ].join('\n\n')

    const parsed = parseScenePromptsForImport(doc)
    expect(parsed).toHaveLength(15)
    expect(parsed.map((entry) => entry.number)).toEqual(
      Array.from({ length: 15 }, (_, index) => index + 1),
    )
    expect(parsed.every((entry) => entry.text === `LIPSYNC cena ${entry.number} deve entrar sozinho`)).toBe(
      true,
    )
    expect(parsed.some((entry) => /FLOW|Direção:|Referências:/i.test(entry.text))).toBe(false)
  })

  it('lê documento CORTE sem fence, ignora FLOW e usa Veo no corte sem Comfy', () => {
    expect(looksLikeDirectionDoc(CORTE_SAMPLE)).toBe(true)
    const extracted = extractComfyPromptsFromDirectionDoc(CORTE_SAMPLE)
    expect(extracted.map((entry) => entry.number)).toEqual([1, 3])
    const parsed = parseScenePromptsForImport(CORTE_SAMPLE)
    expect(parsed.map((entry) => entry.number)).toEqual([1, 2, 3])
    expect(parsed[0]?.text).toBe(
      [
        'Animate this supplied frame as one continuous spoken-address take.',
        'Use the actual speech audio supplied to the audio-conditioned workflow.',
        'No subtitles, captions, on-screen lyrics or added text.',
      ].join('\n'),
    )
    expect(parsed[0]?.text).not.toMatch(/Photograph Daniel on stage/)
    expect(parsed[0]?.text).not.toMatch(/^(?:COMFYUI|FLOW|VEO)\b/im)
    expect(parsed[1]?.text).toBe(
      'One continuous instrumental shot beginning exactly from the supplied image.',
    )
    expect(parsed[1]?.text).not.toMatch(/Photograph Caio/)
    expect(parsed[2]?.text).toContain('Continue this exact composition as a single singing take')
  })

  it('prefere Comfy e só cai no Veo quando o corte é de banda ou instrumental', () => {
    const doc = `
CORTE 01 — Canto
COMFYUI — ANIMAÇÃO E LIPSYNC
Sing this line.
VEO 3 — ANIMAÇÃO
Do not use this veo line.

CORTE 02 — Instrumental — banda
FLOW — IMAGEM
Photograph the guitarist.
VEO 3 — ANIMAÇÃO
Band plays the instrumental passage.
`
    const parsed = parseScenePromptsForImport(doc)
    expect(parsed).toEqual([
      { number: 1, text: 'Sing this line.' },
      { number: 2, text: 'Band plays the instrumental passage.' },
    ])
  })

  it('aceita SCENE/CUT e bloco Comfy sem numeração 1./2.', () => {
    const doc = `
SCENE 04 — Verse
FLOW — IMAGEM
/closeup — singer portrait

COMFYUI — ANIMAÇÃO E SINCRONIZAÇÃO PELO ÁUDIO
Sing with the supplied vocal audio.

CUT 05 — Bridge
COMFY UI — LIPSYNC
Keep the mouth locked to the recording.
`
    expect(parseScenePromptsForImport(doc).map((entry) => entry.number)).toEqual([4, 5])
    expect(parseScenePromptsForImport(doc)[0]?.text).toBe('Sing with the supplied vocal audio.')
    expect(parseScenePromptsForImport(doc)[1]?.text).toBe('Keep the mouth locked to the recording.')
  })

  it('remove o subtítulo LTX-2.3 — ANIMAÇÃO DA MESMA IMAGEM antes do prompt Comfy', () => {
    const doc = `
CENA 01 — Diagonal esquerda
FLOW — IMAGEM
Photograph the singer from the left diagonal.

COMFYUI — LTX-2.3 — ANIMAÇÃO DA MESMA IMAGEM
Animate this exact left-diagonal composition as one continuous singing take.

CENA 02 — Close frontal
FLOW — IMAGEM
Close-up portrait.

2. COMFYUI — ANIMAÇÃO E LIPSYNC
**LTX-2.3 — ANIMAÇÃO DA MESMA IMAGEM**
Continue this exact composition with natural lip movement.

CENA 03 — Direto com LTX
1. FLOW — IMAGEM
Stage wide shot.

2. LTX-2.3 — ANIMAÇÃO DA MESMA IMAGEM
Image-to-video. Keep the camera locked in one continuous shot.
`
    expect(parseScenePromptsForImport(doc)).toEqual([
      {
        number: 1,
        text: 'Animate this exact left-diagonal composition as one continuous singing take.',
      },
      {
        number: 2,
        text: 'Continue this exact composition with natural lip movement.',
      },
      {
        number: 3,
        text: 'Image-to-video. Keep the camera locked in one continuous shot.',
      },
    ])
    expect(parseFlowPromptsForImport(doc)).toEqual([
      { number: 1, text: 'Photograph the singer from the left diagonal.' },
      { number: 2, text: 'Close-up portrait.' },
      { number: 3, text: 'Stage wide shot.' },
    ])
  })

  it('remove subtítulo LTX-2.3 também na lista numerada e preserva prompts normais', () => {
    const list = `
1- LTX-2.3 — ANIMAÇÃO DA MESMA IMAGEM
Animate this exact left-diagonal composition as one continuous shot.

2- LIPSYNC cena 2 deve entrar sozinho
`
    expect(parseScenePromptsForImport(list)).toEqual([
      {
        number: 1,
        text: 'Animate this exact left-diagonal composition as one continuous shot.',
      },
      {
        number: 2,
        text: 'LIPSYNC cena 2 deve entrar sozinho',
      },
    ])
    expect(stripLeadingSubtitleLines('LTX-2.3 — ANIMAÇÃO DA MESMA IMAGEM\nAnimate now.')).toBe('Animate now.')
    expect(stripLeadingSubtitleLines('Image-to-video. Animate now.')).toBe('Image-to-video. Animate now.')
  })

  it('não puxa fence de Veo quando o bloco Comfy da mesma cena não tem fence', () => {
    const doc = `
CORTE 01 — Canto
COMFYUI
LTX-2.3 — ANIMAÇÃO DA MESMA IMAGEM
Animate this exact left-diagonal composition.

VEO 3 — ANIMAÇÃO
\`\`\`text
Veo prompt should not replace Comfy.
\`\`\`
`
    expect(parseScenePromptsForImport(doc)).toEqual([
      { number: 1, text: 'Animate this exact left-diagonal composition.' },
    ])
  })

  it('reconhece prompts separados por linha em branco (inclusive multilinhas e linhas com espaços)', () => {
    const raw = [
      'Banda, Guitarra, movimento cinematografico até o guitarrista',
      '   ',
      'Nem todo amor sabe fazer barulho Nem faz questão de aparecer\r\nHá tanto cuidado que sustenta a vida Que quase ninguém chega a perceber',
      '',
      '',
      'A mesma atenção que oferece A quem precisa prosseguir',
    ].join('\r\n')

    const inspected = inspectScenePromptsForImport(raw)
    expect(inspected.format).toBe('blank_lines')
    expect(inspected.entries).toEqual([
      {
        number: 1,
        text: 'Banda, Guitarra, movimento cinematografico até o guitarrista',
      },
      {
        number: 2,
        text: 'Nem todo amor sabe fazer barulho Nem faz questão de aparecer\nHá tanto cuidado que sustenta a vida Que quase ninguém chega a perceber',
      },
      {
        number: 3,
        text: 'A mesma atenção que oferece A quem precisa prosseguir',
      },
    ])
  })

  it('ignora placeholders vazios 1- / 2- / 3- tanto no automático quanto no modo blank_lines', () => {
    const emptyTemplate = '1-\n\n2-\n\n3-'
    expect(inspectScenePromptsForImport(emptyTemplate, 'auto')).toEqual({
      format: 'none',
      entries: [],
    })
    expect(inspectScenePromptsForImport(emptyTemplate, 'blank_lines')).toEqual({
      format: 'none',
      entries: [],
    })
  })

  it('não confunde expressões hifenizadas ("3-piece band") ou decimais ("2.3") com lista numerada', () => {
    const raw = [
      'Wide concert shot of a\n3-piece band playing under warm amber lights.',
      '',
      'Medium close-up of the singer performing with natural lip sync.',
    ].join('\n')

    const inspected = inspectScenePromptsForImport(raw)
    expect(inspected.format).toBe('blank_lines')
    expect(inspected.entries).toEqual([
      {
        number: 1,
        text: 'Wide concert shot of a\n3-piece band playing under warm amber lights.',
      },
      {
        number: 2,
        text: 'Medium close-up of the singer performing with natural lip sync.',
      },
    ])
  })

  it('mantém documentos exclusivos de Flow fora do LipSync mesmo com linhas em branco', () => {
    const flowOnlyDoc = `
CENA 01 — Abertura
FLOW — IMAGEM
Photograph Daniel on stage.

CENA 02 — Verso
FLOW — IMAGEM
Close-up portrait of Daniel.
`
    expect(parseScenePromptsForImport(flowOnlyDoc)).toEqual([])
    expect(inspectScenePromptsForImport(flowOnlyDoc).format).toBe('none')
  })

  it('limpa fences markdown e subtítulos em blocos separados por linha em branco', () => {
    const fenced = [
      '```text\nAnimate this initial band frame.\n\nKeep camera locked.\n```',
      '',
      'LTX-2.3 — ANIMAÇÃO DA MESMA IMAGEM\nContinue singing naturally.',
    ].join('\n')

    expect(parseBlankLineScenePrompts(fenced)).toEqual([
      { number: 1, text: 'Animate this initial band frame.\n\nKeep camera locked.' },
      { number: 2, text: 'Continue singing naturally.' },
    ])
  })
})

describe('extractFlowPromptsFromDirectionDoc', () => {
  it('pega só o bloco FLOW de cada cena, com o número original', () => {
    expect(extractFlowPromptsFromDirectionDoc(SAMPLE)).toEqual([
      {
        number: 1,
        text: 'One horizontal 16:9 live-concert photograph.',
      },
      {
        number: 2,
        text: 'Generate a single 16:9 photograph of the referenced singer.',
      },
    ])
  })

  it('não usa o prompt Comfy no lugar do Flow', () => {
    const [first] = extractFlowPromptsFromDirectionDoc(SAMPLE)
    expect(first?.text).not.toMatch(/Animate this initial band frame/)
  })

  it('lê documento CORTE sem fence e ignora Comfy/VEO', () => {
    expect(looksLikeFlowDirectionDoc(CORTE_SAMPLE)).toBe(true)
    const extracted = extractFlowPromptsFromDirectionDoc(CORTE_SAMPLE)
    expect(extracted.map((entry) => entry.number)).toEqual([1, 2, 3])
    expect(extracted[0]?.text).toBe('/closeup /documentary — Photograph Daniel on stage.')
    expect(extracted[1]?.text).toBe('/closeup /softlight — Photograph Caio with acoustic guitar.')
    expect(extracted[2]?.text).toBe('Portrait of Daniel singing.')
    expect(extracted.every((entry) => !/^(?:COMFYUI|VEO)\b/im.test(entry.text))).toBe(true)
    expect(extracted.some((entry) => entry.text.includes('Animate this supplied frame'))).toBe(false)
    expect(extracted.some((entry) => entry.text.includes('instrumental shot'))).toBe(false)
  })
})

describe('parseFlowPromptsForImport', () => {
  it('reconhece o documento de direção Flow', () => {
    expect(looksLikeFlowDirectionDoc(SAMPLE)).toBe(true)
    expect(parseFlowPromptsForImport(SAMPLE)).toHaveLength(2)
  })

  it('aceita lista 1- 2- 3-', () => {
    expect(parseFlowPromptsForImport('1- prompt flow um\n\n2- prompt flow dois')).toEqual([
      { number: 1, text: 'prompt flow um' },
      { number: 2, text: 'prompt flow dois' },
    ])
  })

  it('aceita CORTE/SCENE/CUT e markdown no cabeçalho', () => {
    const doc = `
## CORTE 01 — Abertura
FLOW — IMAGEM
/closeup /documentary — singer at the mic.

COMFYUI — ANIMAÇÃO
Animate with audio.

**SCENE 02** — Guitar
1. FLOW - IMAGE
Seated guitarist, sunburst acoustic.

VEO 3 — ANIMAÇÃO
Instrumental take.

# CUT #03 — Wide
Google Flow — IMAGEM
Wide conservatory stage with the full band.
`
    const parsed = parseFlowPromptsForImport(doc)
    expect(parsed.map((entry) => entry.number)).toEqual([1, 2, 3])
    expect(parsed[0]?.text).toBe('/closeup /documentary — singer at the mic.')
    expect(parsed[1]?.text).toBe('Seated guitarist, sunburst acoustic.')
    expect(parsed[2]?.text).toBe('Wide conservatory stage with the full band.')
  })

  it('aceita prompts separados por linha em branco e ignora documento exclusivo de Comfy', () => {
    expect(parseFlowPromptsForImport('Prompt imagem 1\n\nPrompt imagem 2')).toEqual([
      { number: 1, text: 'Prompt imagem 1' },
      { number: 2, text: 'Prompt imagem 2' },
    ])
    const comfyOnly = 'CENA 01\nCOMFYUI — ANIMAÇÃO\nAnimate frame 1.'
    expect(parseFlowPromptsForImport(comfyOnly)).toEqual([])
  })
})
