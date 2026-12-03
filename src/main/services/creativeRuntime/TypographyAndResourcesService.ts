/**
 * Fase 6 — Biblioteca Profissional de Tipografia Isolada (Google Fonts SIL OFL / Apache-2.0),
 * LUTs e Texturas Licenciadas + Ponte de Privacidade para Pesquisa Externa (Seções 17 e 18).
 *
 * - Reaproveita integralmente `StockFootageEngineService` e `CinematographicResearchService`.
 * - Prepara fontes localmente em `D:\AtlasStudio-CreativeRuntime\assets\fonts` sem jamais
 *   modificar o diretório de fontes do Windows (`C:\Windows\Fonts`).
 * - Evita repetição tipográfica usando histórico de famílias recentes por artista/produção.
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { evaluateLicensePolicy } from '../../../shared/creativeRuntime/types'
import { CreativeRuntimeService, defaultCreativeRuntimeService, sha256FileSync } from './CreativeRuntimeService'
import { writeAtomicJsonFile } from './runtimePaths'

export interface CuratedFontDescriptor {
  id: string
  family: string
  category: 'serif_editorial' | 'display_cinematic' | 'condensed_impact' | 'modern_sans' | 'monospace_tech'
  moods: string[]
  musicalStyles: string[]
  license: 'SIL OFL 1.1' | 'Apache-2.0'
  officialOrigin: string
  /** URL direta estável do arquivo TTF no repositório oficial google/fonts. */
  ttfDownloadUrl: string
  fileName: string
  weight: string
  style: 'normal' | 'italic'
}

export interface PreparedFontRecord {
  fontId: string
  family: string
  filePath: string
  license: string
  officialOrigin: string
  sha256: string
  fileSizeBytes: number
  obtainedAt: string
  reusedLocal: boolean
  installedGloballyInOs: false
}

export interface LicensedGraphicResourceRecord {
  resourceId: string
  kind: 'lut_cube' | 'texture' | 'vector_svg' | 'lottie_json'
  name: string
  filePath: string
  origin: string
  author: string
  license: string
  commercialUseAllowed: boolean
  attributionRequired: boolean
  sha256: string
  registeredAt: string
}

