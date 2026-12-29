import { describe, expect, it } from 'vitest'
import {
  SHORTS_TITLE_STRATEGIES,
  SHORT_TITLE_VALIDATION_CRITERIA,
  curateShortHashtags,
  detectGenericShortTitleReason,
  normalizeShortTitleReview,
  safeShortsSearchQueries,
  validateShortDescription,
  validateShortTitle,
} from './shortsMetadata'
import { mentions } from './releaseStrategy'

describe('shortsMetadata — regras antigenericidade, estratégias e validação', () => {
  it('define exatamente 5 estratégias realmente distintas para Shorts', () => {
    expect(SHORTS_TITLE_STRATEGIES.map((s) => s.id)).toEqual([
      'emotional_hook',
      'curiosity',
      'musical_impact',
      'narrative_personality',
      'organic_discovery',
    ])
  })

  it('reprova o exemplo real e todas as estruturas genéricas proibidas e paráfrases em múltiplos idiomas', () => {
    const cases: Array<[string, string, string]> = [
      ['Yrsa Hald shares a piece of Finish the Song', 'Finish the Song', 'Yrsa Hald'],
      ['Yrsa Hald shares a clip from Finish the Song', 'Finish the Song', 'Yrsa Hald'],
      ['Listen to this excerpt of Finish the Song', 'Finish the Song', 'Yrsa Hald'],
      ['Discover the new song by Yrsa Hald', 'Finish the Song', 'Yrsa Hald'],
      ['A special moment with Yrsa Hald', 'Finish the Song', 'Yrsa Hald'],
      ['Yrsa Hald presents a look at Finish the Song', 'Finish the Song', 'Yrsa Hald'],
      ['Yrsa Hald offers a glimpse of Finish the Song', 'Finish the Song', 'Yrsa Hald'],
      ['Sneak peek of Finish the Song by Yrsa Hald', 'Finish the Song', 'Yrsa Hald'],
      ['Daniel de Jesus compartilha um trecho de Seu Filho Vai Voltar', 'Seu Filho Vai Voltar', 'Daniel de Jesus'],
      ['Ouça este trecho de Cabeça Erguida', 'Cabeça Erguida', 'Daniel de Jesus'],
      ['Descubra a nova música de Daniel de Jesus', 'Cabeça Erguida', 'Daniel de Jesus'],
      ['Um momento especial com Daniel de Jesus', 'Cabeça Erguida', 'Daniel de Jesus'],
      ['Daniel de Jesus apresenta um olhar sobre Cabeça Erguida', 'Cabeça Erguida', 'Daniel de Jesus'],
      ['Johann Falk teilt einen Ausschnitt aus ZU VIEL VON ALLEM', 'ZU VIEL VON ALLEM', 'Johann Falk'],
      ['Hör dir diesen Ausschnitt an', 'ZU VIEL VON ALLEM', 'Johann Falk'],
      ['Ein besonderer Moment mit Johann Falk', 'ZU VIEL VON ALLEM', 'Johann Falk'],
      ['Escucha este fragmento de la canción', 'Canción', 'Artista'],
      ['Un momento especial con Artista', 'Canción', 'Artista'],
      ['Yrsa Hald - Finish the Song', 'Finish the Song', 'Yrsa Hald'],
      ['Finish the Song | Yrsa Hald (Official Short)', 'Finish the Song', 'Yrsa Hald'],
      ['Finish the Song #Shorts', 'Finish the Song', 'Yrsa Hald'],
    ]

    for (const [title, songName, artistName] of cases) {
      expect(detectGenericShortTitleReason(title, { songName, artistName }), title).toBeTruthy()
      expect(validateShortTitle(title, { songName, artistName }).length, title).toBeGreaterThan(0)
    }
  })

  it('aprova títulos específicos, naturais, memoráveis e rejeita repetições entre Shorts irmãos ou opções', () => {
    const valid = [
      'Your Palms Are Bleeding — Hold the Oar | Yrsa Hald',
      'What She Shouts When the Boat Wants to Quit',
      'That Nordic Drum Drop When the Whole Crew Pulls Together',
      '“I Crossed This Water With a Child on My Back”',
      'Nordic Viking Rowing Chant for Tired Arms | Yrsa Hald',
    ]

    for (const title of valid) {
      expect(
        validateShortTitle(title, {
          songName: 'Finish the Song',
          artistName: 'Yrsa Hald',
        }),
        title,
      ).toEqual([])
    }

    // Repetição exata ou variação cosmética de outro Short da mesma música
    const siblingProblems = validateShortTitle('Your palms are bleeding, hold the oar!', {
      songName: 'Finish the Song',
      artistName: 'Yrsa Hald',
      siblingTitles: ['Your Palms Are Bleeding — Hold the Oar | Yrsa Hald'],
    })
    expect(siblingProblems.join(' ')).toMatch(/outro Short/i)

    // Variação cosmética de outra opção do mesmo Short
    const optionProblems = validateShortTitle('Viking Rowing Chant for Tired Arms — Yrsa Hald', {
      songName: 'Finish the Song',
      artistName: 'Yrsa Hald',
      otherOptions: ['Nordic Viking Rowing Chant for Tired Arms | Yrsa Hald'],
    })
    expect(optionProblems.join(' ')).toMatch(/variação/i)

    // Clickbait vazio e nota técnica
    expect(
      validateShortTitle("You won't believe how this Viking song ends", {
        songName: 'Finish the Song',
        artistName: 'Yrsa Hald',
      }).join(' '),
    ).toMatch(/clickbait/i)
    expect(
      validateShortTitle('Abertura intimista com violão e piano em Cabeça Erguida', {
        songName: 'Cabeça Erguida',
        artistName: 'Daniel de Jesus',
      }).join(' '),
    ).toMatch(/ficha técnica/i)
  })

  it('valida as 6 perguntas obrigatórias na revisão editorial', () => {
    const allScores = Object.fromEntries(SHORT_TITLE_VALIDATION_CRITERIA.map((c) => [c.id, 8.5]))
    const goodChecks = {
      couldAnyArtistUse: false,
      representsExcerpt: true,
      interestingToStrangers: true,
      matchesGenre: true,
      honestCuriosity: true,
      distinctFromOtherShorts: true,
    }

    expect(
      normalizeShortTitleReview({ verdict: 'approve', scores: allScores, checks: goodChecks, problems: [], why: 'forte' })
        .approved,
    ).toBe(true)

    // Se qualquer artista pudesse usar, reprova mesmo com veredito approve e notas altas
    const genericArtist = normalizeShortTitleReview({
      verdict: 'approve',
      scores: allScores,
      checks: { ...goodChecks, couldAnyArtistUse: true },
      problems: [],
      why: '',
    })
    expect(genericArtist.approved).toBe(false)
    expect(genericArtist.problems.join(' ')).toMatch(/qualquer artista/i)

    // Se não representa o trecho específico ou não difere dos outros Shorts, reprova
    expect(
      normalizeShortTitleReview({
        verdict: 'approve',
        scores: allScores,
        checks: { ...goodChecks, representsExcerpt: false },
      }).approved,
    ).toBe(false)
    expect(
      normalizeShortTitleReview({
        verdict: 'approve',
        scores: allScores,
        checks: { ...goodChecks, distinctFromOtherShorts: false },
      }).approved,
    ).toBe(false)
  })

  it('valida descrições curtas de Shorts exigindo CTA para o clipe completo e barrando clichês e repetição', () => {
    expect(
      validateShortDescription(
        'Yrsa Hald shares a piece of Finish the Song. Listen to this excerpt now.',
        { songName: 'Finish the Song', artistName: 'Yrsa Hald' },
      ).join(' '),
    ).toMatch(/genérica/i)

    expect(
      validateShortDescription(
        'Bleeding palms on the oar and a 69-year-old voice refusing to let the boat drift back.',
        { songName: 'Finish the Song', artistName: 'Yrsa Hald' },
      ).join(' '),
    ).toMatch(/videoclipe completo/i)

    expect(
      validateShortDescription(
        'Rowing oar rowing oar rowing oar rowing oar! Watch the full music video on the channel.',
        { songName: 'Finish the Song', artistName: 'Yrsa Hald' },
      ).join(' '),
    ).toMatch(/Repete excessivamente/i)

    expect(
      validateShortDescription(
        'When the crew wants to drop the oars, Yrsa Hald answers with the drum and one more pull. Watch the full music video “Finish the Song” on the channel.',
        {
          title: 'Your Palms Are Bleeding — Hold the Oar',
          songName: 'Finish the Song',
          artistName: 'Yrsa Hald',
          fullVideoTitle: 'Shut Up and Row! | Yrsa Hald – Viking Rowing Anthem',
        },
      ),
    ).toEqual([])
  })

  it('higieniza hashtags removendo spam (#fyp, #viral, #newmusic) e mantendo relevância', () => {
    const tags = curateShortHashtags(
      ['#fyp', '#viral', '#NewMusic', 'VikingFolk', 'YrsaHald', '#shorts', '#SHORTS', 'Tagelharpa'],
      { songName: 'Finish the Song', artistName: 'Yrsa Hald', genre: 'Nordic Folk' },
    )
    expect(tags).toEqual(['VikingFolk', 'YrsaHald', 'Shorts', 'Tagelharpa'])
  })

  it('gera consultas de Shorts musicais sem vazar nome da música nem do artista', () => {
    const queries = safeShortsSearchQueries(
      ['Finish the Song Yrsa Hald shorts', 'viking folk rowing chant shorts'],
      {
        genre: 'Nordic Folk',
        subgenre: 'Viking Folk',
        searchTerms: ['nordic chant', 'viking rowing song'],
        comparableArtists: ['Wardruna'],
      },
      { songName: 'Finish the Song', artistName: 'Yrsa Hald', language: 'en' },
    )
    expect(queries.length).toBeGreaterThanOrEqual(4)
    expect(queries.some((q) => mentions(q, 'Finish the Song') || mentions(q, 'Yrsa Hald'))).toBe(false)
    expect(queries.some((q) => /shorts/i.test(q))).toBe(true)
  })
})
