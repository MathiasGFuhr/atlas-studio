// Diz a qual revisão do Git o índice corresponde e o que mudou no disco desde então.
import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

export const git = (raiz, ...args) => execFileSync('git', ['-c', 'core.quotepath=false', ...args], { cwd: raiz, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] }).trimEnd()
export const sha256 = (arquivo) => crypto.createHash('sha256').update(fs.readFileSync(arquivo)).digest('hex')

export function revisaoAtual(raiz) {
  const [commit, data, assunto] = git(raiz, 'log', '-1', '--format=%H%n%cI%n%s').split('\n')
  return { commit, data, assunto, branch: git(raiz, 'branch', '--show-current') || '(sem branch)' }
}

/** Arquivos com mudança não commitada, inclusive novos e o destino das renomeações. */
export function arquivosAlterados(raiz, base = 'HEAD') {
  const linhas = (s) => s.split('\n').filter(Boolean)
  return [...new Set([...linhas(git(raiz, 'diff', '--name-only', base)), ...linhas(git(raiz, 'ls-files', '--others', '--exclude-standard'))])].sort()
}

/** O manifesto do Graphify guarda o mtime de cada arquivo lido: é a prova direta do que está no índice. */
export function arquivosDefasados(raiz, manifesto) {
  const alterados = []
  const removidos = []
  for (const [p, { mtime }] of Object.entries(manifesto)) {
    const s = fs.statSync(path.join(raiz, p), { throwIfNoEntry: false })
    if (!s) removidos.push(p)
    else if (Math.abs(s.mtimeMs / 1000 - mtime) > 0.01) alterados.push(p)
  }
  const novos = git(raiz, 'ls-files', '--cached', '--others', '--exclude-standard', '--', 'src', 'scripts', 'extensions').split('\n')
    .filter((p) => /\.([cm]?[jt]sx?|py)$/.test(p) && !manifesto[p] && fs.existsSync(path.join(raiz, p)))
  return { alterados, removidos, novos }
}

/** { arquivo: quantos commits "fix" o tocaram }, contando só o que ainda existe com esse nome. */
export function correcoesPorArquivo(raiz) {
  const contagem = {}
  for (const p of git(raiz, 'log', '-E', '--grep=^fix', '--name-only', '--format=').split('\n')) if (p) contagem[p] = (contagem[p] ?? 0) + 1
  return contagem
}
