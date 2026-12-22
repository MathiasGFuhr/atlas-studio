#!/usr/bin/env node
/**
 * Harness comparativo controlado LTX-2.3: HQ-A (1600×896) vs HQ-B (1920×1088) vs HQ-C DEV (Experimental).
 *
 * Mantém IMAGEM, ÁUDIO, PROMPT e SEED 100% IDÊNTICOS entre os presets avaliados.
 * Por segurança financeira (AGENTS.md), o padrão é `--dry-run` (zero chamadas de rede ou gasto de GPU).
 * Somente com `--execute --comfy-url <url>` explicitamente informado pelo usuário ele envia jobs ao ComfyUI.
 *
 * Uso (dry-run offline — sem GPU):
 *   node scripts/ltx-hq-compare-benchmark.mjs --image frame.png --audio cut.wav --prompt "..." --seed 4202026 --duration 8
 *
 * Uso (execução real após autorização explícita do usuário):
 *   node scripts/ltx-hq-compare-benchmark.mjs --execute --comfy-url https://<pod>-8188.proxy.runpod.net \
 *     --auth "admin:comfyui_password" --hourly-usd 0.79 --image frame.png --audio cut.wav --prompt "..." --seed 4202026 --duration 8 --out-dir ./benchmark-out
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')

const PRESET_FILES = {
  'ltx-2.3-hq-a': 'src/shared/workflows/ltx-2.3-hq-a-ia2v.api.json',
  'ltx-2.3-hq-b': 'src/shared/workflows/ltx-2.3-hq-b-ia2v.api.json',
  'ltx-2.3-hq-c': 'src/shared/workflows/ltx-2.3-hq-c-ia2v.api.json',
  'ltx-2.3': 'src/shared/workflows/ltx-2.3-ia2v.api.json',
}

function parseArgs(argv) {
  const opts = {
    execute: false,
    comfyUrl: '',
    auth: '',
    image: 'reference_frame.png',
    audio: 'reference_audio.wav',
    prompt:
      'A singer performs passionately in warm cinematic concert lighting, accurate natural lip-sync, breathing motion, subtle stabilized dolly push-in.',
    seed: 4202026,
    duration: 8,
    hourlyUsd: 0.79,
    presets: ['ltx-2.3-hq-a', 'ltx-2.3-hq-b', 'ltx-2.3-hq-c'],
    outDir: path.join(ROOT, 'benchmark-ltx-hq'),
  }
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]
    if (a === '--execute') opts.execute = true
    else if (a === '--comfy-url') opts.comfyUrl = String(argv[++i] ?? '').replace(/\/+$/, '')
    else if (a === '--auth') opts.auth = String(argv[++i] ?? '')
    else if (a === '--image') opts.image = String(argv[++i] ?? opts.image)
    else if (a === '--audio') opts.audio = String(argv[++i] ?? opts.audio)
    else if (a === '--prompt') opts.prompt = String(argv[++i] ?? opts.prompt)
    else if (a === '--seed') opts.seed = Number(argv[++i] ?? opts.seed)
    else if (a === '--duration') opts.duration = Number(argv[++i] ?? opts.duration)
    else if (a === '--hourly-usd') opts.hourlyUsd = Number(argv[++i] ?? opts.hourlyUsd)
    else if (a === '--out-dir') opts.outDir = path.resolve(String(argv[++i] ?? opts.outDir))
    else if (a === '--presets') {
      opts.presets = String(argv[++i] ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s in PRESET_FILES)
    }
  }
  return opts
}

function compileWorkflow(preset, { imageName, audioName, prompt, seed, duration }) {
  const filePath = path.join(ROOT, PRESET_FILES[preset])
  const wf = JSON.parse(fs.readFileSync(filePath, 'utf8'))
  wf['269'].inputs.image = imageName
  wf['276'].inputs.audio = audioName
  wf['340:319'].inputs.value = prompt
  wf['340:331'].inputs.value = duration
  wf['340:285'].inputs.noise_seed = seed
  wf['340:286'].inputs.noise_seed = seed + 1
  wf['340:349'].inputs.value = false
  wf['341'].inputs.filename_prefix = `benchmark/${preset}_seed${seed}`
  return wf
}

function summarizeWorkflow(preset, wf) {
  const width = wf['340:330']?.inputs?.value ?? null
  const height = wf['340:324']?.inputs?.value ?? null
  const stage1Scheduler = wf['340:308']
  const stage1Steps =
    stage1Scheduler?.class_type === 'LTXVScheduler'
      ? Number(stage1Scheduler.inputs.steps)
      : String(stage1Scheduler?.inputs?.sigmas ?? '')
          .split(',')
          .filter(Boolean).length - 1
  const stage2Steps =
    String(wf['340:289']?.inputs?.sigmas ?? '')
      .split(',')
      .filter(Boolean).length - 1
  const stage1Cfg = wf['340:315']?.inputs?.cfg ?? null
  const hasStg = Boolean(wf['340:352'])
  const hasModality = Boolean(wf['340:353'])
  const passesPerStepStage1 = stage1Cfg > 1 ? 2 + (hasStg ? 1 : 0) + (hasModality ? 1 : 0) : 1
  const totalNfesStage1 = stage1Steps * passesPerStepStage1
  const requiredNodes = [...new Set(Object.values(wf).map((n) => n.class_type))].sort()
  return {
    preset,
    resolution: `${width}x${height}`,
    stage1Latent: `${Math.floor(width / 2)}x${Math.floor(height / 2)}`,
    longerEdge: wf['340:294']?.inputs?.longer_edge ?? null,
    stage1Steps,
    stage1Cfg,
    passesPerStepStage1,
    totalNfesStage1,
    stage2Steps,
    hasStg,
    hasModality,
    hasRescaleCfg: Boolean(wf['340:351']),
    audioNoiseMaskValue: wf['340:333']?.inputs?.value ?? null,
    requiredNodesCount: requiredNodes.length,
    requiredNodes,
  }
}

function authHeaders(auth) {
  if (!auth) return {}
  if (auth.includes(':')) {
    return { Authorization: `Basic ${Buffer.from(auth, 'utf8').toString('base64')}` }
  }
  return { Authorization: `Bearer ${auth}` }
}

async function uploadFile(baseUrl, auth, endpoint, filePath, fieldName) {
  const bytes = fs.readFileSync(filePath)
  const form = new FormData()
  form.append(fieldName, new Blob([bytes]), path.basename(filePath))
  form.append('overwrite', 'true')
  const res = await fetch(`${baseUrl}${endpoint}`, {
    method: 'POST',
    headers: authHeaders(auth),
    body: form,
  })
  if (!res.ok) throw new Error(`Upload falhou (${res.status}): ${await res.text()}`)
  const json = await res.json()
  return json.subfolder ? `${json.subfolder}/${json.name}` : json.name
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  const results = []

  if (!opts.execute) {
    for (const preset of opts.presets) {
      const wf = compileWorkflow(preset, {
        imageName: path.basename(opts.image),
        audioName: path.basename(opts.audio),
        prompt: opts.prompt,
        seed: opts.seed,
        duration: opts.duration,
      })
      results.push(summarizeWorkflow(preset, wf))
    }
    console.log(
      JSON.stringify(
        {
          mode: 'dry_run',
          identicalInputs: {
            image: opts.image,
            audio: opts.audio,
            prompt: opts.prompt,
            seed: opts.seed,
            durationSec: opts.duration,
            frames: opts.duration * 24 + 1,
          },
          presets: results,
        },
        null,
        2,
      ),
    )
    return
  }

  if (!opts.comfyUrl) {
    throw new Error('Informe --comfy-url https://<pod>-8188.proxy.runpod.net ao usar --execute.')
  }
  if (!fs.existsSync(opts.image) || !fs.existsSync(opts.audio)) {
    throw new Error('Os arquivos --image e --audio precisam existir no disco para execução real.')
  }

  fs.mkdirSync(opts.outDir, { recursive: true })
  const headers = authHeaders(opts.auth)

  const statsRes = await fetch(`${opts.comfyUrl}/system_stats`, { headers })
  if (!statsRes.ok) throw new Error(`/system_stats falhou: ${statsRes.status}`)
  const systemStats = await statsRes.json()

  const infoRes = await fetch(`${opts.comfyUrl}/object_info`, { headers })
  if (!infoRes.ok) throw new Error(`/object_info falhou: ${infoRes.status}`)
  const objectInfo = await infoRes.json()

  // Validação prévia de nós antes de gastar GPU
  for (const preset of opts.presets) {
    const wf = compileWorkflow(preset, {
      imageName: path.basename(opts.image),
      audioName: path.basename(opts.audio),
      prompt: opts.prompt,
      seed: opts.seed,
      duration: opts.duration,
    })
    const missing = [...new Set(Object.values(wf).map((n) => n.class_type))].filter((t) => !(t in objectInfo))
    if (missing.length > 0) {
      throw new Error(`Preset ${preset} incompatível com este Pod — nós ausentes: ${missing.join(', ')}`)
    }
  }

  const uploadedImage = await uploadFile(opts.comfyUrl, opts.auth, '/upload/image', opts.image, 'image')
  const uploadedAudio = await uploadFile(opts.comfyUrl, opts.auth, '/upload/image', opts.audio, 'image')

  for (const preset of opts.presets) {
    const wf = compileWorkflow(preset, {
      imageName: uploadedImage,
      audioName: uploadedAudio,
      prompt: opts.prompt,
      seed: opts.seed,
      duration: opts.duration,
    })
    const summary = summarizeWorkflow(preset, wf)
    const startedMs = Date.now()
    const submitRes = await fetch(`${opts.comfyUrl}/prompt`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: wf }),
    })
    if (!submitRes.ok) throw new Error(`Falha ao enviar ${preset}: ${submitRes.status} ${await submitRes.text()}`)
    const { prompt_id: promptId } = await submitRes.json()

    let historyEntry = null
    let peakVramUsedBytes = 0
    while (!historyEntry) {
      await new Promise((r) => setTimeout(r, 3000))
      const liveStats = await fetch(`${opts.comfyUrl}/system_stats`, { headers })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null)
      const dev0 = liveStats?.devices?.[0]
      if (dev0 && typeof dev0.vram_total === 'number' && typeof dev0.vram_free === 'number') {
        peakVramUsedBytes = Math.max(peakVramUsedBytes, dev0.vram_total - dev0.vram_free)
      }
      const histRes = await fetch(`${opts.comfyUrl}/history/${promptId}`, { headers })
      if (histRes.ok) {
        const hist = await histRes.json()
        if (hist[promptId]) historyEntry = hist[promptId]
      }
    }

    const elapsedSec = Number(((Date.now() - startedMs) / 1000).toFixed(2))
    const estimatedCostUsd = Number(((elapsedSec / 3600) * opts.hourlyUsd).toFixed(4))
    const outputs = Object.values(historyEntry.outputs ?? {}).flatMap((o) => [
      ...(o.videos ?? []),
      ...(o.gifs ?? []),
      ...(o.images ?? []),
    ])
    const videoOut = outputs.find((f) => /\.(mp4|webm|mov)$/i.test(f.filename ?? ''))
    let savedPath = null
    if (videoOut) {
      const qs = new URLSearchParams({
        filename: videoOut.filename,
        subfolder: videoOut.subfolder ?? '',
        type: videoOut.type ?? 'output',
      })
      const dl = await fetch(`${opts.comfyUrl}/view?${qs.toString()}`, { headers })
      if (dl.ok) {
        savedPath = path.join(opts.outDir, `${preset}_seed${opts.seed}${path.extname(videoOut.filename) || '.mp4'}`)
        fs.writeFileSync(savedPath, Buffer.from(await dl.arrayBuffer()))
      }
    }

    results.push({
      ...summary,
      promptId,
      elapsedSec,
      peakVramGb: peakVramUsedBytes > 0 ? Number((peakVramUsedBytes / 1024 ** 3).toFixed(2)) : null,
      estimatedCostUsd,
      savedPath,
    })
  }

  const reportPath = path.join(opts.outDir, `comparison_seed${opts.seed}.json`)
  const report = {
    mode: 'executed',
    gpu: systemStats?.devices?.[0]?.name ?? null,
    comfyVersion: systemStats?.system?.comfyui_version ?? null,
    hourlyUsd: opts.hourlyUsd,
    identicalInputs: {
      image: opts.image,
      audio: opts.audio,
      prompt: opts.prompt,
      seed: opts.seed,
      durationSec: opts.duration,
    },
    results,
  }
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8')
  console.log(JSON.stringify(report, null, 2))
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(1)
})
