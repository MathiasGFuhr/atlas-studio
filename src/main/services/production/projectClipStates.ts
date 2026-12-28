import fs from 'node:fs'
import path from 'node:path'
import type { ClipStates } from '../../../shared/projectClipState'
import { clipStep, type ClipStepPlan, type ClipStepVideo } from '../../../shared/projectClipStep'
import { exportedProjectIds, type ExportedVideoDeps } from '../musicInbox/exportedVideo'

function readJson(file: string): Record<string, any> | null {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, any>
  } catch {
    return null
  }
}

function entries(dir: string): fs.Dirent[] {
  return fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []
}

/** Leitura única das montagens e exportações; só lê arquivos, sem tocar em nada. */
export function projectClipStates(deps: {
  userData: string
  listEditorProjects: ExportedVideoDeps['listEditorProjects']
}): ClipStates {
  const states: ClipStates = {}
  const state = (id: string) => (states[id] ??= { previewId: null, exported: false })

  const previewRoot = path.join(deps.userData, 'atlas-preview')
  const newest = new Map<string, string>()
  for (const entry of entries(previewRoot)) {
    if (!entry.isDirectory()) continue
    const plan = readJson(path.join(previewRoot, entry.name, 'plan.json'))
    if (typeof plan?.sourceProjectId !== 'string') continue
    const flowId = plan.flowProjectId
    if (typeof flowId === 'string' && flowId !== plan.sourceProjectId) {
      Object.assign(state(flowId), { previewId: entry.name, montageOf: plan.sourceProjectId })
    }
    const updatedAt = String(plan.updatedAt ?? '')
    if (updatedAt < (newest.get(plan.sourceProjectId) ?? '')) continue
    newest.set(plan.sourceProjectId, updatedAt)
    const video = readJson(path.join(previewRoot, entry.name, 'video-production', 'state.json'))
    Object.assign(state(plan.sourceProjectId), { previewId: entry.name, step: clipStep(plan as ClipStepPlan, video as ClipStepVideo | null) })
  }

  for (const id of exportedProjectIds({ previewRoot, listEditorProjects: deps.listEditorProjects })) state(id).exported = true
  return states
}
