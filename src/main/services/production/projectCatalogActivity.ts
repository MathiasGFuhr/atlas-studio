import { getDb } from '../../db/database'
import { readCatalogFlowOwners } from '../../repositories/productionCenterRepository'
import type { ProjectActivityKind, ProjectCatalogActivities } from '../../../shared/projectCatalogActivity'

/** Only local, persisted queue state. No browser probe, provider request, file scan or job mutation. */
export function getProjectCatalogActivity(): ProjectCatalogActivities {
  const db = getDb()
  const result = new Map<string, Map<ProjectActivityKind, { running: number; queued: number }>>()
  function add(id: string, kind: ProjectActivityKind, state: 'running' | 'queued', count: number) {
    if (count <= 0) return
    let activity = result.get(id)
    if (!activity) { activity = new Map(); result.set(id, activity) }
    let counts = activity.get(kind)
    if (!counts) { counts = { running: 0, queued: 0 }; activity.set(kind, counts) }
    counts[state] += count
  }
  // Paused batches may finish already-submitted jobs, but pending work no longer counts as queued.
  const lip = db.prepare(`
    SELECT b.project_id, j.status, COUNT(*) AS n
    FROM comfy_batches b JOIN comfy_jobs j ON j.batch_id=b.id
    JOIN projects p ON p.id=b.project_id
    WHERE COALESCE(p.workspace,'music') != 'flow' AND p.project_type='music'
      AND ((b.status IN ('running','paused') AND j.status IN ('uploading','queued','downloading'))
        OR (b.status='running' AND j.status='pending'))
    GROUP BY b.project_id,j.status
  `).all() as { project_id:string; status:string; n:number }[]
  for (const row of lip) add(row.project_id,'lipsync',row.status==='pending'?'queued':'running',Number(row.n))
  // A scene in image-then-animate may currently be creating an image, not a video.
  // Use its actual phase; queued scenes with a chosen/approved frame are video work.
  const flow = db.prepare(`
    SELECT s.project_id,s.status,s.mode,
      CASE WHEN COALESCE(s.use_approved_image_id,'')!=''
        OR EXISTS (SELECT 1 FROM flow_video_assets a WHERE a.scene_id=s.id AND a.kind='generated_image'
          AND (a.deleted_at IS NULL OR a.deleted_at='') AND (a.approval_status='approved'
            OR (a.id=s.selected_image_asset_id AND a.approval_status!='rejected' AND b.approval_policy='auto_first_valid'))) THEN 1 ELSE 0 END AS has_frame,
      COUNT(*) AS n
    FROM flow_video_scenes s
    JOIN flow_video_batches b ON b.id=s.batch_id AND b.project_id=s.project_id
    JOIN projects p ON p.id=s.project_id
    WHERE (s.deleted_at IS NULL OR s.deleted_at='')
      AND ((s.status IN ('generating_image','generating_video') AND b.status IN ('running','paused','waiting_approval'))
        OR (s.status='queued' AND b.status='running' AND COALESCE(p.flow_status,'active')!='paused'))
    GROUP BY s.project_id,s.status,s.mode,has_frame
  `).all() as { project_id:string; status:string; mode:string; has_frame:number; n:number }[]
  const owners = readCatalogFlowOwners([...new Set(flow.map(row=>row.project_id))])
  for (const row of flow) {
    const owner = owners.get(row.project_id)
    if (!owner) continue
    const images = row.status==='generating_image' || (row.status==='queued' && (row.mode==='image_only' || (row.mode==='image_then_animate' && !row.has_frame)))
    add(owner,images?'images':'videos',row.status==='queued'?'queued':'running',Number(row.n))
  }
  return Object.fromEntries([...result].map(([id,activity])=>[id,Object.fromEntries(activity)]))
}
