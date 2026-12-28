import fs from 'node:fs'
import path from 'node:path'
import type { PreviewConceptIdea, PreviewProject } from '../../../shared/atlasPreview/contracts'
import { tryReadJsonDurable } from './durableJson'

/** Figurino já usado (ou proposto) em outro clipe do Atlas Preview. */
export interface PreviewLook {
  clip: string
  artist: string
  sameArtist: boolean
  singer: string
  second: string
  band: string
  /** Fotos do look, só quando o texto do figurino não diz quais são as roupas. */
  images: string[]
}

const MAX_LOOKS = 40
const readJson = <T>(file: string): T | null => tryReadJsonDurable<T>(file)

/** Looks dos outros clipes: primeiro os do mesmo artista, depois os mais recentes. Ideia ainda não aprovada também conta. */
export function looksFromOtherPreviews(previewDir: string, channelIds: readonly (string | null | undefined)[]): PreviewLook[] {
  const root = path.dirname(previewDir)
  const own = path.basename(previewDir)
  const artists = new Set(channelIds.filter(Boolean))
  // No mesmo show a roupa é a mesma de propósito.
  const showId = readJson<PreviewProject>(path.join(previewDir, 'plan.json'))?.showId
  return (fs.existsSync(root) ? fs.readdirSync(root) : [])
    .filter((id) => id !== own)
    .flatMap((id) => {
      const plan = readJson<PreviewProject>(path.join(root, id, 'plan.json'))
      if (!plan || (showId && plan.showId === showId)) return []
      const idea = plan.automation?.config.concept ?? readJson<{ idea?: PreviewConceptIdea | null }>(path.join(root, id, 'concept.json'))?.idea
      const photo = (key: string) => {
        const ref = plan.automation?.references?.find((r) => r.key === key)?.referenceId
        const file = ref ? plan.references?.find((r) => r.id === ref)?.path : undefined
        return file && fs.existsSync(file) ? [file] : []
      }
      const look: PreviewLook = {
        clip: plan.name, artist: plan.channelName ?? '',
        sameArtist: artists.has(plan.sourceChannelId) || artists.has(plan.automation?.config.secondaryChannelId),
        singer: idea?.wardrobeSinger ?? '', second: idea?.wardrobeSecond ?? '', band: idea?.wardrobeBand ?? '',
        images: allTerms(idea?.wardrobeSinger ?? '').size >= 3 ? [] : [...photo('singer'), ...photo('band')],
      }
      return look.singer || look.images.length ? [{ look, at: plan.updatedAt ?? '' }] : []
    })
    .sort((a, b) => Number(b.look.sameArtist) - Number(a.look.sameArtist) || b.at.localeCompare(a.at))
    .slice(0, MAX_LOOKS)
    .map((x) => x.look)
}

// Palavras de roupa, já sem acento e sem a terminação de gênero e número. Sinônimos caem na mesma palavra.
const GARMENTS: Record<string, string> = {
  jaquet: 'jaqueta', blusa: 'jaqueta', /* blusão */ casac: 'casaco', sobretud: 'casaco', blazer: 'blazer', palet: 'blazer', tern: 'blazer', colet: 'colete', camis: 'camisa',
  camiset: 'camiseta', regat: 'regata', sueter: 'sueter', moletom: 'moletom', cardig: 'cardiga', vestid: 'vestido', sai: 'saia', macaca: 'macacao', poncho: 'poncho', ponch: 'poncho', tunic: 'tunica', blus: 'blusa',
  calc: 'calca', jean: 'jeans', denim: 'jeans', brim: 'jeans', bot: 'bota', botin: 'bota', sapat: 'sapato', teni: 'tenis', chapeu: 'chapeu', bone: 'bone', gorr: 'gorro',
}
const MATERIALS: Record<string, string> = {
  camurc: 'camurca', cour: 'couro', la: 'la', linh: 'linho', algoda: 'algodao', velud: 'veludo', sarj: 'sarja', flanel: 'flanela', tricot: 'trico', tric: 'trico', cetim: 'cetim', sed: 'seda', chambray: 'chambray', twed: 'tweed', tweed: 'tweed',
}
const COLORS: Record<string, string> = {
  vinh: 'vinho', bord: 'vinho', borgonh: 'vinho', pret: 'preto', branc: 'branco', cru: 'cru', marfim: 'cru', creme: 'cru', crem: 'cru', cinz: 'cinza', grafit: 'grafite', carva: 'grafite', chumb: 'grafite',
  marrom: 'marrom', marron: 'marrom', cafe: 'marrom', caf: 'marrom', castanh: 'marrom', caramel: 'caramelo', beg: 'bege', are: 'bege', azul: 'azul', azui: 'azul', marinh: 'azul', indig: 'azul', verd: 'verde', oliv: 'verde', mostard: 'mostarda', amarel: 'amarelo',
  vermelh: 'vermelho', laranj: 'laranja', ferrugem: 'ferrugem', terracot: 'ferrugem', roxo: 'roxo', rox: 'roxo', ros: 'rosa', dourad: 'dourado', pratead: 'prateado',
}
const words = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().split(/[^a-z]+/).filter(Boolean)
  .map((word) => word.replace(/oes$/, 'ao').replace(/s$/, '').replace(/(?<=..)[aoe]$/, ''))
const pick = (list: string[], table: Record<string, string>) => list.flatMap((w) => (Object.hasOwn(table, w) ? [table[w]] : []))
const allTerms = (text: string) => { const w = words(text); return new Set([...pick(w, GARMENTS), ...pick(w, MATERIALS), ...pick(w, COLORS)]) }

/** A pessoa já disse que roupa quer: a escolha dela prevalece. */
export const mentionsClothes = (text: string): boolean =>
  /\b(roupa|figurino|look|jaqueta|casaco|camis|terno|palet[óo]|blazer|colete|vestido|saia|cal[çc]a|jeans|bota|chap[ée]u)/i.test(text)

/** Quanto dois figurinos têm em comum, de 0 a 1. */
export function lookOverlap(a: string, b: string): number {
  const x = allTerms(a), y = allTerms(b)
  if (x.size < 3 || y.size < 3) return 0
  const shared = [...x].filter((t) => y.has(t)).length
  return shared / (x.size + y.size - shared)
}

/** A peça principal: a primeira descrita, que é a que o espectador reconhece. */
function mainPiece(text: string): { garment?: string; color?: string } {
  const w = words(text.split(/[,;.]|\bsobre\b|\bcom\b/i).find((part) => pick(words(part), GARMENTS).length) ?? '')
  return { garment: pick(w, GARMENTS)[0], color: pick(w, COLORS)[0] }
}

/** Mesma peça principal na mesma cor, ou quase as mesmas roupas no conjunto. */
export function sameLook(a: string, b: string): boolean {
  if (!a.trim() || !b.trim()) return false
  const x = mainPiece(a), y = mainPiece(b)
  return Boolean(x.garment && x.color && x.garment === y.garment && x.color === y.color) || lookOverlap(a, b) >= 0.6
}
