import { describe, expect, it } from 'vitest'
import {
  collectSoloBandMemberNames,
  matchBandMemberNames,
  soloBandMemberName,
  textMentionsBandMember,
} from './bandLookPlanning'

const members = ['Rodrigo Lima', 'Caio Moreira', 'Felipe Rocha', 'Lucas Ribeiro', 'Marcelo Alves']

describe('planejamento dos looks da banda', () => {
  it('reconhece o integrante pelo nome completo, sem acento ou pelo primeiro nome único', () => {
    expect(textMentionsBandMember('Felipe Rocha (baixo)', 'Felipe Rocha', members)).toBe(true)
    expect(textMentionsBandMember('felipe', 'Felipe Rocha', members)).toBe(true)
    expect(textMentionsBandMember('Márcelo Álves', 'Marcelo Alves', members)).toBe(true)
    expect(textMentionsBandMember('Daniel de Jesus', 'Felipe Rocha', members)).toBe(false)
    expect(matchBandMemberNames(['Daniel de Jesus', 'Caio', 'Lucas Ribeiro'], members)).toEqual([
      'Caio Moreira',
      'Lucas Ribeiro',
    ])
  })

  it('só considera "sozinho" quando há exatamente um integrante e nenhuma menção à banda como grupo', () => {
    expect(soloBandMemberName(['Felipe Rocha'], members)).toBe('Felipe Rocha')
    // O cantor junto não impede: continua sendo um único integrante da banda.
    expect(soloBandMemberName(['Daniel de Jesus', 'Marcelo Alves'], members)).toBe('Marcelo Alves')
    expect(soloBandMemberName(['Felipe Rocha', 'Lucas Ribeiro'], members)).toBeNull()
    expect(soloBandMemberName(['Banda Oficial', 'Felipe Rocha'], members)).toBeNull()
    expect(soloBandMemberName(['Daniel de Jesus'], members)).toBeNull()
    expect(soloBandMemberName(['Felipe Rocha'], [])).toBeNull()
  })

  it('lista só quem aparece sozinho em alguma performance', () => {
    const solo = collectSoloBandMemberNames(
      [
        { participants: ['Daniel de Jesus'] },
        { participants: ['Daniel de Jesus', 'Banda'] },
        { participants: ['Caio Moreira'] },
        { participants: ['Felipe Rocha', 'Lucas Ribeiro'] },
        { participants: ['Caio Moreira'] },
        { participants: null },
      ],
      members,
    )
    expect([...solo]).toEqual(['Caio Moreira'])
  })
})
