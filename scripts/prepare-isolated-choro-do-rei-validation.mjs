/**
 * Prepara ambiente 100% isolado de validação operacional para "O Primeiro Choro do Rei" (Seção 25).
 *
 * - Copia apenas o banco SQLite piloto para `D:\AtlasStudio-CreativeRuntime\validation-runs\o-primeiro-choro-do-rei-expansion\user-data`.
 * - Jamais modifica `C:\Projetos\AtlasStudio-Piloto` nem mídias originais em disco.
 * - Jamais dispara gerações externas pagas ou gratuitas no Google Flow (aguarda autorização explícita do usuário na UI real do Editor).
 * - Reconcilia o vínculo remoto Flow (`Atlas AI Studio — O Primeiro Choro do Rei`) na cópia isolada e pré-configura
 *   a meta de 6 novos B-rolls cinematográficos na seção EXPANSÃO CINEMATOGRÁFICA do Editor.
 */

import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const initSqlJs = require('sql.js')

const SOURCE_DB = path.resolve(
  process.env.ATLAS_PILOT_DB_PATH || 'C:/Projetos/AtlasStudio-Piloto/user-data/atlas-studio.db',
)
const TARGET_ROOT = path.resolve(
  process.env.ATLAS_ISOLATED_VALIDATION_DIR ||
    'D:/AtlasStudio-CreativeRuntime/validation-runs/o-primeiro-choro-do-rei-expansion',
)
const TARGET_USER_DATA = path.join(TARGET_ROOT, 'user-data')
const TARGET_WORKSPACE = path.join(TARGET_ROOT, 'workspace')
const TARGET_DB = path.join(TARGET_USER_DATA, 'atlas-studio.db')
const MANIFEST_PATH = path.join(TARGET_ROOT, 'VALIDATION_PREP_MANIFEST.json')

