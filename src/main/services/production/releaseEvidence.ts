import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { getDb, requestDatabasePersistSoon } from '../../db/database'
import { channelRepository } from '../../repositories/channelRepository'
import { musicRepository } from '../../repositories/musicRepository'
import { getPreviewProjectDir, listPreviewSources, readPreviewPlan } from '../atlasPreview/AtlasPreviewService'
import type { Project } from '../../../shared/types'
import type { ReleaseTexts } from '../../../shared/releasePackage'
import { foldText, type ReleaseLearning, type ReleaseLyrics, type ReleaseSongEvidence } from '../../../shared/releaseStrategy'

/** Uma transcrição quase vazia não sustenta narrativa nenhuma. */
const MIN_LYRICS_WORDS = 12
const CACHE_MS = 60_000
const attempt = <T>(task: () => T, fallback: T): T => { try { return task() } catch { return fallback } }
const text = (value: unknown, max = 900): string => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : ''
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const records = (value: unknown): Array<Record<string, unknown>> => Array.isArray(value) ? value.map(record) : []
const parse = (raw: unknown): unknown => attempt(() => typeof raw === 'string' && raw ? JSON.parse(raw) as unknown : null, null)
const rows = (sql: string, ...params: string[]): Array<Record<string, unknown>> => attempt(() => getDb().prepare(sql).all(...params) as Array<Record<string, unknown>>, [])
const joinLines = (lines: readonly unknown[]): string => lines.map(line => text(line, 500)).filter(Boolean).join('\n')

type LyricsFind = ReleaseLyrics & { language: string | null }
function previewsOf(projectId: string) {
  return attempt(() => listPreviewSources(projectId), []).flatMap(source => attempt(() => [readPreviewPlan(source.id)], []))
}
/** Trechos transcritos ao exportar a música: "01 - Trecho 1.srt", na ordem. */
function folderLyrics(folder: string | null): string {
  if (!folder) return ''
  const names = attempt(() => fs.readdirSync(folder), [])
  const read = (name: string) => attempt(() => { const file = path.join(folder, name); return fs.statSync(file).size < 200_000 ? fs.readFileSync(file, 'utf8') : '' }, '')
  const plain = (raw: string) => joinLines(raw.replace(/^\uFEFF/, '').split(/\r?\n/).filter(line => !/^\s*\d+\s*$/.test(line) && !line.includes('-->')).map(line => line.replace(/^\s*(?:\[\d+:\d+(?:[.:]\d+)?\]\s*)+/, '')))
  const whole = names.find(name => /^(?:letra|lyrics?)\b.*\.(?:txt|lrc|srt|md)$/i.test(name)) ?? names.find(name => /\.lrc$/i.test(name))
  if (whole) return plain(read(whole))
  return names.filter(name => /\btrecho \d+\.srt$/i.test(name)).sort((a, b) => a.localeCompare(b, 'pt', { numeric: true })).map(name => plain(read(name))).filter(Boolean).join('\n')
}
/**
 * A letra, da fonte mais confiável para a menos. Só a cadastrada é publicada na descrição;
 * as demais servem para a IA entender a música.
 */
export function findReleaseLyrics(project: Project): LyricsFind | null {
  if (project.songLyrics?.trim()) return { text: project.songLyrics.trim(), origin: 'official', source: 'letra cadastrada no projeto', language: null }
  const usable = (value: string) => foldText(value).split(' ').length >= MIN_LYRICS_WORDS
  const tracks = attempt(() => musicRepository.list({ projectId: project.id }), [])
  const sources: Array<() => LyricsFind | null> = [
    () => {
      const run = rows(`SELECT official_lyrics, language FROM ai_studio_runs WHERE (project_id = ? OR track_id IN (SELECT id FROM music_tracks WHERE project_id = ?)) AND TRIM(COALESCE(official_lyrics,'')) <> '' ORDER BY updated_at DESC LIMIT 1`, project.id, project.id)[0]
      return run ? { text: String(run.official_lyrics).trim(), origin: 'official', source: 'letra usada na produção do videoclipe', language: text(run.language, 20) || null } : null
    },
    () => {
      const track = tracks.find(t => t.captions?.length)
      return track ? { text: joinLines(track.captions.map(c => c.text)), origin: 'transcribed', source: 'legendas da faixa', language: track.captionsLanguage ?? null } : null
    },
    () => {
      const report = record(parse(rows('SELECT report_json FROM music_intelligence_reports WHERE project_id = ? ORDER BY updated_at DESC LIMIT 1', project.id)[0]?.report_json))
      return { text: joinLines(records(report.segments).map(s => s.lyrics)), origin: 'transcribed', source: 'análise do áudio', language: null }
    },
    () => ({ text: previewsOf(project.id).map(plan => joinLines((plan.captions ?? []).map(c => c.text))).sort((a, b) => b.length - a.length)[0] ?? '', origin: 'transcribed', source: 'legendas do Atlas Preview', language: null }),
    () => ({ text: rows('SELECT transcript_json FROM shorts_jobs WHERE project_id = ? ORDER BY updated_at DESC', project.id).map(row => joinLines(records(parse(row.transcript_json)).map(c => c.text))).sort((a, b) => b.length - a.length)[0] ?? '', origin: 'transcribed', source: 'transcrição dos Shorts', language: null }),
    () => ({ text: folderLyrics(project.projectFolderPath), origin: 'transcribed', source: 'transcrição na pasta do projeto', language: null }),
  ]
  for (const source of sources) {
    const found = attempt(source, null)
    if (found && usable(found.text)) return found
  }
  return null
}

