import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import type { Project } from '../../../shared/types'
import { createIsolatedTestDb } from '../aiStudio/aiStudioTestDb'

const m = vi.hoisted(() => ({ db: null as unknown, tracks: [] as unknown[], previews: [] as Array<{ id: string; sourceProjectId: string; captions: Array<{ text: string }> }>, root: '' }))
vi.mock('../../db/database', async original => ({ ...await original<object>(), getDb: () => m.db, requestDatabasePersistSoon: () => true }))
vi.mock('../../repositories/musicRepository', () => ({ musicRepository: { list: () => m.tracks } }))
vi.mock('../../repositories/channelRepository', () => ({ channelRepository: { get: () => ({ language: 'en' }) } }))
vi.mock('../atlasPreview/AtlasPreviewService', () => ({
  listPreviewSources: (id: string) => m.previews.filter(p => p.sourceProjectId === id), readPreviewPlan: (id: string) => m.previews.find(p => p.id === id), getPreviewProjectDir: (id: string) => path.join(m.root, id),
}))
import { findReleaseLyrics, forgetReleaseEvidence, readChannelLearning, readReleaseEvidence, saveArtistGenres } from './releaseEvidence'

const db = () => m.db as AppDatabase, at = '2026-12-01T00:00:00.000Z'
const verse = 'Is it far? Row! My back is broken, hold the oar and pull like you mean it'
const project = (patch: Partial<Project> = {}) => ({ id: 'row', name: 'Finish the Song', channelId: 'yrsa', songLyrics: '', projectFolderPath: null, updatedAt: at, ...patch }) as Project
const setting = (key: string, value: unknown) => db().prepare('INSERT OR REPLACE INTO app_settings(key,value) VALUES(?,?)').run(key, JSON.stringify(value))
beforeAll(async () => {
  m.root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-evidence-'))
  m.db = await createIsolatedTestDb()
  for (const [id, channel] of [['row', 'yrsa'], ['other', 'yrsa'], ['louvor', 'daniel']]) db().prepare('INSERT INTO projects (id,name,channel_id,created_at,updated_at) VALUES (?,?,?,?,?)').run(id, id, channel, at, at)
})
afterAll(() => fs.rmSync(m.root, { recursive: true, force: true }))
beforeEach(() => { m.tracks = []; m.previews = []; forgetReleaseEvidence(); for (const table of ['app_settings', 'artist_profiles', 'ai_studio_runs', 'music_intelligence_reports', 'shorts_jobs', 'channel_videos']) db().prepare(`DELETE FROM ${table}`).run() })

