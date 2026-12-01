/**
 * Prepara (sem GPU, sem custo) o experimento controlado de prompt vocal LTX A/B/C/D sobre cenas que já tiveram
 * problema de lipsync. Lê uma CÓPIA do banco (nunca o banco em uso), não altera nada no projeto.
 *
 * Uso:
 *   npx vite-node --config scripts/vite-node.empty.config.ts scripts/prepare-ltx-prompt-experiment.ts -- \
 *     --db <cópia do atlas-studio.db> --run <runId> --scenes V09,V03 --out <pasta do experimento> [--seed 20261201]
 *
 * Saída: <out>/experiment-plan.json com, por cena, frame aprovado, WAV de geração (mixagem), stem vocal (quando
 * preparado em <out>/stems/<sceneId>_vocal_stem.wav), seed fixa, duração injetada, offsets, FPS e o prompt
 * EXATO de cada braço, além da estimativa de custo.
 */
import fs from 'node:fs'
import path from 'node:path'
import initSqlJs from 'sql.js'
import {
  buildLtxControlledAbcdPlan,
  buildSpecializedLtxPerformancePrompt,
  inferLtxPerformanceMode,
} from '../src/shared/aiStudio/ltxPerformancePromptEngine'
import { relativeVocalIntervalsForWindow, resolveLtxDispatchPrompt } from '../src/shared/aiStudio/ltxDispatchPrompt'

function arg(name: string, fallback?: string): string {
  const i = process.argv.indexOf(`--${name}`)
  if (i >= 0 && process.argv[i + 1]) return process.argv[i + 1]!
  if (fallback !== undefined) return fallback
  throw new Error(`--${name} obrigatório`)
}

// Medições reais (01/12, RTX PRO 4500 Blackwell, Network Volume com modelos): V01 11,0 s em ~4,5 min; I01 5,8 s em
// ~1,5 min; provisionamento ~1,5 min. Estimativa conservadora por segundo de vídeo + provisionamento.
const GPU_USD_PER_HOUR = 0.72
const RENDER_MIN_PER_VIDEO_SEC = 4.5 / 11
const PROVISION_MIN = 2

