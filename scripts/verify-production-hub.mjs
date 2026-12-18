import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(import.meta.url)
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-hub-report-'))
const reportPath = path.join(temp, 'result.json')
try {
  const env = { ...process.env, ATLAS_PRODUCTION_HUB_REPORT: reportPath }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawnSync(require('electron'), [path.join(root, 'scripts', 'test-production-hub.cjs')], {
    cwd: root, env, stdio: 'inherit', windowsHide: true, timeout: 60000,
  })
  let report = null
  if (fs.existsSync(reportPath)) report = JSON.parse(fs.readFileSync(reportPath, 'utf8'))
  console.log('[production-hub-report]', JSON.stringify(report))
  if (child.error || child.status !== 0 || report?.ok !== true || report.widths?.length !== 5 || report.actions?.length !== 11) {
    throw new Error('Production hub regression failed: ' + (report?.error ?? child.error?.message ?? 'missing positive report (exit ' + child.status + ')'))
  }
} finally {
  fs.rmSync(temp, { recursive: true, force: true })
}
