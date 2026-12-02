import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const POC_ROOT = 'C:\\Projetos\\AtlasStudio-HyperFrames-PoC'
const HF_BIN = path.join(POC_ROOT, 'node_modules', 'hyperframes', 'bin', 'hyperframes.mjs')
const FFMPEG8_DIR = 'C:\\Projetos\\AtlasStudio-Whisper8-PoC\\runtime\\ffmpeg-8.1.1\\ffmpeg-8.1.1-full_build\\bin'
const FFPROBE8 = path.join(FFMPEG8_DIR, 'ffprobe.exe')
const ATLAS_FFMPEG = 'C:\\Projetos\\AtlasStudio-dev\\node_modules\\ffmpeg-static\\ffmpeg.exe'

const DEMOS_DIR = path.join(POC_ROOT, 'demos')
const RENDERS_DIR = path.join(POC_ROOT, 'renders')
const FRAMES_DIR = path.join(POC_ROOT, 'frames')
const MEDIA_DIR = path.join(POC_ROOT, 'media')

fs.mkdirSync(RENDERS_DIR, { recursive: true })
fs.mkdirSync(FRAMES_DIR, { recursive: true })

function envWithFfmpeg8() {
  return {
    ...process.env,
    PATH: `${FFMPEG8_DIR};${process.env.PATH || ''}`,
  }
}

function sampleGpu() {
  try {
    const out = execFileSync(
      'nvidia-smi',
      ['--query-gpu=utilization.gpu,memory.used,memory.total', '--format=csv,noheader,nounits'],
      { encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] },
    ).trim()
    const [util, memUsed, memTotal] = out.split(',').map((s) => Number(s.trim()))
    if (Number.isFinite(util)) return { gpuUtilPct: util, vramUsedMb: memUsed, vramTotalMb: memTotal }
  } catch {
    // ignore if nvidia-smi unavailable
  }
  return null
}

