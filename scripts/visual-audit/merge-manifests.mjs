/**
 * Junta os manifestos parciais de `capture.cjs --only …` num único `manifest.json` (a captura mais recente de cada
 * cena × resolução vence) e lista as capturas sem manifesto.
 *
 *   node scripts/visual-audit/merge-manifests.mjs docs/visual-renaissance/etapa-1/capturas
 */
import fs from 'node:fs'
import path from 'node:path'

const dir = path.resolve(process.argv[2] ?? 'docs/visual-renaissance/etapa-1/capturas')
// Inclui o manifest.json existente (rodada completa ou junção anterior): cada cena carrega o próprio capturedAt.
const parts = fs
  .readdirSync(dir)
  .filter((f) => /^manifest(-.+)?\.json$/.test(f))
  .map((f) => ({ f, data: JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) }))

const byKey = new Map()
for (const { data } of parts) {
  for (const scene of data.scenes) {
    const entry = { ...scene, capturedAt: scene.capturedAt ?? data.capturedAt ?? '' }
    const key = `${scene.scene}@${scene.viewport}`
    const prev = byKey.get(key)
    if (!prev || entry.capturedAt.localeCompare(prev.capturedAt) >= 0) byKey.set(key, entry)
  }
}
const scenes = [...byKey.values()].sort((a, b) => a.scene.localeCompare(b.scene) || a.viewport.localeCompare(b.viewport))
const files = new Set(scenes.flatMap((s) => (s.shots ?? []).map((x) => x.file)))
const orphans = ['hd', 'fhd', 'qhd', 'uhd']
  .flatMap((d) => (fs.existsSync(path.join(dir, d)) ? fs.readdirSync(path.join(dir, d)).map((f) => `${d}/${f}`) : []))
  .filter((f) => !files.has(f))

const first = parts[0]?.data ?? {}
fs.writeFileSync(
  path.join(dir, 'manifest.json'),
  JSON.stringify({ electron: first.electron, chrome: first.chrome, scenes, orphans }, null, 1),
)
for (const { f } of parts) if (f !== 'manifest.json') fs.rmSync(path.join(dir, f))
console.log(`cenas×resoluções: ${scenes.length} · arquivos: ${files.size} · sem manifesto: ${orphans.length}`)
for (const s of scenes) if (s.log?.length || s.consoleErrors?.length || s.error) console.log('!', s.scene, s.viewport, s.log ?? '', s.error ?? '', (s.consoleErrors ?? []).length ? 'console' : '')