export const CURATED_GOOGLE_FONTS_CATALOG: CuratedFontDescriptor[] = [
  {
    id: 'instrument-serif-regular',
    family: 'Instrument Serif',
    category: 'serif_editorial',
    moods: ['intimista', 'poetico', 'saudade', 'contemplativo', 'acustico', 'cinema'],
    musicalStyles: ['gospel', 'mpb', 'folk', 'balada', 'indie', 'acustico'],
    license: 'SIL OFL 1.1',
    officialOrigin: 'https://fonts.google.com/specimen/Instrument+Serif',
    ttfDownloadUrl: 'https://raw.githubusercontent.com/google/fonts/main/ofl/instrumentserif/InstrumentSerif-Regular.ttf',
    fileName: 'InstrumentSerif-Regular.ttf',
    weight: '400',
    style: 'normal',
  },
  {
    id: 'cormorant-garamond-semibold',
    family: 'Cormorant Garamond',
    category: 'serif_editorial',
    moods: ['classico', 'solene', 'elegante', 'dramatico', 'reverente'],
    musicalStyles: ['gospel', 'adoracao', 'orquestral', 'mpb', 'classico'],
    license: 'SIL OFL 1.1',
    officialOrigin: 'https://fonts.google.com/specimen/Cormorant+Garamond',
    ttfDownloadUrl: 'https://raw.githubusercontent.com/google/fonts/main/ofl/cormorantgaramond/CormorantGaramond%5Bwght%5D.ttf',
    fileName: 'CormorantGaramond-Variable.ttf',
    weight: '300 700',
    style: 'normal',
  },
  {
    id: 'cinzel-bold',
    family: 'Cinzel',
    category: 'display_cinematic',
    moods: ['epico', 'grandioso', 'monumental', 'triunfal', 'historico'],
    musicalStyles: ['gospel epico', 'rock sinfonico', 'trilha', 'show'],
    license: 'SIL OFL 1.1',
    officialOrigin: 'https://fonts.google.com/specimen/Cinzel',
    ttfDownloadUrl: 'https://raw.githubusercontent.com/google/fonts/main/ofl/cinzel/Cinzel%5Bwght%5D.ttf',
    fileName: 'Cinzel-Variable.ttf',
    weight: '400 900',
    style: 'normal',
  },
  {
    id: 'playfair-display',
    family: 'Playfair Display',
    category: 'serif_editorial',
    moods: ['romantico', 'nostalgico', 'narrativo', 'sofisticado'],
    musicalStyles: ['sertanejo', 'mpb', 'pop romantico', 'balada'],
    license: 'SIL OFL 1.1',
    officialOrigin: 'https://fonts.google.com/specimen/Playfair+Display',
    ttfDownloadUrl: 'https://raw.githubusercontent.com/google/fonts/main/ofl/playfairdisplay/PlayfairDisplay%5Bwght%5D.ttf',
    fileName: 'PlayfairDisplay-Variable.ttf',
    weight: '400 900',
    style: 'normal',
  },
  {
    id: 'bebas-neue-regular',
    family: 'Bebas Neue',
    category: 'condensed_impact',
    moods: ['impacto', 'urbano', 'energia', 'palco', 'moderno', 'explosivo'],
    musicalStyles: ['pop', 'rock', 'hip-hop', 'rap', 'eletronica', 'show'],
    license: 'SIL OFL 1.1',
    officialOrigin: 'https://fonts.google.com/specimen/Bebas+Neue',
    ttfDownloadUrl: 'https://raw.githubusercontent.com/google/fonts/main/ofl/bebasneue/BebasNeue-Regular.ttf',
    fileName: 'BebasNeue-Regular.ttf',
    weight: '400',
    style: 'normal',
  },
  {
    id: 'oswald-variable',
    family: 'Oswald',
    category: 'condensed_impact',
    moods: ['direto', 'firme', 'documental', 'rock', 'forte'],
    musicalStyles: ['rock', 'sertanejo universitario', 'pop rock', 'rap'],
    license: 'SIL OFL 1.1',
    officialOrigin: 'https://fonts.google.com/specimen/Oswald',
    ttfDownloadUrl: 'https://raw.githubusercontent.com/google/fonts/main/ofl/oswald/Oswald%5Bwght%5D.ttf',
    fileName: 'Oswald-Variable.ttf',
    weight: '200 700',
    style: 'normal',
  },
  {
    id: 'space-grotesk',
    family: 'Space Grotesk',
    category: 'modern_sans',
    moods: ['contemporaneo', 'futurista', 'limpo', 'criativo', 'experimental'],
    musicalStyles: ['eletronica', 'synthwave', 'indie', 'pop moderno'],
    license: 'SIL OFL 1.1',
    officialOrigin: 'https://fonts.google.com/specimen/Space+Grotesk',
    ttfDownloadUrl: 'https://raw.githubusercontent.com/google/fonts/main/ofl/spacegrotesk/SpaceGrotesk%5Bwght%5D.ttf',
    fileName: 'SpaceGrotesk-Variable.ttf',
    weight: '300 700',
    style: 'normal',
  },
  {
    id: 'syne-display',
    family: 'Syne',
    category: 'display_cinematic',
    moods: ['autoral', 'vanguarda', 'artistico', 'ousado', 'abstrato'],
    musicalStyles: ['alternativo', 'indie', 'trap', 'eletronica'],
    license: 'SIL OFL 1.1',
    officialOrigin: 'https://fonts.google.com/specimen/Syne',
    ttfDownloadUrl: 'https://raw.githubusercontent.com/google/fonts/main/ofl/syne/Syne%5Bwght%5D.ttf',
    fileName: 'Syne-Variable.ttf',
    weight: '400 800',
    style: 'normal',
  },
  {
    id: 'plus-jakarta-sans',
    family: 'Plus Jakarta Sans',
    category: 'modern_sans',
    moods: ['legivel', 'equilibrado', 'humano', 'claro', 'profissional'],
    musicalStyles: ['pop', 'gospel contemporaneo', 'acustico', 'legendas'],
    license: 'SIL OFL 1.1',
    officialOrigin: 'https://fonts.google.com/specimen/Plus+Jakarta+Sans',
    ttfDownloadUrl: 'https://raw.githubusercontent.com/google/fonts/main/ofl/plusjakartasans/PlusJakartaSans%5Bwght%5D.ttf',
    fileName: 'PlusJakartaSans-Variable.ttf',
    weight: '200 800',
    style: 'normal',
  },
  {
    id: 'jetbrains-mono',
    family: 'JetBrains Mono',
    category: 'monospace_tech',
    moods: ['tecnico', 'timecode', 'documentario', 'cyber', 'preciso'],
    musicalStyles: ['eletronica', 'lo-fi', 'cyberpunk', 'experimental'],
    license: 'SIL OFL 1.1',
    officialOrigin: 'https://fonts.google.com/specimen/JetBrains+Mono',
    ttfDownloadUrl: 'https://raw.githubusercontent.com/google/fonts/main/ofl/jetbrainsmono/JetBrainsMono%5Bwght%5D.ttf',
    fileName: 'JetBrainsMono-Variable.ttf',
    weight: '100 800',
    style: 'normal',
  },
]

