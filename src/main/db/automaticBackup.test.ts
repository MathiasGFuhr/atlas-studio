import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AutomaticBackupService } from './automaticBackup'

describe('backup automático do banco', () => {
  let dir = ''
  let source = ''
  let now = Date.now()
  const service = () => new AutomaticBackupService({ source: () => source, enabled: () => true, now: () => now })

  beforeEach(() => {
    now = Date.now()
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-bkp-'))
    source = path.join(dir, 'atlas-studio.db')
    const db = new DatabaseSync(source)
    db.exec(`CREATE TABLE projects(id TEXT, name TEXT); INSERT INTO projects VALUES('1','Meu clipe');
      CREATE TABLE settings(key TEXT, value TEXT); INSERT INTO settings VALUES('comfyRunpodApiKeyEnc','segredo-abc'),('comfyBatchAuth:1','segredo-abc'),('comfyConfig','{}'),('ai_models_groq_key_enc','segredo-abc'),('ai_models_cloudflare_key_enc','segredo-abc'),('ai_models_service_master_enc','segredo-abc');
      CREATE TABLE app_settings(key TEXT, value TEXT); INSERT INTO app_settings VALUES('finance.ledger','{"revenues":[1500]}');
      CREATE TABLE flow_commands(id TEXT, payload_json TEXT)`)
    db.prepare('INSERT INTO flow_commands VALUES(?,?)').run('c', JSON.stringify({ prompt: 'palco', list: [{ previewDataUrl: `data:image/png;base64,${'A'.repeat(900_000)}` }] }))
    db.close()
  })
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

  it('gera um zip pequeno que o Windows extrai, sem chaves e sem mexer no banco em uso', async () => {
    const original = fs.readFileSync(source)
    const status = await service().run()
    expect(status).toMatchObject({ count: 1, error: null, running: false })
    expect(fs.readFileSync(source).equals(original)).toBe(true)
    const zip = path.join(status.folder, fs.readdirSync(status.folder)[0]!)
    expect(fs.readdirSync(status.folder)).toHaveLength(1)
    const out = path.join(dir, 'extraido')
    fs.mkdirSync(out)
    if (process.platform === 'win32') {
      // Extrator do próprio Windows (.NET), sem módulos: o PowerShell 7 pode sombrear o Expand-Archive.
      execFileSync('powershell', ['-NoProfile', '-Command', `$ErrorActionPreference='Stop'; [void][Reflection.Assembly]::LoadWithPartialName('System.IO.Compression.FileSystem'); [IO.Compression.ZipFile]::ExtractToDirectory('${zip}','${out}')`])
    }
    else execFileSync('unzip', [zip, '-d', out])
    expect(fs.readFileSync(path.join(out, 'LEIA-ME.txt'), 'utf8')).toContain('Como voltar')
    const file = path.join(out, 'atlas-studio.db')
    expect(fs.statSync(file).size).toBeLessThan(100_000)
    expect(fs.readFileSync(file).includes('segredo-abc')).toBe(false)
    const db = new DatabaseSync(file, { readOnly: true })
    expect(db.prepare('SELECT name FROM projects').get()).toMatchObject({ name: 'Meu clipe' })
    expect(db.prepare('SELECT key FROM settings').all()).toHaveLength(1)
    expect(db.prepare("SELECT value FROM app_settings WHERE key = 'finance.ledger'").get()).toMatchObject({ value: '{"revenues":[1500]}' })
    expect(JSON.parse((db.prepare('SELECT payload_json AS p FROM flow_commands').get() as { p: string }).p)).toEqual({ prompt: 'palco', list: [{ previewDataUrl: '' }] })
    db.close()
  }, 30_000)

  it('só copia de novo depois de 3 dias e guarda as 3 últimas', async () => {
    const backup = service()
    expect(await backup.runIfDue()).toBe(true)
    expect(await backup.runIfDue()).toBe(false)
    now += 3 * 24 * 60 * 60_000 + 60_000
    const folder = backup.status().folder
    for (const day of [1, 2, 3, 4]) {
      const old = path.join(folder, `Atlas-backup-2026-01-0${day}.zip`)
      fs.writeFileSync(old, 'x')
      fs.utimesSync(old, day, day)
    }
    await new Promise((resolve) => setTimeout(resolve, 1100))
    expect(await backup.runIfDue()).toBe(true)
    expect(backup.status().count).toBe(3)
  }, 30_000)

  it('mostra o motivo quando falha e não deixa arquivo pela metade', async () => {
    fs.writeFileSync(source, 'isto não é um banco')
    const backup = service()
    await expect(backup.run()).rejects.toThrow()
    expect(backup.status().error).toBeTruthy()
    expect(fs.readdirSync(backup.status().folder)).toEqual([])
  })
})
