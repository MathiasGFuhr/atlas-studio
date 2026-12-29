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

const MAX_LOOKS = 10
const readJson = <T>(file: string): T | null => tryReadJsonDurable<T>(file)

/** Looks recentes do mesmo artista (ou dupla) em outros clipes: nunca mistura outros cantores com estilos diferentes. */
export function looksFromOtherPreviews(previewDir: string, channelIds: readonly (string | null | undefined)[]): PreviewLook[] {
  const root = path.dirname(previewDir)
  const own = path.basename(previewDir)
  const artists = new Set(channelIds.filter(Boolean))
  if (!artists.size) return []
  // No mesmo show a roupa é a mesma de propósito.
  const showId = readJson<PreviewProject>(path.join(previewDir, 'plan.json'))?.showId
  return (fs.existsSync(root) ? fs.readdirSync(root) : [])
    .filter((id) => id !== own)
    .flatMap((id) => {
      const plan = readJson<PreviewProject>(path.join(root, id, 'plan.json'))
      if (!plan || (showId && plan.showId === showId)) return []
      const sameArtist = artists.has(plan.sourceChannelId) || artists.has(plan.automation?.config.secondaryChannelId)
      if (!sameArtist) return []
      const idea = plan.automation?.config.concept ?? readJson<{ idea?: PreviewConceptIdea | null }>(path.join(root, id, 'concept.json'))?.idea
      const photo = (key: string) => {
        const ref = plan.automation?.references?.find((r) => r.key === key)?.referenceId
        const file = ref ? plan.references?.find((r) => r.id === ref)?.path : undefined
        return file && fs.existsSync(file) ? [file] : []
      }
      const look: PreviewLook = {
        clip: plan.name, artist: plan.channelName ?? '',
        sameArtist: true,
        singer: idea?.wardrobeSinger ?? '', second: idea?.wardrobeSecond ?? '', band: idea?.wardrobeBand ?? '',
        images: allTerms(idea?.wardrobeSinger ?? '').size >= 3 ? [] : [...photo('singer'), ...photo('band')],
      }
      return look.singer || look.images.length ? [{ look, at: plan.updatedAt ?? '' }] : []
    })
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, MAX_LOOKS)
    .map((x) => x.look)
}

// Palavras de roupa, já sem acento e sem a terminação de gênero e número. Sinônimos próximos caem na mesma família sem fundir silhuetas distintas.
const GARMENTS: Record<string, string> = {
  jaquet: 'jaqueta', bomber: 'jaqueta', blusao: 'jaqueta', casac: 'casaco', sobretud: 'sobretudo', trench: 'sobretudo', park: 'parka',
  mant: 'manto', cap: 'capa', xal: 'xale', ponch: 'poncho', kimono: 'kimono', kaftan: 'kaftan',
  blazer: 'blazer', palet: 'blazer', tern: 'blazer', smoking: 'blazer', colet: 'colete', corset: 'corset',
  camis: 'camisa', henley: 'camisa', camiset: 'camiseta', regat: 'regata', sueter: 'sueter', pulover: 'sueter',
  moletom: 'moletom', cardig: 'cardiga', vestid: 'vestido', sai: 'saia', macaca: 'macacao', tunic: 'tunica', blus: 'blusa',
  calc: 'calca', jean: 'jeans', denim: 'jeans', brim: 'jeans', bot: 'bota', botin: 'bota', coturn: 'bota',
  sapat: 'sapato', sapatilh: 'sapato', derby: 'sapato', oxford: 'sapato', mocassim: 'sapato', teni: 'tenis',
  chapeu: 'chapeu', bone: 'bone', gorr: 'gorro',
}
const MATERIALS: Record<string, string> = {
  camurc: 'camurca', cour: 'couro', la: 'la', feltr: 'la', linh: 'linho', algoda: 'algodao', velud: 'veludo',
  sarj: 'sarja', flanel: 'flanela', tricot: 'trico', tric: 'trico', cetim: 'cetim', sed: 'seda',
  chambray: 'chambray', twed: 'tweed', tweed: 'tweed', cotel: 'cotele', lon: 'lona', malh: 'malha',
  jacquard: 'jacquard', rend: 'renda', brocad: 'brocado', shearling: 'pele', pel: 'pele', gabardin: 'gabardine',
}
const COLORS: Record<string, string> = {
  vinh: 'vinho', bord: 'vinho', borgonh: 'vinho', pret: 'preto', obsidian: 'preto',
  branc: 'branco', cru: 'cru', marfim: 'cru', creme: 'cru', crem: 'cru', offwhite: 'cru',
  cinz: 'cinza', grafit: 'grafite', carva: 'grafite', chumb: 'grafite', ardos: 'grafite',
  marrom: 'marrom', marron: 'marrom', cafe: 'marrom', caf: 'marrom', castanh: 'marrom', tabac: 'marrom', espress: 'marrom',
  caramel: 'caramelo', beg: 'bege', are: 'bege', ave: 'bege',
  azul: 'azul', azui: 'azul', marinh: 'azul', indig: 'azul', petrole: 'petroleo',
  verd: 'verde', oliv: 'verde', musg: 'verde', esmerald: 'verde',
  mostard: 'mostarda', amarel: 'amarelo', ocre: 'mostarda',
  vermelh: 'vermelho', laranj: 'laranja', ferrugem: 'ferrugem', terracot: 'ferrugem', cobr: 'ferrugem',
  roxo: 'roxo', rox: 'roxo', ameix: 'roxo', berinjel: 'roxo', ros: 'rosa', dourad: 'dourado', pratead: 'prateado', bronz: 'bronze',
}
/** Cores-base neutras/escuras que fazem parte do DNA de muitos artistas e podem voltar em silhuetas ou materiais diferentes. */
const CORE_NEUTRAL_COLORS = new Set(['preto', 'cinza', 'grafite', 'marrom', 'branco', 'cru', 'bege'])

