import { getDb, requestDatabasePersistSoon } from '../db/database'
import { channelRepository } from './channelRepository'
import { normalizeChannelLinks, type ChannelLink } from '../../shared/releasePackage'

const KEY = 'channel_links:v1:'
export const channelLinksRepository = {
  get(channelId: string | null | undefined): ChannelLink[] {
    if (!channelId) return []
    const row = getDb().prepare('SELECT value FROM app_settings WHERE key = ?').get(KEY + channelId) as { value: string } | undefined
    try { return row ? normalizeChannelLinks(JSON.parse(row.value)) : [] } catch { return [] }
  },
  save(channelId: string, input: unknown): ChannelLink[] {
    if (!channelRepository.get(channelId)) throw new Error('Cantor não encontrado.')
    const links = normalizeChannelLinks(input)
    getDb().prepare('INSERT INTO app_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(KEY + channelId, JSON.stringify(links))
    if (!requestDatabasePersistSoon()) getDb().persist()
    return links
  },
}
