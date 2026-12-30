import { getDb, requestDatabasePersistSoon } from '../../db/database'

export function readEditorSetting(key: string): string | null {
  return (getDb().prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as { value: string } | undefined)?.value ?? null
}

export function saveEditorSetting(key: string, value: string): void {
  getDb().prepare('INSERT INTO app_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, value)
  if (!requestDatabasePersistSoon()) getDb().persist()
}
