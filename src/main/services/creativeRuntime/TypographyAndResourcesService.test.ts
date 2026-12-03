import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CreativeRuntimeService } from './CreativeRuntimeService'
import {
  assertNoPrivateDataLeakInExternalQuery,
  TypographyAndResourcesService,
} from './TypographyAndResourcesService'

const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('Fase 6 — Tipografia Isolada (Google Fonts SIL OFL), LUTs/Texturas e Privacidade Externa', () => {
  it('escolhe fontes alinhadas ao estilo musical e evita repetição de famílias recentes', () => {
    const svc = new TypographyAndResourcesService()
    const first = svc.recommendTypographyForSong({
      musicalStyle: 'gospel',
      emotionalMood: 'intimista poetico',
    })
    const second = svc.recommendTypographyForSong({
      musicalStyle: 'gospel',
      emotionalMood: 'intimista poetico',
      recentlyUsedFamilies: [first.primary.family],
    })
    expect(first.primary.family).not.toBe(second.primary.family)

    const rock = svc.recommendTypographyForSong({
      musicalStyle: 'rock',
      emotionalMood: 'explosivo palco impacto',
    })
    expect(rock.primary.category).toBe('condensed_impact')
  })

  it('prepara fontes isoladamente sem modificar o Windows e registra LUT .cube licenciada bloqueando CC-BY-NC', async () => {
    const runtimeHome = makeTempDir('atlas-phase6-rt-')
    const runtime = new CreativeRuntimeService({ runtimeHomeOverride: runtimeHome })
    const svc = new TypographyAndResourcesService(runtime)

    // Prepara Instrument Serif a partir do mirror local (0 rede)
    const prepared = await svc.prepareFontIsolated({
      fontId: 'instrument-serif-regular',
      runtimeHomeOverride: runtimeHome,
      allowNetworkDownload: false,
    })
    expect(prepared.installedGloballyInOs).toBe(false)
    expect(fs.existsSync(prepared.filePath)).toBe(true)
    expect(prepared.filePath.startsWith(runtimeHome)).toBe(true)
    expect(prepared.license).toBe('SIL OFL 1.1')

    // Registra LUT .cube válida com licença CC0
    const lutSrc = path.join(makeTempDir('atlas-phase6-lut-'), 'warm-cinema.cube')
    fs.writeFileSync(
      lutSrc,
      'TITLE "Warm Cinema"\nLUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1\n',
      'utf8',
    )
    const lutRec = svc.registerLicensedGraphicResource({
      kind: 'lut_cube',
      name: 'Warm Cinema',
      sourceFilePath: lutSrc,
      origin: 'https://atlas.local/luts',
      author: 'Atlas Color Lab',
      license: 'CC0',
      runtimeHomeOverride: runtimeHome,
    })
    expect(fs.existsSync(lutRec.filePath)).toBe(true)
    expect(lutRec.commercialUseAllowed).toBe(true)

    // Bloqueia licença CC-BY-NC
    expect(() =>
      svc.registerLicensedGraphicResource({
        kind: 'lut_cube',
        name: 'NC Lut',
        sourceFilePath: lutSrc,
        origin: 'https://example.com/nc',
        author: 'Someone',
        license: 'CC-BY-NC-4.0',
        runtimeHomeOverride: runtimeHome,
      }),
    ).toThrow(/RESOURCE_LICENSE_BLOCKED/)
  })

  it('bloqueia vazamento de caminhos privados, arquivos de áudio ou credenciais em consultas externas', () => {
    expect(assertNoPrivateDataLeakInExternalQuery('old wooden farmhouse sunset mist').safe).toBe(true)
    expect(assertNoPrivateDataLeakInExternalQuery('C:\\Users\\Mathias\\musica_inedita.wav').safe).toBe(false)
    expect(assertNoPrivateDataLeakInExternalQuery('email usuario@dominio.com').safe).toBe(false)
  })
})