describe('Letra da música', () => {
  it('recupera das legendas do Atlas Preview, a causa do caso Finish the Song', () => {
    expect(findReleaseLyrics(project())).toBeNull()
    m.previews = [{ id: 'p', sourceProjectId: 'row', captions: [{ text: verse }] }, { id: 'q', sourceProjectId: 'louvor', captions: [{ text: verse + ' de outra música, bem mais longa que a certa' }] }]
    expect(findReleaseLyrics(project())).toMatchObject({ text: verse, origin: 'transcribed', source: 'legendas do Atlas Preview' })
  })
  it('prefere a cadastrada, depois a legenda da faixa', () => {
    m.previews = [{ id: 'p', sourceProjectId: 'row', captions: [{ text: 'preview ' + verse }] }]
    m.tracks = [{ captions: [{ text: 'faixa ' + verse }], captionsLanguage: 'en' }]
    expect(findReleaseLyrics(project())).toMatchObject({ source: 'legendas da faixa', language: 'en' })
    expect(findReleaseLyrics(project({ songLyrics: 'Row!' }))).toMatchObject({ text: 'Row!', origin: 'official' })
  })
  it('junta os trechos transcritos da pasta na ordem e ignora uma transcrição quase vazia', () => {
    const folder = path.join(m.root, 'pasta'); fs.mkdirSync(folder)
    fs.writeFileSync(path.join(folder, '10 - Trecho 10.srt'), '1\n00:00:00,000 --> 00:00:02,000\nand finish the song\n')
    fs.writeFileSync(path.join(folder, '02 - Trecho 2.srt'), `1\n00:00:00,000 --> 00:00:02,000\n${verse}\n`)
    m.previews = [{ id: 'p', sourceProjectId: 'row', captions: [{ text: 'la la la' }] }]
    expect(findReleaseLyrics(project({ projectFolderPath: folder }))?.text).toBe(`${verse}\nand finish the song`)
    expect(findReleaseLyrics(project({ projectFolderPath: path.join(m.root, 'não existe') }))).toBeNull()
  })
})
describe('Cadastro do artista', () => {
  it('traz gênero, instrumentos e créditos cadastrados e separa a análise da IA', () => {
    db().prepare('INSERT INTO artist_profiles (id,channel_id,stage_name,band_members_json,identity_payload_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?)').run('a', 'yrsa', 'Yrsa Hald', JSON.stringify([{ name: 'Eirik', instrument: 'Tambor de moldura nórdico.' }]),
      JSON.stringify({ musicalIdentity: { genres: ['Nordic Folk'], vocalProfile: 'Contralto áspero' }, artisticMetadata: { facts: { label: 'Atlas Records' }, credits: [{ id: 'c', role: 'Tagelharpa', name: 'Sigrid' }] } }), at, at)
    db().prepare('INSERT INTO music_intelligence_reports (track_id,project_id,audio_hash,schema_version,analysis_version,report_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)').run('t', 'row', 'h', 1, '1', JSON.stringify({ musicalStudy: { genre: 'Folk', subgenre: 'Chant' } }), at, at)
    const { evidence } = readReleaseEvidence(project())
    expect(evidence).toMatchObject({ genres: ['Nordic Folk'], vocal: 'Contralto áspero', instruments: ['Tambor de moldura nórdico'], credits: ['Tagelharpa: Sigrid', 'Label: Atlas Records'], styles: [{ text: 'Folk. Chant', registered: false }] })
  })
  it('grava o gênero sem perder o resto do cadastro e cria o que falta', () => {
    db().prepare('INSERT INTO artist_profiles (id,channel_id,stage_name,identity_payload_json,created_at,updated_at) VALUES (?,?,?,?,?,?)').run('a', 'yrsa', 'Yrsa Hald', JSON.stringify({ formationType: 'band', musicalIdentity: { genres: [], artisticPersona: 'Matriarca' } }), at, at)
    saveArtistGenres('yrsa', 'Yrsa Hald', [' Nordic Folk ', 'Nordic Folk', ''])
    expect(JSON.parse((db().prepare("SELECT identity_payload_json p FROM artist_profiles WHERE channel_id='yrsa'").get() as { p: string }).p)).toEqual({ formationType: 'band', musicalIdentity: { genres: ['Nordic Folk'], artisticPersona: 'Matriarca' } })
    expect(readReleaseEvidence(project()).evidence).toMatchObject({ genres: ['Nordic Folk'], persona: 'Matriarca' })
    saveArtistGenres('daniel', 'Daniel de Jesus', ['Sertanejo Gospel'])
    expect(readReleaseEvidence(project({ id: 'louvor', channelId: 'daniel' })).evidence.genres).toEqual(['Sertanejo Gospel'])
  })
  it('não sobrescreve um cadastro ilegível', () => {
    db().prepare('INSERT INTO artist_profiles (id,channel_id,stage_name,identity_payload_json,created_at,updated_at) VALUES (?,?,?,?,?,?)').run('a', 'yrsa', 'Yrsa Hald', '{quebrado', at, at)
    expect(() => saveArtistGenres('yrsa', 'Yrsa Hald', ['Folk'])).toThrow(/Nada foi alterado/)
  })
})
describe('Aprendizado por canal', () => {
  it('usa só as escolhas do mesmo artista e reconhece a estratégia aprovada', () => {
    setting('release_package:v1:other', { texts: { titles: [{ title: 'Hold the Line', strategy: 'identity' }, { title: 'Outro' }], selectedTitle: 'Outro' }, rejectedTitles: ['Fraco', 'Hold the Line'] })
    setting('production_center:v1:other', { publication: { title: 'Hold the Line' } })
    setting('release_package:v1:louvor', { texts: { titles: [], selectedTitle: 'Graça' }, rejectedTitles: ['Do Daniel'] })
    setting('release_package:v1:row', { rejectedTitles: ['Desta música'] })
    db().prepare('INSERT INTO channel_videos (id,channel_id,title,scheduled_date,created_at,updated_at) VALUES (?,?,?,?,?,?)').run('v', 'yrsa', 'Publicado antes', at, at, at)
    const learning = readChannelLearning(project())
    expect(learning.approved).toEqual([{ title: 'Hold the Line', strategy: 'identity', edited: false }, { title: 'Publicado antes', edited: false }])
    expect(learning.rejected).toEqual(['Fraco'])
    expect(readChannelLearning(project({ id: 'louvor', channelId: 'daniel' }))).toEqual({ approved: [], rejected: [] })
    expect(readChannelLearning(project({ channelId: null }))).toEqual({ approved: [], rejected: [] })
  })
  it('título reescrito pelo dono conta como preferência dele', () => {
    setting('release_package:v1:other', { texts: { titles: [{ title: 'Sugestão' }] } }); setting('production_center:v1:other', { publication: { title: 'Do meu jeito' } })
    expect(readChannelLearning(project()).approved).toEqual([{ title: 'Do meu jeito', edited: true }])
  })
})