const FACT_LABELS: Record<string, [string, string]> = { label: ['Gravadora', 'Label'], production: ['Produção', 'Production'] }
function credits(payload: Record<string, unknown>, language: string | null | undefined): string[] {
  const meta = record(payload.artisticMetadata), facts = record(meta.facts), side = language?.toLowerCase().startsWith('pt') ? 0 : 1
  const lines = [
    ...records(meta.credits).map(c => [text(c.role, 160), text(c.name, 160)].filter(Boolean).join(': ')),
    ...Object.entries(FACT_LABELS).map(([key, labels]) => text(facts[key], 160) ? `${labels[side]}: ${text(facts[key], 160)}` : ''),
    text(facts.aiDisclosure, 160),
  ]
  return [...new Set(lines.filter(Boolean))].slice(0, 30)
}

const cache = new Map<string, { at: number; stamp: string; value: { evidence: ReleaseSongEvidence; captionsLanguage: string | null } }>()
export const forgetReleaseEvidence = (projectId?: string): void => { if (projectId) cache.delete(projectId); else cache.clear() }
/** Tudo o que o Atlas já sabe da música e do artista. A tela consulta a cada poucos segundos, por isso o cache curto. */
export function readReleaseEvidence(project: Project): { evidence: ReleaseSongEvidence; captionsLanguage: string | null } {
  const stamp = [project.updatedAt, project.channelId, project.songLyrics].join('|'), known = cache.get(project.id)
  if (known && known.stamp === stamp && Date.now() - known.at < CACHE_MS) return known.value
  const profile = project.channelId ? rows('SELECT band_members_json, identity_payload_json FROM artist_profiles WHERE channel_id = ? ORDER BY updated_at DESC LIMIT 1', project.channelId)[0] : undefined
  const payload = record(parse(profile?.identity_payload_json)), identity = record(payload.musicalIdentity)
  const members = records(parse(profile?.band_members_json)), found = findReleaseLyrics(project)
  const styles: ReleaseSongEvidence['styles'] = []
  const suno = text(rows(`SELECT suno_style FROM ai_studio_runs WHERE (project_id = ? OR track_id IN (SELECT id FROM music_tracks WHERE project_id = ?)) AND TRIM(COALESCE(suno_style,'')) <> '' ORDER BY updated_at DESC LIMIT 1`, project.id, project.id)[0]?.suno_style)
  if (suno) styles.push({ text: suno, source: 'estilo cadastrado na produção', registered: true })
  const study = record(record(parse(rows('SELECT report_json FROM music_intelligence_reports WHERE project_id = ? ORDER BY updated_at DESC LIMIT 1', project.id)[0]?.report_json)).musicalStudy)
  const heard = [text(study.genre, 160), text(study.subgenre, 160), text(study.vocalDynamics, 400)].filter(Boolean).join('. ')
  if (heard) styles.push({ text: heard, source: 'análise do áudio pela IA', registered: false })
  const clip = previewsOf(project.id).map(plan => {
    const idea = record(record(attempt(() => JSON.parse(fs.readFileSync(path.join(getPreviewProjectDir(plan.id), 'concept.json'), 'utf8')) as unknown, null)).idea)
    return [text(idea.title, 120), text(idea.story, 500), text(idea.mood, 200)].filter(Boolean).join('. ')
  }).find(Boolean) ?? ''
  const instruments = [...members.map(m => text(m.officialInstrument, 160) || text(m.instrument, 160)), ...records(payload.referenceInstruments).map(i => text(i.name, 160) || text(i.label, 160))]
  const evidence: ReleaseSongEvidence = {
    lyrics: found ? { text: found.text, origin: found.origin, source: found.source } : null,
    genres: (Array.isArray(identity.genres) ? identity.genres : []).map(g => text(g, 80)).filter(Boolean).slice(0, 6),
    styles, vocal: text(identity.vocalProfile, 400), persona: text(identity.artisticPersona, 600),
    instruments: [...new Set(instruments.map(i => i.replace(/\.$/, '')).filter(Boolean))].slice(0, 12),
    clip, credits: credits(payload, project.channelId ? attempt(() => channelRepository.get(project.channelId!)?.language, null) : null),
  }
  const value = { evidence, captionsLanguage: found?.language ?? null }
  cache.set(project.id, { at: Date.now(), stamp, value })
  return value
}

