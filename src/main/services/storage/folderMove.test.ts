import { beforeAll, describe, expect, it } from 'vitest'
import { getDb, initDatabase } from '../../db/database'
import { rewriteStoredPaths } from './folderMove'

beforeAll(async () => { await initDatabase(process.env.ATLAS_WORKSPACE_ROOT!) })

describe('caminhos guardados depois de mover a pasta', () => {
  it('atualiza caminhos do Windows em texto, JSON, JSON dentro de JSON, barras normais e URL', () => {
    const from = String.raw`D:\Canais Youtube\STONEHOUND\Don't Take (Mood)`, to = String.raw`D:\Canais Youtube\STONEHOUND\Prontos\Don't Take (Mood)`
    const forms = (root: string) => [
      root, `${root}\\Exportação\\a.mp4`, JSON.stringify({ p: `${root}\\a.mp4`, r: root }), JSON.stringify({ inner: JSON.stringify({ p: `${root}\\a.mp4` }) }),
      `${root.replace(/\\/g, '/')}/a.mp4`, `atlas-media://local/?p=${encodeURIComponent(`${root}\\a.mp4`)}&v=1`,
    ]
    const untouched = [`${from} (2)\\a.mp4`, `${from}2`, 'Don\'t Take (Mood)']
    const db = getDb(), save = db.prepare('INSERT OR REPLACE INTO app_settings(key, value) VALUES (?, ?)')
    const values = [...forms(from), `${from[0]!.toLowerCase()}${from.slice(1)}\\b.mp4`, ...untouched]
    values.forEach((value, i) => save.run(`move:${i}`, value))
    rewriteStoredPaths([{ from, to }])
    const read = values.map((_, i) => db.prepare('SELECT value FROM app_settings WHERE key = ?').get(`move:${i}`)!.value)
    expect(read).toEqual([...forms(to), `${to}\\b.mp4`, ...untouched])
  })
})
