import fs from 'node:fs'
import path from 'node:path'
import type { ClipStates, ProjectPublicationReadiness } from '../../../shared/projectClipState'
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

/** Leitura única das montagens, shows, exportações e prontidão de publicação; só lê arquivos e banco, sem tocar em nada. */
export function projectClipStates(deps: {
  userData: string
  listEditorProjects: ExportedVideoDeps['listEditorProjects']
  isAutomaticRunning?: (previewId: string) => boolean
  readPublicationReadiness?: (exportedIds: ReadonlySet<string>) => Record<string, ProjectPublicationReadiness>
}): ClipStates {
  const states: ClipStates = {}
  const state = (id: string) => (states[id] ??= { previewId: null, liveShow: false, exported: false })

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
    const automation = plan.automation
    const livePlan =
      deps.isAutomaticRunning &&
      automation &&
      ['analyzing', 'references', 'frames'].includes(automation.status) &&
      !deps.isAutomaticRunning(entry.name)
        ? { ...plan, automation: { ...automation, interrupted: true } }
        : plan
    Object.assign(state(plan.sourceProjectId), { previewId: entry.name, step: clipStep(livePlan as ClipStepPlan, video as ClipStepVideo | null) })
  }

  const liveRoot = path.join(deps.userData, 'live-director')
  for (const entry of entries(liveRoot)) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue
    const plan = readJson(path.join(liveRoot, entry.name))
    // Só abrir o Live Director não conta: precisa ter conceito, direção, referência ou lote.
    const started = plan && (plan.concept || plan.direction || plan.references?.length || Object.values(plan.flowLinks ?? {}).some((v) => typeof v === 'string' && v))
    if (started && typeof plan.projectId === 'string') state(plan.projectId).liveShow = true
  }

  const exported = exportedProjectIds({ previewRoot, listEditorProjects: deps.listEditorProjects })
  for (const id of exported) state(id).exported = true

  if (deps.readPublicationReadiness) {
    const readiness = deps.readPublicationReadiness(exported)
    for (const [id, publication] of Object.entries(readiness)) {
      state(id).publication = publication
    }
  }

  return states
}