const words = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().split(/[^a-z]+/).filter(Boolean)
  .map((word) => word.replace(/oes$/, 'ao').replace(/s$/, '').replace(/(?<=..)[aoe]$/, ''))
const pick = (list: string[], table: Record<string, string>) => list.flatMap((w) => (Object.hasOwn(table, w) ? [table[w]] : []))
const allTerms = (text: string) => { const w = words(text); return new Set([...pick(w, GARMENTS), ...pick(w, MATERIALS), ...pick(w, COLORS)]) }

/** A pessoa já disse que roupa quer: a escolha dela prevalece. */
export const mentionsClothes = (text: string): boolean =>
  /\b(roupa|figurino|look|jaqueta|casaco|sobretudo|manto|capa|camis|terno|palet[óo]|blazer|colete|vestido|saia|cal[çc]a|jeans|bota|chap[ée]u|macac[ãa]o|pul[ôo]ver|t[úu]nica)/i.test(text)

/** Quanto dois figurinos têm em comum, de 0 a 1. */
export function lookOverlap(a: string, b: string): number {
  const x = allTerms(a), y = allTerms(b)
  if (x.size < 3 || y.size < 3) return 0
  const shared = [...x].filter((t) => y.has(t)).length
  return shared / (x.size + y.size - shared)
}

/** A peça principal: a primeira descrita, que é a que o espectador reconhece. */
function mainPiece(text: string): { garment?: string; color?: string; material?: string } {
  const part = text.split(/[,;.]|\bsobre\b|\bcom\b/i).find((chunk) => pick(words(chunk), GARMENTS).length) ?? ''
  const w = words(part)
  return { garment: pick(w, GARMENTS)[0], color: pick(w, COLORS)[0], material: pick(w, MATERIALS)[0] }
}

/**
 * Mesma peça principal clonada, ou conjunto quase igual.
 * Para cores neutras/escuras de identidade (preto, grafite, marrom, cinza, cru), exige também o mesmo material
 * ou alta sobreposição geral para não expulsar artistas de rock/folk/nórdico do próprio DNA visual.
 * Na banda, compara o conjunto geral para não reprovar 6 músicos só porque o primeiro repetiu uma cor básica.
 */
export function sameLook(a: string, b: string, scope: 'singer' | 'band' = 'singer'): boolean {
  if (!a.trim() || !b.trim()) return false
  const overlap = lookOverlap(a, b)
  if (scope === 'band') return overlap >= 0.68
  const x = mainPiece(a), y = mainPiece(b)
  if (x.garment && x.color && x.garment === y.garment && x.color === y.color) {
    if (!CORE_NEUTRAL_COLORS.has(x.color)) return true
    if ((x.material && y.material && x.material === y.material) || overlap >= 0.62) return true
  }
  return overlap >= 0.72
}

