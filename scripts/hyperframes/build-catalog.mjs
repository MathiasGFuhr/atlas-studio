/**
 * Gera `resources/hyperframes-catalog/` a partir de um checkout de heygen-com/hyperframes (Apache-2.0).
 *
 *   node scripts/hyperframes/build-catalog.mjs <checkout-hyperframes> <pasta-com-node_modules/@fontsource*>
 *
 * Só roda quando a curadoria (`pieces.mjs`) muda. O app usa a pasta gerada, sem rede.
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { PIECES } from './pieces.mjs'

const [upstream, fontsRoot] = process.argv.slice(2).map((p) => path.resolve(p))
if (!upstream || !fontsRoot) throw new Error('Informe o checkout do HyperFrames e a pasta das fontes.')
const root = process.cwd()
const out = path.join(root, 'resources', 'hyperframes-catalog')

const variable = (pkg, weights, file) => ({ src: `@fontsource-variable/${pkg}/files/${file ?? `${pkg}-latin-wght-normal.woff2`}`, weights, license: `@fontsource-variable/${pkg}/LICENSE` })
const fixed = (pkg, weight) => ({ src: `@fontsource/${pkg}/files/${pkg}-latin-${weight}-normal.woff2`, weights: '100 900', license: `@fontsource/${pkg}/LICENSE` })
const FONTS = {
  Inter: variable('inter', '100 900'),
  Montserrat: variable('montserrat', '100 900'),
  Oswald: variable('oswald', '200 700'),
  'Playfair Display': variable('playfair-display', '400 900'),
  Cinzel: variable('cinzel', '400 900'),
  'JetBrains Mono': variable('jetbrains-mono', '100 800'),
  'Roboto Flex': variable('roboto-flex', '100 1000'),
  'Space Mono': fixed('space-mono', 700),
  'Archivo Black': fixed('archivo-black', 400),
  'League Gothic': fixed('league-gothic', 400),
  'Bebas Neue': fixed('bebas-neue', 400),
  Caveat: fixed('caveat', 700),
  Poppins: fixed('poppins', 700),
  Anton: fixed('anton', 400),
  'Instrument Serif': fixed('instrument-serif', 400),
  'Space Grotesk': variable('space-grotesk', '300 700'),
  Outfit: variable('outfit', '100 900'),
}

function replaceStrict(source, id, { find, replace, all }) {
  if (find instanceof RegExp) {
    if (!find.test(source)) throw new Error(`${id}: padrão não encontrado na peça de origem: ${find}`)
    return source.replace(find, () => replace)
  }
  if (!source.includes(find)) throw new Error(`${id}: trecho não encontrado na peça de origem: ${find.slice(0, 80)}`)
  return all ? source.split(find).join(replace) : source.replace(find, () => replace)
}

function readUpstreamVariables(source) {
  const m = source.match(/data-composition-variables=(['"])([\s\S]*?)\1/)
  if (!m) return []
  return JSON.parse(m[2].replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&'))
}

function buildParams(piece, source) {
  const hidden = new Set(piece.hide ?? [])
  const forced = {}
  const params = piece.params.map((p) => ({ ...p, via: 'token' }))
  if (piece.upstream) {
    for (const v of readUpstreamVariables(source)) {
      const over = piece.upstream[v.id] ?? {}
      if (hidden.has(v.id)) {
        if (over.default !== undefined) forced[v.id] = over.default
        continue
      }
      const options = v.options?.map((o) => String(o.value))
      const merged = {
        id: v.id, type: v.type, default: over.default ?? v.default, description: v.description ?? v.label,
        ...(options ? { options } : {}),
        ...((over.min ?? v.min) !== undefined ? { min: over.min ?? v.min } : {}),
        ...((over.max ?? v.max) !== undefined ? { max: over.max ?? v.max } : {}),
        ...(v.type === 'string' ? { maxLength: over.maxLength ?? 200 } : {}),
        via: 'variable',
      }
      params.push(merged)
    }
    for (const id of Object.keys(piece.upstream)) {
      if (!params.some((p) => p.id === id) && !(id in forced)) throw new Error(`${piece.id}: variável de origem inexistente: ${id}`)
    }
  }
  const themeText = { accentColor: 'Cor de destaque.', textColor: 'Cor do texto.', mutedColor: 'Cor da linha de apoio.' }
  for (const [id, def] of Object.entries(piece.theme ?? {})) params.push({ id, type: 'color', default: def, description: themeText[id], via: 'theme' })
  if (piece.titleFont) {
    params.push({ id: 'fontFamily', type: 'enum', default: piece.titleFont, options: Object.keys(FONTS), description: 'Fonte principal.', via: 'font' })
  }
  return { params, forced }
}

function toOfflineMarkup(piece, dir) {
  // Alguns efeitos vêm como trecho solto; nesses, a demonstração da peça já traz texto e animação montados.
  const file = path.join(dir, piece.fromDemo ? 'demo.html' : `${piece.id}.html`)
  const original = fs.readFileSync(file, 'utf8')
  let html = original
  for (const patch of piece.patches) html = replaceStrict(html, piece.id, patch)

  // O GSAP e as fontes vêm do Atlas; nenhuma peça busca nada na internet.
  const needsCustomEase = /CustomEase\.min\.js/.test(html)
  html = html.replace(/<script\s+src="https:\/\/cdn\.jsdelivr\.net\/npm\/gsap@[^"]+"\s*><\/script>/g, '')
  html = html.replace(/<link\b[^>]*fonts\.(?:googleapis|gstatic)\.com[^>]*>/g, '')
  html = html.replace(/<!--[\s\S]*?-->/g, '')
  html = html.replace(/url\((["']?)(?:\.\/)?((?:assets\/)?[\w./-]+\.(?:woff2|png|jpg|svg))\1\)/g, (_m, _q, rel) => {
    const mime = { '.woff2': 'font/woff2', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml' }[path.extname(rel)]
    if (!mime) throw new Error(`${piece.id}: recurso sem tipo conhecido: ${rel}`)
    return `url("data:${mime};base64,${fs.readFileSync(path.join(dir, rel)).toString('base64')}")`
  })
  html = html.replace(/\{\{asset:([\w.-]+)\}\}/g, (_m, name) => JSON.stringify(`data:image/png;base64,${fs.readFileSync(path.join(dir, name)).toString('base64')}`))
  if (piece.timing === 'elastic') html = html.replace(/data-duration="[\d.]+"/g, 'data-duration="{{dur}}"')

  const styles = [...html.matchAll(/<head[\s\S]*?<\/head>/g)].flatMap((h) => [...h[0].matchAll(/<style[^>]*>[\s\S]*?<\/style>/g)].map((s) => s[0]))
  const headScripts = [...html.matchAll(/<head[\s\S]*?<\/head>/g)].flatMap((h) => [...h[0].matchAll(/<script[^>]*>[\s\S]*?<\/script>/g)].map((s) => s[0]))
  let body = html.match(/<body[^>]*>([\s\S]*)<\/body>/)?.[1] ?? html
  const template = body.match(/^\s*<template>([\s\S]*)<\/template>\s*$/)
  if (template) body = template[1]
  // Estilos do Atlas por último, para valer sobre os da peça.
  if (piece.css) body += `\n<style>${piece.css}</style>`
  if (/<template>/.test(body)) throw new Error(`${piece.id}: template não desembrulhado`)

  // Os scripts da peça só rodam depois das fontes prontas (medidas de texto corretas).
  body = [...headScripts, body].join('\n').replace(/<script(?![^>]*\btype=)[^>]*>/g, '<script type="text/atlas-piece">')
  const markup = `${styles.join('\n')}\n${body}`.replace(/[ \t]+$/gm, '').replace(/\n{2,}/g, '\n').trim() + '\n'
  const external = markup.match(/(?:src|href)=["']https?:[^"']+|url\(["']?https?:[^)]+|(?:import|fetch)\s*\(?\s*["']https?:[^"']+/)
  if (external) throw new Error(`${piece.id}: ainda depende da internet: ${external[0]}`)
  return { markup, original, needsCustomEase }
}

fs.rmSync(out, { recursive: true, force: true })
for (const d of ['pieces', 'fonts', 'lib']) fs.mkdirSync(path.join(out, d), { recursive: true })

const fonts = Object.entries(FONTS).map(([family, f]) => {
  const file = `${family.toLowerCase().replace(/\s+/g, '-')}.woff2`
  fs.copyFileSync(path.join(fontsRoot, 'node_modules', f.src), path.join(out, 'fonts', file))
  fs.copyFileSync(path.join(fontsRoot, 'node_modules', f.license), path.join(out, 'fonts', file.replace('.woff2', '.LICENSE.txt')))
  return { family, file, weights: f.weights }
})
fs.copyFileSync(path.join(root, 'node_modules/gsap/dist/gsap.min.js'), path.join(out, 'lib/gsap.min.js'))
fs.copyFileSync(path.join(root, 'node_modules/gsap/dist/CustomEase.min.js'), path.join(out, 'lib/CustomEase.min.js'))
fs.copyFileSync(path.join(upstream, 'LICENSE'), path.join(out, 'LICENSE'))

const ROLE = { lyrics: 'title_overlay', lower_third: 'title_overlay', title: 'title_overlay', overlay: 'effect_overlay', transition: 'effect_overlay', background: 'full_frame' }
const pieces = PIECES.map((piece) => {
  const dir = path.join(upstream, 'registry', piece.kind, piece.id)
  const { markup, original, needsCustomEase } = toOfflineMarkup(piece, dir)
  fs.writeFileSync(path.join(out, 'pieces', `${piece.id}.html`), markup)
  const { params, forced } = buildParams(piece, original)
  return {
    id: piece.id, name: piece.name, category: piece.category, description: piece.description, tags: piece.tags,
    role: piece.role ?? ROLE[piece.category], transparent: (piece.role ?? ROLE[piece.category]) !== 'full_frame',
    orientations: piece.vertical ? ['horizontal', 'vertical'] : ['horizontal'], fluid: Boolean(piece.vertical),
    timing: piece.timing, ...(piece.timing === 'hold' ? { nativeDuration: piece.native, inEnd: piece.inEnd, outLen: piece.outLen } : {}),
    defaultDuration: piece.defaultDuration, minDuration: piece.minDuration ?? (piece.timing === 'hold' ? Number((piece.inEnd + piece.outLen).toFixed(2)) : 1.5), maxDuration: piece.maxDuration ?? 15,
    ...(piece.renderHeight ? { renderHeight: piece.renderHeight } : {}),
    fonts: piece.fonts, titleFont: piece.titleFont, libs: ['gsap', ...(needsCustomEase ? ['CustomEase'] : [])],
    ...(piece.fadeOut ? { fadeOut: piece.fadeOut } : {}),
    fit: piece.fit ?? [], params, forcedVariables: forced,
    source: `https://github.com/heygen-com/hyperframes/tree/main/registry/${piece.kind}/${piece.id}`,
  }
})
const upstreamCommit = execFileSync('git', ['-C', upstream, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
fs.writeFileSync(path.join(out, 'catalog.json'), JSON.stringify({ schemaVersion: 1, upstream: 'heygen-com/hyperframes', upstreamCommit, license: 'Apache-2.0', fonts, pieces }, null, 2) + '\n')
fs.writeFileSync(path.join(out, 'NOTICE.md'), `# Catálogo HyperFrames do Atlas

Peças adaptadas de [heygen-com/hyperframes](https://github.com/heygen-com/hyperframes) (commit \`${upstreamCommit}\`), licença Apache-2.0 (\`LICENSE\`).

Mudanças do Atlas: remoção de CDN, textos, cores e fontes editáveis, duração ajustável e fundo transparente nas sobreposições.

- **GSAP** (\`lib/\`): GSAP Standard "No Charge" License, https://gsap.com/standard-license
- **Fontes** (\`fonts/\`): licença de cada família no arquivo \`.LICENSE.txt\` ao lado.

Pasta gerada por \`scripts/hyperframes/build-catalog.mjs\`. Mude a curadoria em \`scripts/hyperframes/pieces.mjs\`.
`)
console.log(`${pieces.length} peças, commit ${upstreamCommit.slice(0, 7)}`)