async function main() {
  const dbPath = arg('db')
  const runId = arg('run')
  const sceneIds = arg('scenes').split(',').map((s) => s.trim()).filter(Boolean)
  const outDir = arg('out')
  const fixedSeed = Number(arg('seed', '20261201'))
  const SQL = await initSqlJs()
  const db = new SQL.Database(fs.readFileSync(dbPath))
  const rows = <T,>(sql: string, params: unknown[] = []): T[] => {
    const st = db.prepare(sql)
    st.bind(params as never)
    const out: T[] = []
    while (st.step()) out.push(st.getAsObject() as T)
    st.free()
    return out
  }
  const run = rows<{ project_id: string; lipsync_workflow_preset: string }>('SELECT * FROM ai_studio_runs WHERE id = ?', [runId])[0]
  if (!run) throw new Error(`run ${runId} não encontrado`)
  const track = rows<{ captions_json: string }>('SELECT captions_json FROM music_tracks WHERE project_id = ? LIMIT 1', [run.project_id])[0]
  const captions = JSON.parse(track?.captions_json || '[]') as Array<{ start: number; end: number; text: string }>

  const plans = []
  let totalVideoSec = 0
  for (const sid of sceneIds) {
    const scene = rows<Record<string, unknown>>(
      `SELECT * FROM ai_studio_scenes WHERE run_id = ? AND json_extract(payload_json, '$.sceneId') = ?`,
      [runId, sid],
    )[0]
    if (!scene) throw new Error(`cena ${sid} não encontrada`)
    const attrs = JSON.parse(String(scene.payload_json || '{}')) as Record<string, unknown>
    const n = Number(scene.scene_number)
    const frames = rows<{ local_path: string; version: number; approval_status: string }>(
      `SELECT local_path, version, approval_status FROM ai_studio_scene_assets
       WHERE run_id = ? AND scene_number = ? AND asset_role = 'frame_image' ORDER BY (approval_status = 'approved') DESC, version DESC`,
      [runId, n],
    )
    const frame = frames[0]
    const videos = rows<{ local_path: string }>(
      `SELECT local_path FROM ai_studio_scene_assets WHERE run_id = ? AND scene_number = ? AND asset_role = 'lipsync_video' ORDER BY version`,
      [runId, n],
    )
    const frameDir = frame ? path.dirname(path.dirname(frame.local_path)) : ''
    const pad = String(n).padStart(2, '0')
    const wav = path.join(frameDir, '01_Audio', `${pad}_scene_${pad}_gen.wav`)
    const stem = path.join(outDir, 'stems', `${sid}_vocal_stem.wav`)
    const genStart = Number(scene.gen_start)
    const genEnd = Number(scene.gen_end)
    const dur = Number((genEnd - genStart).toFixed(3))
    totalVideoSec += dur
    const lyric = String(attrs.lyricExcerpt || attrs.songExcerpt || '')
    const plan = buildLtxControlledAbcdPlan({
      sceneId: sid,
      sceneNumber: n,
      workflowPreset: run.lipsync_workflow_preset === 'ltx-2.3' ? 'ltx-2.3' : 'ltx-2.5',
      fixedSeed,
      startFramePath: frame?.local_path ?? '',
      currentPrompt: String(scene.ltx_prompt || ''),
      mode: inferLtxPerformanceMode({
        category: 'VOCAL_PERFORMANCE',
        intervalClass: String(scene.interval_class) as never,
        participants: (attrs.participants as string[]) ?? [],
        lyricExcerpt: lyric,
      }),
      vocalIntervals: relativeVocalIntervalsForWindow(captions, genStart, genEnd),
      lyricExcerpt: lyric,
      masterMixAudioPath: wav,
      isolatedVocalStemAudioPath: fs.existsSync(stem) ? stem : null,
      audioDurationSec: dur,
      editStartSec: Number(scene.edit_start),
      editEndSec: Number(scene.edit_end),
      genStartSec: genStart,
      genEndSec: genEnd,
      syncOffsetSec: Number(scene.sync_offset_sec),
      intensity: attrs.emotionalIntensity as never,
    })
    // B/C/D devem ser EXATAMENTE o que a produção envia agora (mesmo motor e mesmos campos da cena).
    const production = resolveLtxDispatchPrompt({
      scene: {
        sceneKind: String(scene.scene_kind),
        intervalClass: String(scene.interval_class),
        requiresLipSync: Boolean(scene.requires_lipsync),
        genStartSec: genStart,
        genEndSec: genEnd,
        ltxPrompt: String(scene.ltx_prompt || ''),
        attributes: attrs,
      },
      workflowPreset: run.lipsync_workflow_preset,
      captions,
    })
    const withLyrics = production.mode
      ? buildSpecializedLtxPerformancePrompt({
          mode: production.mode,
          workflowPreset: production.workflowPreset,
          baseVisualPrompt: String(scene.ltx_prompt || ''),
          vocalIntervals: production.vocalIntervals,
          generationDurationSec: Math.max(0.5, dur),
          intensity: attrs.emotionalIntensity as never,
          emotion: (attrs.emotionalExpression as string) || undefined,
          cameraMotion: (attrs.cameraMotion as string) || undefined,
          bodyMotion: (attrs.bodyMotion as string) || undefined,
          performerName: ((attrs.participants as string[]) ?? [])[0] ?? null,
          lyricExcerpt: lyric,
          experimentalIncludeLyrics: true,
        }).prompt
      : null
    for (const arm of plan.arms) {
      if (arm.armId === 'B_specialized_vocal_mix' || arm.armId === 'D1_specialized_vocal_isolated_stem') arm.prompt = production.prompt
      if ((arm.armId === 'C_specialized_vocal_lyrics_mix' || arm.armId === 'D2_specialized_vocal_lyrics_isolated_stem') && withLyrics)
        arm.prompt = withLyrics
    }
    plans.push({
      ...plan,
      productionPromptSource: production.source,
      activeVocalWindows: production.activeVocalWindows,
      vocalRestWindows: production.vocalRestWindows,
      frameVersion: frame?.version ?? null,
      frameApproval: frame?.approval_status ?? null,
      inputsExist: { frame: Boolean(frame && fs.existsSync(frame.local_path)), mixWav: fs.existsSync(wav), stem: fs.existsSync(stem) },
      previousVideos: videos.map((v) => v.local_path),
    })
  }

  const renderMin = (videos: number) => totalVideoSec * RENDER_MIN_PER_VIDEO_SEC * videos
  const phase1Min = PROVISION_MIN + renderMin(3) // A, B, C por cena
  const phase2Min = PROVISION_MIN + renderMin(1) // D: melhor prompt (B ou C) com a voz isolada
  const usd = (m: number) => Number(((m / 60) * GPU_USD_PER_HOUR).toFixed(2))
  const out = {
    preparedAtIso: new Date().toISOString(),
    status: 'prepared_awaiting_authorization',
    runId,
    fixedSeed,
    constants: 'Mesmo frame aprovado, mesmo WAV de geração, mesma seed, mesmo workflow/preset e parâmetros fixos; só o prompt (A/B/C) ou o áudio condicionante (D) muda.',
    phases: [
      { phase: 1, arms: ['A_current_prompt_mix', 'B_specialized_vocal_mix', 'C_specialized_vocal_lyrics_mix'], videos: sceneIds.length * 3, estimatedMinutes: Number(phase1Min.toFixed(1)), estimatedUsd: usd(phase1Min) },
      { phase: 2, arms: ['D: melhor de B/C + voz isolada (DSP centro estéreo)'], videos: sceneIds.length, estimatedMinutes: Number(phase2Min.toFixed(1)), estimatedUsd: usd(phase2Min) },
    ],
    gpu: { type: 'NVIDIA RTX PRO 4500 Blackwell', usdPerHour: GPU_USD_PER_HOUR, networkVolume: 'AtlasStudio-LTX25' },
    evaluation: 'Cada vídeo passa pelo Atlas LipSync QC (CPU local, perfil ltx25-singing-v1) + revisão humana lado a lado; Pod encerrado logo após cada fase.',
    scenes: plans,
  }
  fs.mkdirSync(outDir, { recursive: true })
  fs.writeFileSync(path.join(outDir, 'experiment-plan.json'), JSON.stringify(out, null, 2))
  console.log(JSON.stringify({ scenes: plans.map((p) => ({ sceneId: p.sceneId, dur: p.audioDurationSec, inputs: p.inputsExist })), phases: out.phases }, null, 2))
}

void main()