async function main() {
  if (!fs.existsSync(SOURCE_DB)) {
    console.error(`[prepare-isolated] Banco piloto não encontrado em: ${SOURCE_DB}`)
    process.exit(1)
  }

  fs.mkdirSync(TARGET_USER_DATA, { recursive: true })
  fs.mkdirSync(TARGET_WORKSPACE, { recursive: true })
  fs.copyFileSync(SOURCE_DB, TARGET_DB)

  const SQL = await initSqlJs()
  const db = new SQL.Database(fs.readFileSync(TARGET_DB))

  const queryAll = (sql, params = []) => {
    const stmt = db.prepare(sql)
    stmt.bind(params)
    const rows = []
    while (stmt.step()) rows.push(stmt.getAsObject())
    stmt.free()
    return rows
  }

  const runs = queryAll(
    `SELECT r.id, r.owner_user_id, r.project_id, p.name, r.editor_project_id, r.broll_model, r.image_model,
            r.production_config_json, r.workspace_folder_path
     FROM ai_studio_runs r
     JOIN projects p ON p.id = r.project_id
     WHERE p.name LIKE '%Primeiro Choro%'
     ORDER BY r.updated_at DESC
     LIMIT 1`,
  )

  if (runs.length === 0) {
    console.error('[prepare-isolated] Produção "O Primeiro Choro do Rei" não localizada no banco.')
    db.close()
    process.exit(1)
  }

  const run = runs[0]
  const refGraphs = queryAll(
    `SELECT flow_project_id, flow_project_title FROM ai_studio_reference_graphs WHERE run_id = ?`,
    [run.id],
  )
  const flowProjectId = refGraphs[0]?.flow_project_id ?? null
  const flowProjectTitle = refGraphs[0]?.flow_project_title ?? `Atlas AI Studio — ${run.name}`

  const existingConfig = (() => {
    try {
      return JSON.parse(run.production_config_json || '{}')
    } catch {
      return {}
    }
  })()

  const nextConfig = {
    ...existingConfig,
    editingDirectorProvider: existingConfig.editingDirectorProvider || 'claude',
    editingDirectorAutonomyMode: 'autonomous_direction',
    creativeFreedom: {
      allowWebResearch: false,
      allowExternalStockMedia: true,
      allowPersonalLibrary: true,
      allowFlowNewImages: true,
      allowFlowComplementaryScenes: true,
      allowComfyAdditionalTakes: false,
      allowLocalCustomCompositions: true,
      brollExpansionQuantityMode: 'custom',
      brollExpansionCustomCount: 6,
    },
  }

  const now = new Date().toISOString()
  db.run(
    `UPDATE ai_studio_runs SET production_config_json = ?, updated_at = ? WHERE id = ?`,
    [JSON.stringify(nextConfig), now, run.id],
  )

  if (flowProjectId) {
    db.run(
      `INSERT INTO ai_studio_flow_project_bindings (
        run_id, owner_user_id, project_id, flow_project_id, flow_project_url, flow_project_title,
        account_id, model_config_json, job_ids_json, media_ids_json, history_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, '[]', '[]', ?, ?, ?)
      ON CONFLICT(run_id) DO UPDATE SET
        flow_project_id = COALESCE(excluded.flow_project_id, flow_project_id),
        flow_project_url = COALESCE(excluded.flow_project_url, flow_project_url),
        flow_project_title = COALESCE(excluded.flow_project_title, flow_project_title),
        updated_at = excluded.updated_at`,
      [
        run.id,
        run.owner_user_id || 'local_default',
        run.project_id,
        flowProjectId,
        `https://flow.google.com/project/${flowProjectId}?hl=en`,
        flowProjectTitle,
        JSON.stringify({ brollModel: run.broll_model, imageModel: run.image_model }),
        JSON.stringify([{ atIso: now, event: 'isolated_validation_binding_reconciled' }]),
        now,
        now,
      ],
    )
  }

  const epRows = run.editor_project_id
    ? queryAll(`SELECT id, name, timeline_json FROM editor_projects WHERE id = ?`, [run.editor_project_id])
    : []
  const tl = epRows[0] ? JSON.parse(epRows[0].timeline_json || '{}') : null
  const provisionalScenes = Array.isArray(tl?.clips)
    ? tl.clips.filter((c) => c.aiSlot?.slotStatus === 'provisional').map((c) => c.aiSlot.sceneId)
    : []

  fs.writeFileSync(TARGET_DB, Buffer.from(db.export()))
  db.close()

  const manifest = {
    preparedAt: now,
    realFlowGenerationsExecuted: 0,
    requiresExplicitUserAuthorizationForLiveFlow: true,
    sourcePilotDbUntouched: SOURCE_DB,
    isolatedUserDataDir: TARGET_USER_DATA,
    isolatedDbPath: TARGET_DB,
    production: {
      name: run.name,
      runId: run.id,
      projectId: run.project_id,
      editorProjectId: run.editor_project_id,
      workspaceFolderPath: run.workspace_folder_path,
      brollModel: run.broll_model,
      imageModel: run.image_model,
      boundRemoteFlowProjectId: flowProjectId,
      boundRemoteFlowProjectTitle: flowProjectTitle,
      provisionalStaticScenes: provisionalScenes,
      configuredExpansionTarget: {
        quantityMode: 'custom',
        customCount: 6,
        allowFlowNewImages: true,
        allowFlowComplementaryScenes: true,
      },
    },
    liveLaunchInstructionsPowerShell: [
      `Set-Location 'C:\\Projetos\\AtlasStudio-dev'`,
      `$env:ATLAS_USER_DATA_DIR = '${TARGET_USER_DATA}'`,
      `$env:ATLAS_WORKSPACE_ROOT = '${TARGET_WORKSPACE}'`,
      `# Abrir Electron compilado, navegar até o Editor -> "${run.name}", confirmar EXPANSÃO CINEMATOGRÁFICA (6 novos B-rolls) e clicar em "Direção Cinematográfica Aberta (100% IA)" após autorização explícita.`,
    ],
  }

  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2), 'utf8')
  console.log(JSON.stringify(manifest, null, 2))
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