function sampleProcessTree(rootPid) {
  try {
    const ps = `
      $all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, WorkingSetSize, KernelModeTime, UserModeTime, Name
      $byParent = @{}
      foreach ($p in $all) {
        $pp = [int]$p.ParentProcessId
        if (-not $byParent.ContainsKey($pp)) { $byParent[$pp] = @() }
        $byParent[$pp] += $p
      }
      $byPid = @{}
      foreach ($p in $all) { $byPid[[int]$p.ProcessId] = $p }
      $seen = New-Object System.Collections.Generic.HashSet[int]
      $q = New-Object System.Collections.Generic.Queue[int]
      $q.Enqueue(${rootPid})
      $ws = [double]0
      $cpu100ns = [double]0
      $count = 0
      $chromeCount = 0
      while ($q.Count -gt 0) {
        $id = $q.Dequeue()
        if (-not $seen.Add($id)) { continue }
        if ($byPid.ContainsKey($id)) {
          $proc = $byPid[$id]
          $ws += [double]$proc.WorkingSetSize
          $cpu100ns += ([double]$proc.KernelModeTime + [double]$proc.UserModeTime)
          $count++
          if ($proc.Name -match 'chrome') { $chromeCount++ }
        }
        if ($byParent.ContainsKey($id)) {
          foreach ($child in $byParent[$id]) { $q.Enqueue([int]$child.ProcessId) }
        }
      }
      Write-Output ("$count,$([math]::Round($ws / 1MB, 1)),$([math]::Round($cpu100ns / 10000000, 3)),$chromeCount")
    `
    const out = execFileSync('powershell', ['-NoProfile', '-Command', ps], {
      encoding: 'utf8',
      timeout: 3500,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
    const [procCount, ramMb, cpuSec, chromeCount] = out.split(',').map(Number)
    if (Number.isFinite(ramMb)) return { procCount, ramMb, cpuSec, chromeCount }
  } catch {
    // ignore transient sampling errors
  }
  return null
}

function probeMedia(filePath, isWebmAlpha = false) {
  const args = [
    '-v',
    'error',
    ...(isWebmAlpha ? ['-c:v', 'libvpx-vp9'] : []),
    '-count_frames',
    '-show_entries',
    'format=duration,size:stream=codec_type,codec_name,pix_fmt,width,height,r_frame_rate,nb_read_frames,channels,sample_rate',
    '-of',
    'json',
    filePath,
  ]
  const raw = execFileSync(FFPROBE8, args, { encoding: 'utf8', timeout: 30_000 })
  const parsed = JSON.parse(raw)
  const v = (parsed.streams || []).find((s) => s.codec_type === 'video') || {}
  const a = (parsed.streams || []).find((s) => s.codec_type === 'audio') || null
  const fmt = parsed.format || {}
  return {
    width: v.width || 0,
    height: v.height || 0,
    videoCodec: v.codec_name || null,
    pixFmt: v.pix_fmt || null,
    rFrameRate: v.r_frame_rate || null,
    nbReadFrames: Number(v.nb_read_frames || 0),
    durationSec: Number(fmt.duration || 0),
    sizeBytes: Number(fmt.size || fs.statSync(filePath).size),
    hasAudio: Boolean(a),
    audioCodec: a?.codec_name || null,
    audioSampleRate: a?.sample_rate ? Number(a.sample_rate) : null,
  }
}

async function runMeasuredCommand(label, command, args, options = {}) {
  const startedAt = Date.now()
  let peakRamMb = 0
  let peakProcCount = 0
  let peakChromeCount = 0
  let maxCpuSec = 0
  let peakGpuUtilPct = 0
  let peakVramMb = 0
  let samples = 0

  const child = spawn(command, args, {
    cwd: options.cwd || POC_ROOT,
    env: options.env || envWithFfmpeg8(),
    stdio: ['ignore', 'pipe', 'pipe'],
  })

  let stdout = ''
  let stderr = ''
  child.stdout.on('data', (d) => {
    stdout += d.toString()
  })
  child.stderr.on('data', (d) => {
    stderr += d.toString()
  })

  let sampling = false
  const timer = setInterval(() => {
    if (sampling || !child.pid || child.exitCode !== null) return
    sampling = true
    try {
      const tree = sampleProcessTree(child.pid)
      if (tree) {
        samples++
        if (tree.ramMb > peakRamMb) peakRamMb = tree.ramMb
        if (tree.procCount > peakProcCount) peakProcCount = tree.procCount
        if (tree.chromeCount > peakChromeCount) peakChromeCount = tree.chromeCount
        if (tree.cpuSec > maxCpuSec) maxCpuSec = tree.cpuSec
      }
      const gpu = sampleGpu()
      if (gpu) {
        if (gpu.gpuUtilPct > peakGpuUtilPct) peakGpuUtilPct = gpu.gpuUtilPct
        if (gpu.vramUsedMb > peakVramMb) peakVramMb = gpu.vramUsedMb
      }
    } finally {
      sampling = false
    }
  }, 600)

  const exitCode = await new Promise((resolve) => {
    child.on('close', (code) => resolve(code ?? -1))
  })
  clearInterval(timer)

  const wallSec = Math.round(((Date.now() - startedAt) / 1000) * 100) / 100
  const resultLine = stdout
    .split(/\r?\n/)
    .find((l) => l.startsWith('@hf-result '))
  const hfResult = resultLine ? JSON.parse(resultLine.slice('@hf-result '.length)) : null

  return {
    label,
    exitCode,
    wallSec,
    peakRamMb: Math.round(peakRamMb * 10) / 10,
    peakProcCount,
    peakChromeCount,
    cpuSec: Math.round(maxCpuSec * 100) / 100,
    avgCpuCoresUsed: wallSec > 0 ? Math.round((maxCpuSec / wallSec) * 100) / 100 : 0,
    peakGpuUtilPct,
    peakVramMb,
    samples,
    hfResult,
    stdoutTail: stdout.slice(-800),
    stderrTail: stderr.slice(-800),
  }
}

async function testPreviewLifecycle() {
  const demoA = path.join(DEMOS_DIR, 'demo-a-cinematic-title')
  const startRes = await runMeasuredCommand(
    'preview-start',
    process.execPath,
    [HF_BIN, 'preview', demoA, '--port', '4391', '--background', '--json'],
  )
  let httpOk = false
  let statusCode = 0
  try {
    const resp = await fetch('http://127.0.0.1:4391/')
    statusCode = resp.status
    httpOk = resp.ok
  } catch {
    httpOk = false
  }
  const stopRes = await runMeasuredCommand(
    'preview-stop',
    process.execPath,
    [HF_BIN, 'preview', '--stop', '--port', '4391', '--json'],
  )
  return {
    startExitCode: startRes.exitCode,
    startWallSec: startRes.wallSec,
    httpOk,
    statusCode,
    stopExitCode: stopRes.exitCode,
  }
}

function testAtlasFfmpegStaticDoctor() {
  // Explicitly test what happens when ONLY Atlas's ffmpeg-static dir is on PATH (no ffprobe!)
  const ffmpegStaticDir = path.dirname(ATLAS_FFMPEG)
  const out = execFileSync(process.execPath, [HF_BIN, 'doctor'], {
    cwd: POC_ROOT,
    env: { ...process.env, PATH: `${ffmpegStaticDir};C:\\Windows\\System32;C:\\Windows` },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const ffmpegLine = out.split(/\r?\n/).find((l) => l.includes('FFmpeg'))?.trim() || ''
  const ffprobeLine = out.split(/\r?\n/).find((l) => l.includes('FFprobe'))?.trim() || ''
  return { ffmpegLine, ffprobeLine }
}

async function main() {
  console.log('=== ATLAS STUDIO — HYPERFRAMES PoC BENCHMARK ===')
  const gpuBaseline = sampleGpu()
  console.log('GPU Baseline:', gpuBaseline)

  const jobs = [
    {
      id: 'demo-a-mp4',
      demo: 'demo-a-cinematic-title',
      expectedDurationSec: 6,
      expectedFrames: 180,
      output: path.join(RENDERS_DIR, 'demo-a-cinematic-title.mp4'),
      args: ['--format', 'mp4', '--quality', 'looks', '--workers', '2', '--strict'],
    },
    {
      id: 'demo-a-mp4-lowmem',
      demo: 'demo-a-cinematic-title',
      expectedDurationSec: 6,
      expectedFrames: 180,
      output: path.join(RENDERS_DIR, 'demo-a-cinematic-title-lowmem.mp4'),
      args: ['--format', 'mp4', '--quality', 'looks', '--low-memory-mode', '--strict'],
    },
    {
      id: 'demo-a-webm-alpha',
      demo: 'demo-a-cinematic-title',
      expectedDurationSec: 6,
      expectedFrames: 180,
      isWebmAlpha: true,
      output: path.join(RENDERS_DIR, 'demo-a-cinematic-title-alpha.webm'),
      args: [
        '--format',
        'webm',
        '--quality',
        'looks',
        '--workers',
        '2',
        '--strict-variables',
        '--variables',
        JSON.stringify({ bgMode: 'transparent' }),
      ],
    },
    {
      id: 'demo-a-param-override',
      demo: 'demo-a-cinematic-title',
      expectedDurationSec: 6,
      expectedFrames: 180,
      output: path.join(RENDERS_DIR, 'demo-a-param-override.mp4'),
      args: [
        '--format',
        'mp4',
        '--quality',
        'looks',
        '--workers',
        '2',
        '--strict-variables',
        '--variables',
        JSON.stringify({
          songTitle: 'Belém Foi Só o Começo',
          artistName: 'Coral da Estação',
          kicker: 'TEMPLATE REUTILIZÁVEL · VARIÁVEIS CLI',
          edition: '2026 · 96 BPM · RÉ MAIOR',
          accentColor: '#35BF9B',
          bgMode: 'cinema',
        }),
      ],
    },
    {
      id: 'demo-b-webm-alpha',
      demo: 'demo-b-lower-third',
      expectedDurationSec: 6,
      expectedFrames: 180,
      isWebmAlpha: true,
      output: path.join(RENDERS_DIR, 'demo-b-lower-third-alpha.webm'),
      args: ['--format', 'webm', '--quality', 'looks', '--workers', '2', '--strict'],
    },
    {
      id: 'demo-b-mov-prores4444',
      demo: 'demo-b-lower-third',
      expectedDurationSec: 6,
      expectedFrames: 180,
      output: path.join(RENDERS_DIR, 'demo-b-lower-third-alpha.mov'),
      args: ['--format', 'mov', '--prores-profile', '4444', '--workers', '2', '--strict'],
    },
    {
      id: 'demo-c-srt-mp4',
      demo: 'demo-c-animated-captions',
      expectedDurationSec: 16.5,
      expectedFrames: 495,
      output: path.join(RENDERS_DIR, 'demo-c-animated-captions.mp4'),
      args: ['--format', 'mp4', '--quality', 'looks', '--workers', '2', '--strict'],
    },
    {
      id: 'demo-c-srt-webm-alpha',
      demo: 'demo-c-animated-captions',
      expectedDurationSec: 16.5,
      expectedFrames: 495,
      isWebmAlpha: true,
      output: path.join(RENDERS_DIR, 'demo-c-animated-captions-alpha.webm'),
      args: [
        '--format',
        'webm',
        '--quality',
        'looks',
        '--workers',
        '2',
        '--strict-variables',
        '--variables',
        JSON.stringify({ bgMode: 'transparent' }),
      ],
    },
    {
      id: 'demo-d-audio-viz-mp4',
      demo: 'demo-d-audio-visualizer',
      expectedDurationSec: 12,
      expectedFrames: 360,
      output: path.join(RENDERS_DIR, 'demo-d-audio-visualizer.mp4'),
      args: ['--format', 'mp4', '--quality', 'looks', '--workers', '2', '--strict'],
    },
    {
      id: 'demo-e-end-credits-mp4',
      demo: 'demo-e-end-credits',
      expectedDurationSec: 8,
      expectedFrames: 240,
      output: path.join(RENDERS_DIR, 'demo-e-end-credits.mp4'),
      args: ['--format', 'mp4', '--quality', 'looks', '--workers', '2', '--strict'],
    },
  ]

  const results = []
  for (const job of jobs) {
    const demoPath = path.join(DEMOS_DIR, job.demo)
    console.log(`\n>>> Rendering ${job.id} -> ${path.basename(job.output)}`)
    const res = await runMeasuredCommand(job.id, process.execPath, [
      HF_BIN,
      'render',
      demoPath,
      '-o',
      job.output,
      ...job.args,
    ])
    let probe = null
    let driftMs = null
    if (res.exitCode === 0 && fs.existsSync(job.output)) {
      probe = probeMedia(job.output, Boolean(job.isWebmAlpha))
      driftMs = Math.round((probe.durationSec - job.expectedDurationSec) * 1000)
    }
    const effectiveFps = res.wallSec > 0 && probe ? Math.round((probe.nbReadFrames / res.wallSec) * 100) / 100 : 0
    const row = {
      id: job.id,
      demo: job.demo,
      outputPath: job.output,
      expectedDurationSec: job.expectedDurationSec,
      expectedFrames: job.expectedFrames,
      ...res,
      effectiveFps,
      driftMs,
      probe,
    }
    results.push(row)
    console.log(
      `    exit=${res.exitCode} wall=${res.wallSec}s fps=${effectiveFps} peakRAM=${res.peakRamMb}MB cpu=${res.cpuSec}s gpuPeak=${res.peakGpuUtilPct}% size=${probe ? (probe.sizeBytes / 1024 / 1024).toFixed(2) + 'MB' : 'N/A'} pix=${probe?.pixFmt} frames=${probe?.nbReadFrames}/${job.expectedFrames} drift=${driftMs}ms`,
    )
    if (res.exitCode !== 0) {
      console.error('    STDERR:', res.stderrTail)
      console.error('    STDOUT:', res.stdoutTail)
    }
  }

  // Composite Demo B WebM VP9 alpha overlay onto existing real video using Atlas Studio's bundled ffmpeg-static 6.1.1!
  console.log('\n>>> Compositing Demo B WebM alpha onto real existing video via Atlas ffmpeg-static 6.1.1...')
  const baseVideo = path.join(MEDIA_DIR, 'base-video-8s-30fps.mp4')
  const lowerThirdWebm = path.join(RENDERS_DIR, 'demo-b-lower-third-alpha.webm')
  const compositedOut = path.join(RENDERS_DIR, 'demo-b-lower-third-composited.mp4')
  const compRes = await runMeasuredCommand('demo-b-ffmpeg6-composite', ATLAS_FFMPEG, [
    '-hide_banner',
    '-y',
    '-i',
    baseVideo,
    '-c:v',
    'libvpx-vp9',
    '-i',
    lowerThirdWebm,
    '-filter_complex',
    "[1:v]fps=30,format=rgba,setpts=PTS-STARTPTS+1.000/TB[ov];[0:v][ov]overlay=x=0:y=0:format=auto:eof_action=pass:enable='between(t,1.000,7.000)'[vout]",
    '-map',
    '[vout]',
    '-map',
    '0:a',
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '18',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-movflags',
    '+faststart',
    compositedOut,
  ])
  const compProbe = compRes.exitCode === 0 && fs.existsSync(compositedOut) ? probeMedia(compositedOut) : null
  console.log(
    `    composite exit=${compRes.exitCode} wall=${compRes.wallSec}s size=${compProbe ? (compProbe.sizeBytes / 1024 / 1024).toFixed(2) + 'MB' : 'N/A'}`,
  )

  // Extract representative inspection PNG frames from all 5 demos
  console.log('\n>>> Extracting visual inspection keyframes...')
  const frameExtracts = [
    { name: 'demo-a-peak.png', src: path.join(RENDERS_DIR, 'demo-a-cinematic-title.mp4'), ss: '2.500' },
    { name: 'demo-a-param-override.png', src: path.join(RENDERS_DIR, 'demo-a-param-override.mp4'), ss: '2.500' },
    { name: 'demo-b-composited.png', src: compositedOut, ss: '3.200' },
    { name: 'demo-c-cue1.png', src: path.join(RENDERS_DIR, 'demo-c-animated-captions.mp4'), ss: '2.100' },
    { name: 'demo-c-cue3.png', src: path.join(RENDERS_DIR, 'demo-c-animated-captions.mp4'), ss: '10.200' },
    { name: 'demo-d-loud-peak.png', src: path.join(RENDERS_DIR, 'demo-d-audio-visualizer.mp4'), ss: '2.900' },
    { name: 'demo-d-quiet-breath.png', src: path.join(RENDERS_DIR, 'demo-d-audio-visualizer.mp4'), ss: '4.367' },
    { name: 'demo-e-credits.png', src: path.join(RENDERS_DIR, 'demo-e-end-credits.mp4'), ss: '4.800' },
  ]
  for (const fx of frameExtracts) {
    if (!fs.existsSync(fx.src)) continue
    const outPng = path.join(FRAMES_DIR, fx.name)
    execFileSync(ATLAS_FFMPEG, ['-hide_banner', '-y', '-ss', fx.ss, '-i', fx.src, '-frames:v', '1', outPng], {
      stdio: 'ignore',
    })
  }

  console.log('\n>>> Checking preview server lifecycle & Atlas ffmpeg-static doctor...')
  const previewCheck = await testPreviewLifecycle()
  const atlasFfmpegDoctor = testAtlasFfmpegStaticDoctor()
  console.log('Preview check:', previewCheck)
  console.log('Atlas ffmpeg-static doctor:', atlasFfmpegDoctor)

  const summary = {
    generatedAt: new Date().toISOString(),
    hyperframesVersion: '0.10.10',
    gpuBaseline,
    previewCheck,
    atlasFfmpegDoctor,
    compositingCheck: {
      ...compRes,
      outputPath: compositedOut,
      probe: compProbe,
    },
    renders: results,
    extractedFrames: frameExtracts.map((f) => path.join(FRAMES_DIR, f.name)),
  }

  const outJson = path.join(POC_ROOT, 'benchmark-results.json')
  fs.writeFileSync(outJson, JSON.stringify(summary, null, 2), 'utf8')
  console.log(`\nSaved complete benchmark report -> ${outJson}`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
