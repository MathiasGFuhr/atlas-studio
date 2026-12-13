import { execFile } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'

const execProbe = promisify(execFile)
const PROBE_TIMEOUT_MS = 60_000

// Deixe o subprocesso atingir seu próprio timeout e devolver a falha antes do timeout do Vitest.
export const FLOWPILOT_PROBE_TEST_TIMEOUT_MS = PROBE_TIMEOUT_MS + 15_000

export function isolateFlowPilotProbeProfile(root: string): void {
  const file = path.join(root, 'dist', 'core', 'paths.js')
  const source = readFileSync(file, 'utf8')
  const envDefault = 'env: opts.env ?? process.env,'
  const homeDefault = 'home: opts.home ?? os.homedir(),'
  if (!source.includes(envDefault) || !source.includes(homeDefault)) {
    throw new Error('FlowPilot incompatível com o perfil de teste isolado')
  }
  writeFileSync(file, source
    .replace(envDefault, 'env: opts.env ?? {},')
    .replace(homeDefault, `home: opts.home ?? ${JSON.stringify(path.join(root, 'profile'))},`))
}

export async function runFlowPilotProbe(
  root: string,
  script: string,
  env: Record<string, string> = {},
): Promise<unknown> {
  const file = path.join(root, 'probe.mjs')
  writeFileSync(file, script)
  const { stdout } = await execProbe(process.execPath, [file], {
    env: { ...process.env, ...env },
    encoding: 'utf8',
    timeout: PROBE_TIMEOUT_MS,
  })
  return JSON.parse(stdout.trim().split('\n').at(-1) ?? '')
}
