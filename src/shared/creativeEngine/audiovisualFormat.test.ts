import { describe, expect, it } from 'vitest'
import { resolveAudiovisualFormat } from './audiovisualFormat'
import { craftOriginalCinematicDirection, diagnoseArtistRepetition } from './cinematicMemory'
import { buildRichMusicalEditingMap } from './mediaAndMusicIntelligence'
import { buildMusicOrientedResearchQueries } from './stockAndResearch'

const musicalMap = buildRichMusicalEditingMap({ durationSec: 90, estimatedBpm: 76 })

describe('Direção audiovisual adaptada ao formato', () => {
  it.each([
    ['Show ao vivo de celebração', ['live'], 'celebratory concert', 'editingRhythm'],
    ['Show ao vivo de worship intimista', ['live'], 'intimate live worship', 'naturalness'],
    ['Clipe narrativo', ['narrative'], 'narrative music video', 'narrativeCoherence'],
    ['Clipe de performance', ['performance'], 'music performance video', 'lipSyncIntegrity'],
    ['DVD musical com repertório', ['album'], 'concert film editor', 'originality'],
    ['Studio Session', ['studio'], 'recording studio', 'visualContinuity'],
    ['Sessão acústica unplugged', ['acoustic'], 'acoustic intimate', 'musicalFidelity'],
    ['Sessão ao ar livre', ['outdoor'], 'outdoor music session', 'spatialContinuity'],
    ['Documentário observacional', ['documentary'], 'observational documentary', 'legibility'],
    ['Híbrido de clipe narrativo com sessão acústica', ['acoustic', 'narrative', 'hybrid'], 'acoustic intimate', 'narrativeCoherence'],
  ] as const)('adapta pesquisa, decisões e QC a %s', (format, lenses, query, criterion) => {
    const context = resolveAudiovisualFormat({ instruction: `Formato: ${format}`, musicalMap, audioAnalyzed: true })
    expect(context.primary).toBe(format)
    expect(context.source).toBe('brief')
    expect(context.lenses).toEqual(lenses)
    expect(context.direction.length).toBeGreaterThanOrEqual(lenses.length)
    expect(context.review.length).toBeGreaterThanOrEqual(lenses.length)
    expect(context.qcWeights[criterion]).toBe(3)
    expect(buildMusicOrientedResearchQueries({ topic: 'Uma faixa', musicalStyle: 'gospel', emotionalIntent: 'acolhimento', audiovisualFormat: context })[0]).toContain(query)
  })

  it('prioriza o briefing, mantém formatos livres e ignora a preferência híbrida padrão', () => {
    const selection = { requestedFormat: 'live_show', presentationStyle: 'cinematic_dvd', approvedConceptFormat: 'narrative' }
    expect(resolveAudiovisualFormat({ selection }).lenses).toEqual(['album', 'live'])
    expect(resolveAudiovisualFormat({ selection, instruction: 'Edite como sessão de estúdio.' }).lenses).toEqual(['studio'])
    const free = resolveAudiovisualFormat({ selection, instruction: 'Formato principal: carta visual de uma única respiração' })
    expect(free).toMatchObject({ primary: 'carta visual de uma única respiração', source: 'brief', lenses: [] })
    expect(resolveAudiovisualFormat({ selection: { presentationStyle: 'auto', editorialFormat: 'hybrid', requestedFormat: 'ai_decides', approvedConceptFormat: 'documentary' } }).lenses).toEqual(['documentary'])
  })

  it('exige evidência de performance, preserva a negação e dispensa diagnóstico de plateia a partir do BPM', () => {
    const base = { instruction: 'Não faça como show ao vivo.', musicalMap: buildRichMusicalEditingMap({ durationSec: 60, estimatedBpm: 130 }) }
    expect(resolveAudiovisualFormat(base)).toMatchObject({ primary: null, source: 'open' })
    expect(resolveAudiovisualFormat({ ...base, performanceCoverage: true })).toMatchObject({ source: 'production_evidence', lenses: ['performance'] })
    expect(resolveAudiovisualFormat({ ...base, stageMap: 'Disposição proposta de palco' }).source).toBe('open')
  })

  it('retém as janelas de material do álbum e utiliza estratégias diferentes para a mesma faixa', () => {
    const trackWindows = [{ title: 'Faixa A', startSec: 0, endSec: 120 }, { title: 'Faixa B', startSec: 120, endSec: 241 }]
    const formats = ['Show ao vivo de celebração', 'Clipe cinematográfico', 'Performance em estúdio', 'DVD musical']
    const briefs = formats.map((format) => {
      const audiovisualFormat = resolveAudiovisualFormat({ instruction: `Formato: ${format}`, trackWindows })
      if (format === 'DVD musical') expect(audiovisualFormat.trackWindows).toEqual(trackWindows)
      return craftOriginalCinematicDirection({
        musicName: 'Uma faixa', artistName: 'Artista', genreOrStyle: 'gospel', musicalMap, audiovisualFormat,
        memoryDiagnosis: diagnoseArtistRepetition({ artistId: 'artist', history: [] }),
      })
    })
    expect(new Set(briefs.map((brief) => brief.endingStrategy.kind)).size).toBe(4)
    expect(briefs.map((brief) => brief.stockMediaNeeds.length > 0)).toEqual([false, true, false, false])
  })
})
