/**
 * Fase 8 — Armazenamento Persistente Atômico da Memória Cinematográfica por Artista.
 *
 * Guarda timelines reais analisadas e preferências aprovadas por `artistId` em disco
 * (JSON atômico em `<dataRoot>/cinematic-memory/<artistId>.json`), com total isolamento
 * entre artistas e entre produções paralelas sem colidir com migrações SQLite.
 */

import fs from 'node:fs'
import path from 'node:path'
import {
  buildMemoryEntryFromTimeline,
  diagnoseArtistRepetition,
  type ArtistApprovedPreference,
  type ArtistCinematicMemoryEntry,
  type ArtistRepetitionDiagnosis,
} from '../../../shared/creativeEngine/cinematicMemory'
import { extractTimelineStructuralSignature } from '../../../shared/creativeEngine/editingAudit'
import { editorRepository } from '../../repositories/editorRepository'
import type { EditorTimeline } from '../../../shared/editor/types'
import { getUserDataPath } from '../../paths'

interface PersistedArtistMemoryFile {
  artistId: string
  artistName: string
  updatedAt: string
  preferences: ArtistApprovedPreference[]
  entries: ArtistCinematicMemoryEntry[]
}

function safeArtistFileKey(artistId: string): string {
  return artistId.trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80) || 'default_artist'
}

export class CinematicMemoryStore {
  private readonly rootDir: string

  constructor(rootDir?: string) {
    this.rootDir = path.resolve(rootDir ?? path.join(getUserDataPath(), 'creative-engine', 'cinematic-memory'))
  }

  private filePathFor(artistId: string): string {
    return path.join(this.rootDir, `${safeArtistFileKey(artistId)}.json`)
  }

  private readStore(artistId: string): PersistedArtistMemoryFile {
    const file = this.filePathFor(artistId)
    if (!fs.existsSync(file)) {
      return {
        artistId,
        artistName: '',
        updatedAt: new Date(0).toISOString(),
        preferences: [],
        entries: [],
      }
    }
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8')) as PersistedArtistMemoryFile
    } catch {
      return {
        artistId,
        artistName: '',
        updatedAt: new Date(0).toISOString(),
        preferences: [],
        entries: [],
      }
    }
  }

  private writeStoreAtomic(data: PersistedArtistMemoryFile): void {
    fs.mkdirSync(this.rootDir, { recursive: true })
    const file = this.filePathFor(data.artistId)
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8')
    fs.renameSync(tmp, file)
  }

  recordProductionTimeline(input: {
    artistId: string
    artistName: string
    projectId: string
    projectName: string
    timeline: EditorTimeline
    narrativeStrategy: string
    paletteSummary: string
    typographyStyle: string
    userApproved?: boolean
    userNotes?: string
  }): ArtistCinematicMemoryEntry {
    const store = this.readStore(input.artistId)
    const entry = buildMemoryEntryFromTimeline(input)
    store.artistName = input.artistName || store.artistName
    // Atualiza entrada do mesmo projeto se já existir, preservando histórico cronológico de projetos distintos
    store.entries = [
      ...store.entries.filter((e) => e.projectId !== input.projectId),
      entry,
    ].slice(-30)
    store.updatedAt = new Date().toISOString()
    this.writeStoreAtomic(store)
    return entry
  }

  addApprovedPreference(artistId: string, artistName: string, pref: Omit<ArtistApprovedPreference, 'id' | 'approvedAt'>): ArtistApprovedPreference {
    const store = this.readStore(artistId)
    store.artistName = artistName || store.artistName
    const created: ArtistApprovedPreference = {
      id: `pref-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      ...pref,
      approvedAt: new Date().toISOString(),
    }
    store.preferences = [...store.preferences, created].slice(-40)
    store.updatedAt = new Date().toISOString()
    this.writeStoreAtomic(store)
    return created
  }

  getArtistMemory(artistId: string): {
    entries: ArtistCinematicMemoryEntry[]
    preferences: ArtistApprovedPreference[]
  } {
    const store = this.readStore(artistId)
    return { entries: store.entries, preferences: store.preferences }
  }

  getComparisonHistory(artistId: string, currentProjectId: string): ArtistCinematicMemoryEntry[] {
    if (!artistId || artistId === 'default_artist') return []
    return this.readStore(artistId).entries.filter((entry) => entry.artistId === artistId && entry.projectId !== currentProjectId).map((entry) => {
      if (entry.signature.editorialBoundaries) return entry
      const project = editorRepository.getProject(entry.projectId)
      if (!project || (project.channelId || project.channelName) !== artistId) return entry
      return { ...entry, signature: extractTimelineStructuralSignature({
        projectId: project.id, projectName: project.name, timeline: project.timeline,
      }) }
    })
  }

  diagnoseForNewProduction(artistId: string, recentWindow = 5, excludeProjectId?: string): ArtistRepetitionDiagnosis {
    const store = this.readStore(artistId)
    return diagnoseArtistRepetition({
      artistId,
      history: store.entries.filter((entry) => entry.projectId !== excludeProjectId),
      approvedPreferences: store.preferences,
      recentWindow,
    })
  }
}
