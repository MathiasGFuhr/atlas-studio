import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { backupPathFor, hasDurableJson, readJsonDurable, tryReadJsonDurable, writeJsonDurable, writeJsonFsync } from './durableJson'

const tempDirs: string[] = []
function makeDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-durable-json-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('gravação durável e recuperação automática de JSON do Atlas Preview', () => {
  it('cria cópia .bak na primeira gravação e preserva a revisão válida anterior nas seguintes', () => {
    const file = path.join(makeDir(), 'plan.json')
    writeJsonDurable(file, { revision: 1, title: 'A' })
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ revision: 1, title: 'A' })
    expect(JSON.parse(fs.readFileSync(backupPathFor(file), 'utf8'))).toEqual({ revision: 1, title: 'A' })

    writeJsonDurable(file, { revision: 2, title: 'B' })
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ revision: 2, title: 'B' })
    expect(JSON.parse(fs.readFileSync(backupPathFor(file), 'utf8'))).toEqual({ revision: 1, title: 'A' })
    expect(fs.readdirSync(path.dirname(file)).filter((n) => n.endsWith('.tmp'))).toEqual([])
  })

  it('recupera automaticamente do .bak e restaura o arquivo principal quando ele fica preenchido com bytes nulos', () => {
    const file = path.join(makeDir(), 'plan.json')
    writeJsonDurable(file, { id: 'm1', revision: 12 })
    writeJsonDurable(file, { id: 'm1', revision: 13 })

    // Simula queda repentina no NTFS: arquivo do tamanho normal preenchido com 0x00
    fs.writeFileSync(file, Buffer.alloc(352_070, 0))

    const recovered = readJsonDurable<{ id: string; revision: number }>(file)
    expect(recovered).toEqual({ id: 'm1', revision: 12 })
    // O arquivo principal foi regravado saudável no disco
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ id: 'm1', revision: 12 })
  })

  it('recupera do .bak quando o arquivo principal está truncado, ausente ou falha na validação de contrato', () => {
    const dir = makeDir()
    const file = path.join(dir, 'state.json')
    const valid = (v: unknown): v is { previewId: string; scenes: unknown[] } =>
      Boolean(v && typeof v === 'object' && (v as { previewId?: unknown }).previewId === 'p1' && Array.isArray((v as { scenes?: unknown }).scenes))

    writeJsonDurable(file, { previewId: 'p1', scenes: [{ id: 's1' }] })

    // Truncado
    fs.writeFileSync(file, '{"previewId":"p1","scenes":[', 'utf8')
    expect(readJsonDurable(file, valid)).toEqual({ previewId: 'p1', scenes: [{ id: 's1' }] })

    // Contrato inválido no principal
    fs.writeFileSync(file, JSON.stringify({ previewId: 'outro', scenes: null }), 'utf8')
    expect(readJsonDurable(file, valid)).toEqual({ previewId: 'p1', scenes: [{ id: 's1' }] })

    // Principal ausente, apenas .bak presente
    fs.unlinkSync(file)
    expect(hasDurableJson(file)).toBe(true)
    expect(readJsonDurable(file, valid)).toEqual({ previewId: 'p1', scenes: [{ id: 's1' }] })
    expect(fs.existsSync(file)).toBe(true)
  })

  it('nunca sobrescreve um .bak saudável ao gravar sobre um arquivo principal corrompido', () => {
    const file = path.join(makeDir(), 'plan.json')
    writeJsonDurable(file, { revision: 5 })
    fs.writeFileSync(file, Buffer.alloc(1024, 0))

    writeJsonDurable(file, { revision: 6 })
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ revision: 6 })
    expect(JSON.parse(fs.readFileSync(backupPathFor(file), 'utf8'))).toEqual({ revision: 5 })
  })

  it('preserva ENOENT quando não existe nem principal nem .bak e devolve null em tryReadJsonDurable', () => {
    const file = path.join(makeDir(), 'inexistente.json')
    expect(hasDurableJson(file)).toBe(false)
    expect(() => readJsonDurable(file)).toThrow(/ENOENT/)
    expect(tryReadJsonDurable(file)).toBeNull()
  })

  it('writeJsonFsync grava JSON sem deixar arquivos .tmp nem criar .bak', () => {
    const dir = makeDir()
    const file = path.join(dir, 'manifest.json')
    writeJsonFsync(file, { ok: true })
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ ok: true })
    expect(fs.existsSync(backupPathFor(file))).toBe(false)
    expect(fs.readdirSync(dir)).toEqual(['manifest.json'])
  })
})