/** Sinais de figurino caricato/editorial deslocado gerados quando a IA foge artificialmente da identidade do artista. */
const CARICATURE_RULES: readonly { pattern: RegExp; reason: string }[] = [
  { pattern: /\b(neoprene|faille de seda|mikado de seda|gorgor[ãa]o|seersucker|ripstop|tafet[áa]|n[áa]ilon fosco)\b/i, reason: 'usou tecido sintético ou engomado deslocado do universo musical' },
  { pattern: /\b(amarelo-a[çc]afr[ãa]o|amarelo-mimosa|amarelo-enxofre|amarelo-lim[ãa]o|verde-lim[ãa]o|laranja de sinaliza[çc][ãa]o|laranja-papaia|rosa-talco|rosa-framboesa|lil[áa]s-p[áa]lido|azul-piscina|azul-cobalto|azul-ultramarino)\b/i, reason: 'usou cor berrante ou pastel artificial fora da estética do artista' },
  { pattern: /\b(saia l[áa]pis|vestido-casulo|cal[çc]a bal[ãa]o|bermuda de alfaiataria|jardineira|sapatilhas? de verniz|sapatos?[^.,;]{0,25}de verniz|t[êe]nis de quadra)\b/i, reason: 'usou peça caricata ou deslocada da presença de palco do artista' },
  { pattern: /\b(broche[^.,;]{0,25}cer[âa]mica|alfinete de esmalte|argola de acr[íi]lico|bracelete[^.,;]{0,20}resina|brincos?[^.,;]{0,25}resina|anel[^.,;]{0,25}(porcelana|vidro\s+azul))\b/i, reason: 'usou acessório artificial/plástico que empobrece o visual' },
]

/** Sinais de roupa preguiçosa/genérica de shopping (sem corte, textura, camada nem personalidade cênica). */
const GENERIC_LOOK_RE =
  /^(?:uma?\s+)?(?:camiseta|blusa|camisa)\s+(?:preta|branca|cinza|lisa|b[áa]sica|simples)(?:\s+(?:lisa|b[áa]sica|simples))?(?:\s+(?:e|com)|\s*,)\s*(?:uma?\s+)?(?:cal[çc]a\s+)?(?:jeans|preta|comum|simples)(?:(?:\s+(?:e|com)|\s*,)\s*(?:t[êe]nis|sapato|bota)(?:\s+(?:preto|branco|comum|simples))?)?\.?$/i
const GENERIC_PHRASE_RE = /\b(look\s+(?:b[áa]sico|gen[ée]rico|comum|simples)|roupa\s+(?:casual\s+)?(?:b[áa]sica|comum|simples|gen[ée]rica))\b/i

/**
 * Audita se o figurino criado automaticamente ficou genérico/preguiçoso ou caricato/fora do personagem.
 * Só sinaliza traços caricatos que NÃO existem na própria roupa oficial do artista.
 */
export function lookQualityIssues(params: {
  singer: string
  second?: string
  band?: string
  official?: { singer?: unknown; second?: unknown; band?: unknown }
}): string[] {
  const issues: string[] = []
  const officialText = [params.official?.singer, params.official?.second, params.official?.band]
    .filter((v): v is string => typeof v === 'string')
    .join(' ')
  const check = (who: string, text: string | undefined) => {
    const trimmed = text?.trim()
    if (!trimmed) return
    if (GENERIC_LOOK_RE.test(trimmed) || GENERIC_PHRASE_RE.test(trimmed)) {
      issues.push(`o figurino ${who} ficou genérico demais (falta peça marcante, textura, corte e personalidade cênica)`)
      return
    }
    const hit = CARICATURE_RULES.find((rule) => rule.pattern.test(trimmed) && !rule.pattern.test(officialText))
    if (hit) issues.push(`o figurino ${who} ${hit.reason}`)
  }
  check('do cantor', params.singer)
  check('do segundo cantor', params.second)
  check('da banda', params.band)
  return issues
}
