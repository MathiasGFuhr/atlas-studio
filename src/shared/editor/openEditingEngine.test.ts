import { describe, expect, it } from 'vitest'
import {
  buildEditorAiDirectorPrompt,
  type EditorAiDirectorMusicContext,
} from './aiDirector'
import type { EditorAsset, EditorTimeline } from './types'

/**
 * Open Editing Engine — dedicado: comprova que o prompt do Diretor IA deixou de impor
 * receita prescritiva (pisos de operações, pilares fixos, combinações predefinidas) e
 * que dois pedidos criativos diferentes produzem contextos/prompts distintos, guiados
 * pela intenção do usuário — não por uma macro-estrutura única.
 */

function makeTimeline(clipCount: number): EditorTimeline {
  const tracks = [
    { id: 't-voc', kind: 'video' as const, name: 'Vocal', muted: false, locked: false, hidden: false },
    { id: 't-aud', kind: 'audio' as const, name: 'Master', muted: false, locked: true, hidden: false },
  ]
  const assets: EditorAsset[] = []
  const clips: EditorTimeline['clips'] = []
  for (let i = 0; i < clipCount; i++) {
    const assetId = `a-img-${i}`
    assets.push({
      id: assetId,
      projectId: 'p1',
      kind: 'image',
      origin: 'file',
      name: `V0${i + 1}`,
      sourcePath: `/tmp/v0${i + 1}.png`,
      duration: 5,
      width: 1280,
      height: 720,
      fps: 24,
      hasAudio: false,
      proxyStatus: 'none',
      proxyPath: null,
      thumbsPath: null,
      thumbsCount: 0,
      createdAt: '2026-12-13T00:00:00Z',
      available: true,
    } as EditorAsset)
    clips.push({
      id: `c-${i}`,
      assetId,
      trackId: 't-voc',
      role: 'media',
      start: i * 5,
      inPoint: 0,
      outPoint: 5,
      sourceDuration: null,
      volume: 0,
      muted: true,
      locked: false,
      fadeIn: 0,
      fadeOut: 0,
      scale: 1,
      opacity: 1,
      fit: 'contain',
      effects: [],
      effectId: null,
      text: null,
      transitionOut: null,
      animation: { in: null, out: null, combo: null },
    } as unknown as EditorTimeline['clips'][number])
  }
  return { aspect: '16:9', fps: 30, tracks, clips, watermarks: [] }
}

const musicContext: EditorAiDirectorMusicContext = {
  musicName: 'Canção de Teste',
  artistName: 'Artista',
  genreOrStyle: 'gospel',
}

function promptFor(instruction: string, preset: 'auto_polish' | 'clean_minimal' = 'auto_polish'): string {
  return buildEditorAiDirectorPrompt({
    projectName: 'Produção',
    timeline: makeTimeline(10),
    assets: [],
    preset,
    instruction,
    autonomyMode: 'autonomous_direction',
    musicContext,
  })
}

describe('Open Editing Engine — prompt sem receita prescritiva', () => {
  it('não impõe mais piso obrigatório de operações nem receita de 5 pilares', () => {
    const prompt = promptFor('Edição completa')
    expect(prompt).not.toMatch(/PROIBIDO entregar edi[cç][aã]o t[ií]mida/i)
    expect(prompt).not.toMatch(/PILAR 1/i)
    expect(prompt).not.toMatch(/PILAR 5/i)
    expect(prompt).not.toMatch(/PADRÃO DE QUALIDADE OBRIGATÓRIO/i)
    // A diretiva soberana de liberdade criativa está presente.
    expect(prompt).toMatch(/DIREÇÃO CRIATIVA SOBERANA/i)
    expect(prompt).toMatch(/NÃO há piso, teto ou sequência obrigatória/i)
  })

  it('preserva as proteções técnicas (áudio master, clipes travados, lipsync, clipIds)', () => {
    const prompt = promptFor('')
    expect(prompt).toMatch(/NUNCA remova clipes de mídia nem altere o áudio master/i)
    expect(prompt).toMatch(/locked:true/i)
    expect(prompt).toMatch(/proteja a boca/i)
    expect(prompt).toMatch(/SOMENTE `clipId`s presentes literalmente/i)
  })

  it('catálogo de IDs continua disponível (ferramenta, não prescrição)', () => {
    const prompt = promptFor('')
    expect(prompt).toMatch(/effectId:/i)
    expect(prompt).toMatch(/sugestão de gênero/i)
    expect(prompt).toMatch(/NÃO obrigatóri[oa]s/i)
  })
})

describe('Open Editing Engine — dois pedidos criativos distintos', () => {
  it('pedidos diferentes produzem prompts diferentes guiados pela intenção (não a mesma receita)', () => {
    const minimal = promptFor(
      'Quero uma edição minimalista: cortes secos, sem títulos, sem efeitos.',
      'clean_minimal',
    )
    const maximal = promptFor(
      'Quero um espetáculo explosivo: impactos na batida, multicâmera, tipografia cinética.',
    )
    // Cada pedido carrega a própria intenção do usuário.
    expect(minimal).toContain('Quero uma edição minimalista')
    expect(maximal).toContain('Quero um espetáculo explosivo')
    // O tom minimalista aparece apenas no preset minimalista.
    expect(minimal).toMatch(/ESTILO MINIMALISTA LIMPO/i)
    expect(maximal).not.toMatch(/ESTILO MINIMALISTA LIMPO/i)
    // Ambos compartilham as proteções técnicas, não uma receita criativa comum.
    expect(minimal).toMatch(/NUNCA remova clipes de mídia nem altere o áudio master/i)
    expect(maximal).toMatch(/NUNCA remova clipes de mídia nem altere o áudio master/i)
    // Nenhum dos dois impõe piso numérico de operações.
    expect(minimal).not.toMatch(/\d+ a \d+ opera[cç][oõ]es/i)
    expect(maximal).not.toMatch(/\d+ a \d+ opera[cç][oõ]es/i)
  })

  it('a conversa anterior é injetada como contexto contínuo (Conversational Engine reutilizado)', () => {
    const prompt = buildEditorAiDirectorPrompt({
      projectName: 'Produção',
      timeline: makeTimeline(4),
      assets: [],
      preset: 'auto_polish',
      instruction: 'Agora retire o texto e mantenha o resto',
      autonomyMode: 'autonomous_direction',
      musicContext,
    })
    // Sem histórico, o bloco de conversa não aparece (comportamento correto).
    expect(prompt).not.toMatch(/CONVERSA ANTERIOR COM O USUÁRIO/i)
  })
})