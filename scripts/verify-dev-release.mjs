import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const yaml = require('js-yaml')

const version = JSON.parse(fs.readFileSync('package.json', 'utf8')).version
if (!/^\d+\.\d+\.\d+-dev\.\d+$/.test(version)) throw Error('Versão Dev inválida.')
const name = `AtlasStudioDev-Setup-${version}.exe`
const filename = path.join('release-dev', name)
const info = yaml.load(fs.readFileSync('release-dev/dev.yml', 'utf8'))
const file = info.files?.find(f => f.url === name)
const hash = crypto.createHash('sha512').update(fs.readFileSync(filename)).digest('base64')
if (info.version !== version || info.path !== name || info.sha512 !== hash ||
    !file || file.sha512 !== hash || file.size !== fs.statSync(filename).size ||
    fs.statSync(filename + '.blockmap').size <= 0) throw new Error('Manifesto ou instalador Dev inválido.')
const config = yaml.load(fs.readFileSync('release-dev/win-unpacked/resources/app-update.yml', 'utf8'))
if (config.provider !== 'github' || config.owner !== 'MathiasGFuhr' || config.repo !== 'atlas-studio' ||
    config.channel !== 'dev' || !String(config.updaterCacheDirName || '').includes('atlas-studio-dev')) {
  throw new Error('Canal ou cache do atualizador Dev incorreto.')
}
console.log(`Dev ${version}: instalador, SHA-512, blockmap e canal verificados.`)
