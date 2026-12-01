import { describe, expect, it } from 'vitest'
import { buildLtxVocalPromptVariants, describeVocalTimeline } from './ltxVocalPromptExperiment'

const current =
  "IDENTITY LOCK: Daniel de Jesus, long wavy hair, full beard. Inside the atelier, Daniel's lips articulate naturally with gentle inhalations, serene eyes."

describe('Experimento de prompt vocal LTX-2.5 (fora da produção)', () => {
  it('A mantém o prompt atual intacto; B e C preservam a trava de identidade no início', () => {
    const v = buildLtxVocalPromptVariants({
      currentPrompt: current,
      deliveryKind: 'singing',
      vocalIntervals: [
        { startSec: 0.3, endSec: 2.4 },
        { startSec: 3.1, endSec: 6.5 },
      ],
      sceneDurationSec: 6.6,
      lyricExcerpt: 'Se me faltou um abraço, o Teu foi maior,',
    })
    expect(v.map((x) => x.id)).toEqual(['A_current', 'B_performance_specialized', 'C_specialized_with_lyrics'])
    expect(v[0]!.prompt).toBe(current)
    for (const x of v.slice(1)) {
      expect(x.prompt.startsWith('IDENTITY LOCK')).toBe(true)
      expect(x.prompt).not.toMatch(/lips articulate naturally/)
      expect(x.prompt).toMatch(/0\.3s–2\.4s, 3\.1s–6\.5s/)
      expect(x.prompt).toMatch(/vocal rests at 0\.0s–0\.3s|2\.4s–3\.1s/)
    }
    expect(v[1]!.prompt).not.toMatch(/abraço/)
    expect(v[2]!.prompt).toMatch(/The words he sings are: Se me faltou um abraço, o Teu foi maior,/)
  })

  it('instrumental nunca recebe letra nem instrução de canto', () => {
    const v = buildLtxVocalPromptVariants({
      currentPrompt: 'Drummer at the kit.',
      deliveryKind: 'instrumental',
      vocalIntervals: [],
      sceneDurationSec: 5,
      lyricExcerpt: 'qualquer letra',
    })
    expect(v.map((x) => x.id)).toEqual(['A_current', 'B_performance_specialized'])
    expect(v[1]!.prompt).toMatch(/mouth closed/)
    expect(v[1]!.prompt).not.toMatch(/qualquer letra/)
  })

  it('dueto define quem canta e quem fica em repouso', () => {
    const v = buildLtxVocalPromptVariants({
      currentPrompt: 'Two singers.',
      deliveryKind: 'duet',
      vocalIntervals: [{ startSec: 0, endSec: 4 }],
      sceneDurationSec: 4,
      leadPerformerName: 'Daniel',
      partnerPerformerName: 'Ana',
    })
    expect(v[1]!.prompt).toMatch(/Daniel is the one singing/)
    expect(v[1]!.prompt).toMatch(/Ana listens with lips closed/)
  })

  it('linha do tempo lista pausas reais entre frases', () => {
    expect(describeVocalTimeline([{ startSec: 1, endSec: 2 }], 4)).toEqual({ phrases: '1.0s–2.0s', pauses: '0.0s–1.0s, 2.0s–4.0s' })
  })
})