const PRIVATE_QUERY_LEAK_PATTERNS: RegExp[] = [
  /[A-Za-z]:\\Users\\/i,
  /\.wav\b|\.mp3\b|\.flac\b/i,
  /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/,
  /\bsk-[A-Za-z0-9]{12,}\b/,
  /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/, // CPF
]

/**
 * Garante que consultas enviadas a serviços externos (Google Fonts / Stock / Web)
 * nunca exponham músicas privadas, caminhos locais do computador ou dados pessoais (Seção 17).
 */
export function assertNoPrivateDataLeakInExternalQuery(query: string): {
  safe: boolean
  reasons: string[]
} {
  const text = String(query ?? '')
  const reasons: string[] = []
  for (const rx of PRIVATE_QUERY_LEAK_PATTERNS) {
    if (rx.test(text)) {
      reasons.push(`Consulta externa bloqueada por potencial vazamento de dado privado/local (${rx.source}).`)
    }
  }
  if (text.length > 300) {
    reasons.push('Consulta externa excede o limite de 300 caracteres (evitar envio de letras inteiras ou roteiros privados).')
  }
  return { safe: reasons.length === 0, reasons }
}

export class TypographyAndResourcesService {
  constructor(private readonly runtimeService: CreativeRuntimeService = defaultCreativeRuntimeService) {}

  listCuratedFonts(): CuratedFontDescriptor[] {
    return [...CURATED_GOOGLE_FONTS_CATALOG]
  }

  /**
   * Seleciona fontes cinematográficas alinhadas à música e penaliza famílias recentemente usadas
   * para evitar repetição tipográfica entre produções (Seções 18 e 26).
   */
  recommendTypographyForSong(input: {
    musicalStyle: string
    emotionalMood: string
    recentlyUsedFamilies?: string[]
    preferHighReadability?: boolean
  }): { primary: CuratedFontDescriptor; secondary: CuratedFontDescriptor; rationale: string } {
    const styleNeedle = input.musicalStyle.toLowerCase()
    const moodNeedle = input.emotionalMood.toLowerCase()
    const recent = new Set((input.recentlyUsedFamilies ?? []).map((f) => f.toLowerCase().trim()))

    const scored = CURATED_GOOGLE_FONTS_CATALOG.map((font) => {
      let score = 0
      for (const s of font.musicalStyles) {
        if (styleNeedle.includes(s) || s.includes(styleNeedle)) score += 3
      }
      for (const m of font.moods) {
        if (moodNeedle.includes(m) || m.includes(moodNeedle)) score += 2.5
      }
      if (input.preferHighReadability && (font.category === 'modern_sans' || font.category === 'serif_editorial')) {
        score += 1
      }
      if (recent.has(font.family.toLowerCase())) {
        score -= 15 // anti-repetição forte para impedir uso repetido consecutivo
      }
      return { font, score }
    }).sort((a, b) => b.score - a.score)

    const primary = scored[0]!.font
    const secondary =
      scored.find((s) => s.font.id !== primary.id && s.font.category !== primary.category)?.font ??
      scored[1]!.font

    return {
      primary,
      secondary,
      rationale: `Tipografia selecionada para estilo "${input.musicalStyle}" e atmosfera "${input.emotionalMood}": título em ${primary.family} (${primary.category}, ${primary.license}) + apoio em ${secondary.family}, evitando repetição de famílias recentes.`,
    }
  }