/** Grava os gêneros no cadastro do artista, preservando o resto da identidade. */
export function saveArtistGenres(channelId: string, stageName: string, genres: readonly string[]): void {
  const cleaned = [...new Set(genres.map(g => text(g, 80)).filter(Boolean))].slice(0, 6)
  const found = getDb().prepare('SELECT id, identity_payload_json FROM artist_profiles WHERE channel_id = ? ORDER BY updated_at DESC LIMIT 1').get(channelId) as { id: string; identity_payload_json: string | null } | undefined
  const now = new Date().toISOString(), payload = found ? record(parse(found.identity_payload_json)) : {}
  if (found?.identity_payload_json && !Object.keys(payload).length && found.identity_payload_json.trim() !== '{}') throw new Error('O cadastro deste artista não pôde ser lido. Nada foi alterado.')
  const next = JSON.stringify({ ...payload, musicalIdentity: { ...record(payload.musicalIdentity), genres: cleaned } })
  if (found) getDb().prepare('UPDATE artist_profiles SET identity_payload_json = ?, updated_at = ? WHERE id = ?').run(next, now, found.id)
  else getDb().prepare('INSERT INTO artist_profiles (id, channel_id, stage_name, created_at, updated_at, identity_payload_json) VALUES (?, ?, ?, ?, ?, ?)').run(randomUUID(), channelId, stageName, now, now, next)
  if (!requestDatabasePersistSoon()) getDb().persist()
  cache.clear()
}

const PACKAGE = 'release_package:v1:', PUBLICATION = 'production_center:v1:'
/** Escolhas do dono do canal nas outras músicas do MESMO artista. Nada de um canal chega a outro. */
export function readChannelLearning(project: Project): Pick<ReleaseLearning, 'approved' | 'rejected'> {
  if (!project.channelId) return { approved: [], rejected: [] }
  const settings = rows(`SELECT a.key AS key, a.value AS value, p.id AS id FROM app_settings a JOIN projects p ON a.key IN ('${PACKAGE}' || p.id, '${PUBLICATION}' || p.id) WHERE p.channel_id = ? AND p.id <> ? ORDER BY p.updated_at DESC`, project.channelId, project.id)
  const packages = new Map<string, { texts?: ReleaseTexts | null; rejectedTitles?: string[] }>(), published: Array<{ id: string; title: string }> = []
  for (const row of settings) {
    const value = record(parse(row.value))
    if (String(row.key).startsWith(PACKAGE)) packages.set(String(row.id), value)
    else { const title = text(record(value.publication).title, 250); if (title) published.push({ id: String(row.id), title }) }
  }
  for (const [id, state] of packages) if (state.texts?.selectedTitle && !published.some(p => p.id === id)) published.push({ id, title: state.texts.selectedTitle })
  for (const row of rows(`SELECT project_id, title FROM channel_videos WHERE channel_id = ? AND COALESCE(publication_kind,'video') <> 'short' AND COALESCE(project_id,'') <> ? ORDER BY scheduled_date DESC LIMIT 20`, project.channelId, project.id)) {
    const title = text(row.title, 250)
    if (title) published.push({ id: String(row.project_id ?? ''), title })
  }
  const approved = new Map<string, ReleaseLearning['approved'][number]>()
  for (const { id, title } of published) {
    const key = foldText(title), suggestions = packages.get(id)?.texts?.titles ?? []
    if (!key || approved.has(key)) continue
    const match = suggestions.find(t => foldText(t.title) === key)
    approved.set(key, { title, ...(match?.strategy ? { strategy: match.strategy } : {}), edited: suggestions.length > 0 && !match })
  }
  const rejected = [...new Set([...packages.values()].flatMap(state => state.rejectedTitles ?? []).map(t => text(t, 250)))].filter(t => t && !approved.has(foldText(t)))
  return { approved: [...approved.values()].slice(0, 15), rejected: rejected.slice(0, 15) }
}
