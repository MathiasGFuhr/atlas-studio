import { describe, expect, it } from 'vitest'
import { buildAgenticChatPrompt, compactStagedAgenticContext, type AgenticChatOnDemandContext } from './agenticChatContext'

const duration = 240
const makeContext = (): AgenticChatOnDemandContext => ({
  editorProjectId: 'ed', mcpProjectId: 'music', runId: 'run', projectName: 'Exemplo', aspect: '16:9', fps: 24,
  durationSec: duration, timelineVersion: 5,
  music: {
    artistName: 'Artista', conceptTitle: 'Concerto', conceptSummary: 'Luz quente', estimatedBpm: 96,
    genreOrStyle: 'Rock', visualPalette: 'Dourado', lyricsExcerpt: 'Trecho da letra', hasTimedCaptions: true,
    timing: {
      measuredAudio: true, hasSectionMarkers: true,
      map: { sections: Array.from({ length: 8 }, (_, i) => ({ startSec: i * 30, endSec: (i+1)*30, label: 'Seção ' + i, energySlope: 'steady', vocalPresenceRatio: .8 })),
        dynamicEvents: Array.from({ length: 40 }, (_, i) => ({ timeSec: i*6, note: 'corte possível' })) } as unknown as NonNullable<NonNullable<AgenticChatOnDemandContext['music']>['timing']>['map'],
      captions: Array.from({ length: 48 }, (_, i) => ({ start: i*5, end: (i+1)*5, text: 'Frase ' + i + ' para testar o contexto musical.' })),
    },
  },
  production: {
    runId: 'run', flowProject: null, imageModel: null, videoModel: null, userNotes: null, visualDirection: null,
    images: Array.from({ length: 48 }, (_, i) => ({ refId:'frame:V'+i, assetId:'asset-'+i, sceneId:'V'+i, sceneNumber:i+1, section:'Verso', startSec:i*5, endSec:(i+1)*5,
      prompt:'Medium wide concert photograph, atmospheric lighting and realistic soundstage, audience and cinematic composition.'.repeat(2),
      approved:true, hasVideo:true, isLipSync:i%2===0, fileAvailable:true })),
  },
})
describe('contexto econômico de edição', () => {
  it('recorta música e storyboard para o trecho sem falsificar inventário global', () => {
    const ctx = makeContext()
    const stage = { kind: 'segment', startSec: 90, endSec: 120 } as const
    const scoped = compactStagedAgenticContext(ctx, stage)
    expect(scoped.music!.timing!.captions.length).toBeLessThan(12)
    expect(scoped.production!.images).toHaveLength(48)
    const base = { userText:'Edite o videoclipe inteiro.',mode:'execute',autonomyMode:'autonomous_direction',provider:'codex',
      scopes:['music','edit','visual_flow','review'], historyMessages:[],mcpAttached:true,exposedTools:['get_timeline','timeline_apply_patch'] } as const
    const full = buildAgenticChatPrompt({ ...base, scopes: [...base.scopes], historyMessages: [], exposedTools: [...base.exposedTools], context:ctx })
    const reduced = buildAgenticChatPrompt({ ...base, scopes: [...base.scopes], historyMessages: [], exposedTools: [...base.exposedTools], context:scoped, stageContext:stage })
    expect(reduced).toContain('48 cena(s) com imagem criada')
    expect(reduced).toContain('frame:V20 ·')
    expect(reduced).not.toContain('frame:V40 ·')
    expect(reduced).toContain('detail="compact"')
    expect(reduced).toContain('LipSync')
    expect(reduced.length).toBeLessThan(full.length * 0.65)
    console.info('Contexto sintético (caracteres):', full.length, '→', reduced.length)
  })
  it('insere bloco Neural só em escopo editorial, mantendo pedido atual no fim', () => {
    const base = { userText:'Corte no refrão.',mode:'execute' as const,autonomyMode:'autonomous_direction' as const,provider:'codex' as const,
      historyMessages:[],mcpAttached:false,exposedTools:[],context:makeContext(),neuralContext:'REFERÊNCIA NEURAL TESTE' }
    const prompt=buildAgenticChatPrompt({...base,scopes:['edit']})
    expect(prompt).toContain(base.neuralContext)
    expect(prompt.lastIndexOf(base.userText)).toBeGreaterThan(prompt.indexOf(base.neuralContext))
    expect(buildAgenticChatPrompt({...base,scopes:['chat_light']})).not.toContain(base.neuralContext)
  })
  it('planejamento preserva estrutura global mas não repete todas as frases', () => {
    const scoped = compactStagedAgenticContext(makeContext(), { kind:'planning', startSec:0, endSec:duration })
    expect(scoped.music!.timing!.map.sections).toHaveLength(8)
    expect(scoped.music!.timing!.captions).toEqual([])
  })
})