  private ledgerPath(runtimeHomeOverride?: string | null): string {
    const paths = this.runtimeService.ensureLayout(runtimeHomeOverride)
    return path.join(paths.assetsDir, 'FONT_AND_RESOURCES_LEDGER.json')
  }

  private readLedger(runtimeHomeOverride?: string | null): {
    fonts: Record<string, PreparedFontRecord>
    resources: Record<string, LicensedGraphicResourceRecord>
  } {
    const file = this.ledgerPath(runtimeHomeOverride)
    if (fs.existsSync(file)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as {
          fonts?: Record<string, PreparedFontRecord>
          resources?: Record<string, LicensedGraphicResourceRecord>
        }
        return { fonts: parsed.fonts ?? {}, resources: parsed.resources ?? {} }
      } catch {
        /* fallback */
      }
    }
    return { fonts: {}, resources: {} }
  }

  private writeLedger(
    ledger: {
      fonts: Record<string, PreparedFontRecord>
      resources: Record<string, LicensedGraphicResourceRecord>
    },
    runtimeHomeOverride?: string | null,
  ): void {
    writeAtomicJsonFile(this.ledgerPath(runtimeHomeOverride), {
      schemaVersion: 1,
      updatedAt: new Date().toISOString(),
      ...ledger,
    })
  }

  /**
   * Prepara uma fonte autorizada (Google Fonts SIL OFL / Apache-2.0) no diretório isolado
   * `D:\AtlasStudio-CreativeRuntime\assets\fonts` sem modificar o Windows globalmente.
   */
  async prepareFontIsolated(input: {
    fontId: string
    runtimeHomeOverride?: string | null
    allowNetworkDownload?: boolean
    signal?: AbortSignal
  }): Promise<PreparedFontRecord> {
    const desc = CURATED_GOOGLE_FONTS_CATALOG.find(
      (f) => f.id === input.fontId || f.family.toLowerCase() === input.fontId.toLowerCase(),
    )
    if (!desc) {
      throw new Error(`Fonte não consta no catálogo SIL OFL / Apache-2.0 aprovado: "${input.fontId}".`)
    }

    const paths = this.runtimeService.ensureLayout(input.runtimeHomeOverride)
    const targetFile = path.join(paths.fontsDir, desc.fileName)
    let reusedLocal = false

    if (fs.existsSync(targetFile) && fs.statSync(targetFile).size > 4096) {
      reusedLocal = true
    } else {
      // Verifica se já existe no checkout local (ex.: InstrumentSerif)
      const localMirrors = [
        path.join(process.cwd(), 'src', 'renderer', 'assets', 'fonts', 'instrument-serif', desc.fileName),
        path.join('C:\\Projetos\\AtlasStudio-HyperFrames-PoC\\media', desc.fileName),
      ]
      const mirror = localMirrors.find((m) => fs.existsSync(m) && fs.statSync(m).size > 4096)
      if (mirror) {
        fs.copyFileSync(mirror, targetFile)
        reusedLocal = true
      } else {
        if (input.allowNetworkDownload === false) {
          throw new Error(`Fonte "${desc.family}" não está em cache local e download de rede está desabilitado.`)
        }
        const resp = await fetch(desc.ttfDownloadUrl, {
          redirect: 'follow',
          signal: input.signal,
          headers: { 'User-Agent': 'AtlasStudio-CreativeRuntime/1.0' },
        })
        if (!resp.ok) {
          throw new Error(`Falha ao baixar fonte "${desc.family}" (${resp.status}).`)
        }
        const buf = Buffer.from(await resp.arrayBuffer())
        if (buf.length < 4096) {
          throw new Error(`Arquivo de fonte inválido/vazio para "${desc.family}".`)
        }
        const tmp = `${targetFile}.${process.pid}.tmp`
        fs.writeFileSync(tmp, buf)
        fs.renameSync(tmp, targetFile)
      }
    }

    const record: PreparedFontRecord = {
      fontId: desc.id,
      family: desc.family,
      filePath: path.resolve(targetFile),
      license: desc.license,
      officialOrigin: desc.officialOrigin,
      sha256: sha256FileSync(targetFile) || '',
      fileSizeBytes: fs.statSync(targetFile).size,
      obtainedAt: new Date().toISOString(),
      reusedLocal,
      installedGloballyInOs: false,
    }

    const ledger = this.readLedger(input.runtimeHomeOverride)
    ledger.fonts[desc.id] = record
    this.writeLedger(ledger, input.runtimeHomeOverride)
    return record
  }

  /**
   * Registra uma LUT `.cube`, textura ou recurso gráfico licenciado validando licença comercial e integridade.
   */
  registerLicensedGraphicResource(input: {
    kind: LicensedGraphicResourceRecord['kind']
    name: string
    sourceFilePath: string
    origin: string
    author: string
    license: string
    attributionRequired?: boolean
    runtimeHomeOverride?: string | null
  }): LicensedGraphicResourceRecord {
    const licensePolicy = evaluateLicensePolicy(input.license, 'asset')
    if (licensePolicy === 'forbidden' || licensePolicy === 'restricted_non_commercial') {
      throw new Error(`RESOURCE_LICENSE_BLOCKED: Licença "${input.license}" incompatível com uso comercial.`)
    }
    const resolvedSrc = path.resolve(input.sourceFilePath)
    if (!fs.existsSync(resolvedSrc)) {
      throw new Error(`Arquivo de recurso não encontrado: ${resolvedSrc}`)
    }
    if (input.kind === 'lut_cube') {
      const text = fs.readFileSync(resolvedSrc, 'utf8')
      if (!/LUT_3D_SIZE|LUT_1D_SIZE/i.test(text)) {
        throw new Error('Arquivo LUT .cube inválido: cabeçalho LUT_3D_SIZE/LUT_1D_SIZE ausente.')
      }
    }

    const paths = this.runtimeService.ensureLayout(input.runtimeHomeOverride)
    const destDir = input.kind === 'lut_cube' ? paths.lutsDir : paths.texturesDir
    fs.mkdirSync(destDir, { recursive: true })
    const destPath = path.join(destDir, path.basename(resolvedSrc))
    if (path.resolve(destPath) !== resolvedSrc) {
      fs.copyFileSync(resolvedSrc, destPath)
    }

    const record: LicensedGraphicResourceRecord = {
      resourceId: `res_${crypto.createHash('sha256').update(`${input.kind}:${input.name}:${destPath}`).digest('hex').slice(0, 12)}`,
      kind: input.kind,
      name: input.name,
      filePath: path.resolve(destPath),
      origin: input.origin,
      author: input.author,
      license: input.license,
      commercialUseAllowed: true,
      attributionRequired: Boolean(input.attributionRequired || licensePolicy === 'conditional_attribution'),
      sha256: sha256FileSync(destPath) || '',
      registeredAt: new Date().toISOString(),
    }

    const ledger = this.readLedger(input.runtimeHomeOverride)
    ledger.resources[record.resourceId] = record
    this.writeLedger(ledger, input.runtimeHomeOverride)
    return record
  }

  listPreparedFonts(runtimeHomeOverride?: string | null): PreparedFontRecord[] {
    return Object.values(this.readLedger(runtimeHomeOverride).fonts)
  }

  listRegisteredGraphicResources(runtimeHomeOverride?: string | null): LicensedGraphicResourceRecord[] {
    return Object.values(this.readLedger(runtimeHomeOverride).resources)
  }
}

export const defaultTypographyAndResourcesService = new TypographyAndResourcesService()
