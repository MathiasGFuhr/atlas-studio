import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'

interface BuildPalco {
  compilar: (opcoes: { versao: string; pastaDoApp?: string; saida?: string }) => string
  novidades: (versao: string, pasta?: string) => string[]
  shaders: () => string
}

const raiz = path.resolve(__dirname, '../../../..')
const { compilar, novidades, shaders } = createRequire(import.meta.url)(
  path.join(raiz, 'scripts/installer/build-palco.cjs'),
) as BuildPalco
const temporaria = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-palco-'))
const workflow = (versao: string, corpo: string): void =>
  fs.writeFileSync(path.join(temporaria, `release-atlas-${versao}.yml`), `run: gh api -F draft=true -f 'body=${corpo}' --jq '.id'\n`)

afterAll(() => fs.rmSync(temporaria, { recursive: true, force: true }))

describe('palco do instalador', () => {
  it('transforma as notas da versão em créditos, sem o prefixo técnico', () => {
    workflow('9.0.1', 'Atlas Studio 9.0.1 sobre a base oficial 9.0.0: a linha fica onde você clica. É mais rápido no RTX 3.5 e no notebook. O editor abre d\'\'uma vez.')
    expect(novidades('9.0.1', temporaria)).toEqual([
      'A linha fica onde você clica.',
      'É mais rápido no RTX 3.5 e no notebook.',
      "O editor abre d'uma vez.",
    ])
  })

  it('segue sem créditos quando não há notas ou elas ainda não foram escritas', () => {
    workflow('9.0.2', 'PREENCHER')
    expect(novidades('9.0.2', temporaria)).toEqual([])
    expect(novidades('0.0.0', temporaria)).toEqual([])
  })

  it('converte os shaders do Mergulho para OpenGL de mesa', () => {
    const texto = shaders()
    for (const nome of ['CAMPO_VS', 'FIELD_FS', 'PART_VS', 'POST_FS', 'JUNTA_FS', 'FOLHA_FS']) expect(texto).toContain(`=== ${nome}\n`)
    expect(texto).not.toContain('300 es')
    expect(texto).not.toMatch(/precision highp/)
  })

  it('o instalador embute o palco e volta ao assistente quando ele falha', () => {
    const nsh = fs.readFileSync(path.join(raiz, 'build/installer.nsh'), 'utf8')
    expect(nsh).toContain('build-runtime\\palco\\AtlasPalco.exe')
    expect(nsh).toContain('${ifNot} ${Silent}')
    expect(nsh).toContain('!insertmacro atlasAvisarPalco "pronto"')
    expect(fs.readFileSync(path.join(raiz, 'scripts/after-pack-bundled-runtimes.cjs'), 'utf8')).toContain('build-palco.cjs')
  })

  it.runIf(process.platform === 'win32')('compila com o compilador do Windows com nome e recursos embutidos', () => {
    const saida = path.join(temporaria, 'saida')
    const exe = compilar({ versao: '0.0.0', saida })
    expect(fs.statSync(exe).size).toBeGreaterThan(5_000_000)
    expect(fs.readFileSync(path.join(saida, 'dados.txt'), 'utf8')).toMatch(/^tamanho=\d+$/)
    expect(execFileSync('powershell.exe', ['-NoProfile', '-Command', `(Get-Item '${exe}').VersionInfo.ProductName`], { encoding: 'utf8' }).trim()).toBe('Atlas Studio')
  }, 60_000)
})
