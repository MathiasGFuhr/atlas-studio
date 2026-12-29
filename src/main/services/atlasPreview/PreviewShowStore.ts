import fs from 'node:fs'
import path from 'node:path'
import { getUserDataPath } from '../../paths'
import type { PreviewShow } from '../../../shared/atlasPreview/show'
import { hasDurableJson, readJsonDurable, writeJsonDurable } from './durableJson'

const root = () => path.join(getUserDataPath(), 'atlas-shows')

export function getShowDir(id: string): string {
  if (!/^[a-zA-Z0-9_-]{1,96}$/.test(id)) throw new Error('ID de show inválido.')
  return path.join(root(), id)
}
const showFile = (id: string) => path.join(getShowDir(id), 'show.json')

/** Um arquivo com defeito ainda é um show: só a falta dele significa que não existe. */
export const hasShow = (id: string): boolean => hasDurableJson(showFile(id))

export function readShow(id: string): PreviewShow {
  if (!hasShow(id)) throw new Error('Este show não foi encontrado. Se a criação dele foi interrompida, exclua as músicas que sobraram e crie o show de novo.')
  return readJsonDurable(showFile(id), (v): v is PreviewShow => Boolean(v && typeof v === 'object' && (v as PreviewShow).schemaVersion === 1 && (v as PreviewShow).id === id && Array.isArray((v as PreviewShow).songs)))
}

export function writeShow(show: PreviewShow): PreviewShow {
  show.updatedAt = new Date().toISOString()
  writeJsonDurable(showFile(show.id), show)
  return show
}

export function listShows(): PreviewShow[] {
  if (!fs.existsSync(root())) return []
  return fs.readdirSync(root())
    .flatMap((id) => { try { return [readShow(id)] } catch { return [] /* show incompleto não derruba a lista */ } })
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

export const showOfPreview = (previewId: string): PreviewShow | null => listShows().find((s) => s.songs.includes(previewId)) ?? null
