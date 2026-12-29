import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { lookQualityIssues, looksFromOtherPreviews, sameLook } from './previewLooks'

describe('previewLooks — isolamento por artista, DNA visual e guarda anti-genérico/anti-caricatura', () => {
  it('isola looks por artista: clipes de outros cantores nunca poluem nem bloqueiam o cantor atual', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-looks-'))
    const own = path.join(root, 'atual')
    fs.mkdirSync(own)
    const addClip = (id: string, channelId: string, channelName: string, wardrobeSinger: string) => {
      const dir = path.join(root, id)
      fs.mkdirSync(dir)
      fs.writeFileSync(
        path.join(dir, 'plan.json'),
        JSON.stringify({
          id,
          name: id,
          channelName,
          sourceChannelId: channelId,
          updatedAt: '2026-12-28T20:00:00.000Z',
          references: [],
          automation: { config: { concept: { wardrobeSinger } }, references: [] },
        }),
      )
    }

    addClip('yrsa-1', 'ch-yrsa', 'Yrsa Hald', 'Sobretudo de lã cinza-tempestade com fecho de prata envelhecida e botas de couro preto')
    addClip('daniel-1', 'ch-daniel', 'Daniel de Jesus', 'Camisa de linho rústico areia, calça sarja verde-oliva e tênis de lona crua')
    addClip('stone-1', 'ch-stone', 'STONEHOUND', 'Jaqueta de camurça vinho envelhecida, camiseta preta e jeans carvão')
    addClip('maggie-1', 'ch-maggie', 'Maggie Holloway', 'Jaqueta bomber cobre-bronze, calça flare de veludo azul-petróleo e botas caramelo')

    const yrsaLooks = looksFromOtherPreviews(own, ['ch-yrsa'])
    expect(yrsaLooks.map((l) => l.clip)).toEqual(['yrsa-1'])
    expect(yrsaLooks.every((l) => l.sameArtist)).toBe(true)

    const stoneLooks = looksFromOtherPreviews(own, ['ch-stone'])
    expect(stoneLooks.map((l) => l.clip)).toEqual(['stone-1'])

    // Sem canal informado não despeja looks de terceiros
    expect(looksFromOtherPreviews(own, [null, undefined])).toEqual([])
  })

  it('preserva o DNA visual escuro/neutro do artista quando muda a peça protagonista ou o material, mas barra clones reais', () => {
    const yrsaOfficial =
      'Xale longo de lã cinza-carvão com bordados nórdicos sobre vestido longo preto de linho rústico, cinto de prata envelhecida e botas de couro preto'
    const yrsaNewCoat =
      'Sobretudo assimétrico de lã feltro cinza-tempestade com gola alta estruturada e fecho de prata oxidada, túnica de linho preto rústico, cinto largo de couro trançado e botas pesadas de couro marrom-escuro'
    const yrsaVelvet =
      'Casaco longo de veludo preto desgastado com costura artesanal nos ombros, blusa de linho cinza-fumaça e botas de couro preto'

    // Peça protagonista/silhueta nova dentro do mesmo universo escuro: PERMITIDO
    expect(sameLook(yrsaNewCoat, yrsaOfficial)).toBe(false)
    expect(sameLook(yrsaVelvet, yrsaOfficial)).toBe(false)
    expect(sameLook(yrsaVelvet, yrsaNewCoat)).toBe(false)

    // Clonar a mesma peça protagonista + cor + material: RECUSADO
    const blackLeatherA = 'Jaqueta de couro preto desgastado com zíperes assimétricos, camiseta carvão, jeans preto e botas pretas'
    const blackLeatherB = 'Jaqueta preta de couro envelhecido com lapela, camiseta cinza-grafite, calça preta e coturno preto'
    expect(sameLook(blackLeatherA, blackLeatherB)).toBe(true)

    // Peça de destaque em cor não-neutra repetida: RECUSADO
    const burgundyA = 'Jaqueta de camurça vinho envelhecida, camiseta preta e botas marrons'
    const burgundyB = 'Jaqueta vinho de veludo fosco, camisa crua e calça grafite'
    expect(sameLook(burgundyA, burgundyB)).toBe(true)
  })

  it('na banda, evita falso positivo quando o primeiro músico usa peça escura, mas barra cópia do conjunto inteiro', () => {
    const bandA =
      'Eirik veste colete de couro preto sobre túnica de linho carvão e coturnos gastos. Liv usa casaco longo de lã vinho com bordados em bronze e botas pretas. Harald usa sobretudo de feltro cinza-ardósia e cinto largo. Astrid veste jaqueta de camurça ferrugem sobre regata preta.'
    const bandB =
      'Eirik usa jaqueta sem mangas de lona encerada preta sobre camiseta cinza-chumbo e botas pesadas. Liv veste capa curta de veludo verde-musgo sobre vestido de linho preto. Harald usa túnica de sarja marrom-tabaco com colete de lã crua. Astrid veste blazer rasgado de veludo azul-petróleo sobre top escuro.'
    const bandClone =
      'Eirik veste colete de couro preto sobre túnica de linho carvão e coturnos pretos. Liv usa casaco longo de lã vinho com bordados de bronze e botas pretas. Harald usa sobretudo de feltro cinza-ardósia com cinto. Astrid veste jaqueta de camurça ferrugem sobre regata preta.'

    expect(sameLook(bandA, bandB, 'band')).toBe(false)
    expect(sameLook(bandA, bandClone, 'band')).toBe(true)
  })

  it('reprova looks genéricos preguiçosos e looks caricatos/ridículos fora do perfil oficial', () => {
    // Genérico preguiçoso
    expect(lookQualityIssues({ singer: 'Camiseta preta básica e calça jeans com tênis' })).not.toEqual([])
    expect(lookQualityIssues({ singer: 'Look básico casual com camisa branca e jeans' })).not.toEqual([])

    // Os casos reais ridículos vistos em Yrsa Hald, STONEHOUND e Maggie Holloway
    expect(
      lookQualityIssues({
        singer: 'Blusa estruturada de faille de seda amarelo-açafrão, calça azul-cobalto de piquê e alfinete de esmalte azul-água no ombro',
      }),
    ).not.toEqual([])
    expect(
      lookQualityIssues({
        singer: 'Saia lápis de neoprene fosco lilás-pálido, body cinza-pérola e sapatilhas de verniz lilás',
      }),
    ).not.toEqual([])
    expect(
      lookQualityIssues({
        singer: 'Vestido-casulo de mikado de seda rosa-talco e anel largo de porcelana verde-garrafa',
      }),
    ).not.toEqual([])
    expect(
      lookQualityIssues({
        singer: 'Macacão de alfaiataria em crepe de viscose amarelo-mimosa, derby de verniz verde-pinho e broche oval de cerâmica branca',
      }),
    ).not.toEqual([])
    expect(
      lookQualityIssues({
        singer: 'Blusa de faille de seda azul-cobalto, calça cinza-alumínio e anel largo de vidro azul translúcido',
      }),
    ).not.toEqual([])
    expect(
      lookQualityIssues({
        singer: 'Sobretudo de lã cinza-tempestade com fecho de prata oxidada e botas de couro preto',
        band: 'Eirik usa jardineira verde-jade de lona encerada e tênis de quadra brancos. Astrid usa vestido midi laranja de sinalização.',
      }),
    ).not.toEqual([])

    // Se o próprio perfil oficial já usar aquela estética editorial, não bloqueia
    expect(
      lookQualityIssues({
        singer: 'Vestido estruturado de neoprene preto com botas de couro',
        official: { singer: 'Jaqueta de neoprene grafite e calça preta' },
      }),
    ).toEqual([])

    // Looks fodas, autorais e fiéis ao artista passam limpos
    expect(
      lookQualityIssues({
        singer:
          'Sobretudo assimétrico de lã feltro cinza-tempestade com gola alta estruturada e fecho de prata oxidada, sobre túnica de linho preto rústico, cinto largo de couro trançado e botas pesadas de couro escuro gasto',
        band:
          'Eirik veste colete de couro preto envelhecido com ferragens de bronze sobre camisa de linho sem mangas. Liv usa manto curto de veludo vinho sobre vestido escuro. Astrid veste jaqueta cropped de camurça carvão com mangas arregaçadas.',
      }),
    ).toEqual([])
  })
})
