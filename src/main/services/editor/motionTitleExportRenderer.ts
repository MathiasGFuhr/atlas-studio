import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { randomUUID } from 'node:crypto'
import { BrowserWindow, ipcMain } from 'electron'
import {
  createAtlasMotionEngine,
  defaultPropertiesForModel,
  motionModelMetaById,
  normalizeMotionProperties,
  resolveMotionPackFunctionsForModels,
  type AtlasMotionProperties,
} from '../../../shared/editor/atlasMotion'
import type { EditorExportAssetInput, EditorMotionOverlayInput } from '../../../shared/editor/exportPlan'
import { clipDuration, clipEnd, isEffectClip, isMotionTextClip, isTextClip } from '../../../shared/editor/timelineOps'
import type { EditorTimeline } from '../../../shared/editor/types'
import { resolveFfmpegPath } from '../audio/ffmpeg'
import { logger } from '../logging/logger'

type BackdropSpan = {
  fileUrl: string
  kind: 'video' | 'image'
  clipStart: number
  clipEnd: number
  inPoint: number
}

type MotionRenderJobSpec = {
  clipId: string
  templateId: string
  properties: AtlasMotionProperties
  clipStart: number
  inPoint: number
  duration: number
  totalFrames: number
  overlayPath: string
  backdrops: BackdropSpan[]
}

type WorkerPayload = {
  channel: string
  ffmpegPath: string
  width: number
  height: number
  fps: number
  jobs: MotionRenderJobSpec[]
}

type WorkerIpcMessage =
  | {
      type: 'progress'
      completedFrames: number
      totalFrames: number
      jobIndex: number
      jobCount: number
    }
  | {
      type: 'done'
      overlays: Record<string, string>
    }
  | {
      type: 'error'
      message: string
    }

function findOverlappingBackdrops(
  timeline: EditorTimeline,
  assets: Record<string, EditorExportAssetInput | undefined>,
  rangeStart: number,
  rangeEnd: number,
): BackdropSpan[] {
  const visibleVideoTracks = timeline.tracks.filter((t) => t.kind === 'video' && !t.hidden)
  const trackPriority = new Map(visibleVideoTracks.map((t, idx) => [t.id, idx]))
  const spans: Array<{ priority: number; span: BackdropSpan }> = []

  for (const clip of timeline.clips) {
    if (isEffectClip(clip) || isTextClip(clip)) continue
    const priority = trackPriority.get(clip.trackId)
    if (priority === undefined) continue
    const end = clipEnd(clip)
    if (end <= rangeStart || clip.start >= rangeEnd) continue
    const asset = assets[clip.assetId]
    if (!asset || (asset.kind !== 'video' && asset.kind !== 'image')) continue
    spans.push({
      priority,
      span: {
        fileUrl: pathToFileURL(asset.path).href,
        kind: asset.kind,
        clipStart: clip.start,
        clipEnd: end,
        inPoint: clip.inPoint,
      },
    })
  }

  // Menor prioridade = faixa de vídeo mais acima na timeline
  spans.sort((a, b) => a.priority - b.priority || a.span.clipStart - b.span.clipStart)
  return spans.map((item) => item.span)
}

function buildWorkerHtml(input: {
  engineFactorySource: string
  packSources: Array<{ packId: string; registerFnSource: string }>
  payloadPath: string
}): string {
  const packsJs = input.packSources
    .map(
      (pack, idx) =>
        `// Pack ${idx + 1}: ${pack.packId}\n(${pack.registerFnSource})(M);`,
    )
    .join('\n\n')

  const escapedPayloadPath = JSON.stringify(input.payloadPath)

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'self' file: data: blob:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; media-src file: data: blob:; img-src file: data: blob:;" />
  <title>AtlasMotion Export Worker</title>
</head>
<body>
<script>
(async () => {
  const fs = require('node:fs');
  const { spawn } = require('node:child_process');
  const { ipcRenderer } = require('electron');

  const payload = JSON.parse(fs.readFileSync(${escapedPayloadPath}, 'utf8'));
  const send = (msg) => ipcRenderer.send(payload.channel, msg);

  let canvas = null;
  let M = null;
  const mediaEls = new Map();

  const loadBackdropElement = (span) => {
    if (mediaEls.has(span.fileUrl)) return Promise.resolve(mediaEls.get(span.fileUrl));
    return new Promise((resolve) => {
      if (span.kind === 'image') {
        const img = new Image();
        img.onload = () => { mediaEls.set(span.fileUrl, img); resolve(img); };
        img.onerror = () => resolve(null);
        img.src = span.fileUrl;
      } else {
        const vid = document.createElement('video');
        vid.muted = true;
        vid.preload = 'auto';
        vid.playsInline = true;
        vid.onloadeddata = () => { mediaEls.set(span.fileUrl, vid); resolve(vid); };
        vid.onerror = () => resolve(null);
        vid.src = span.fileUrl;
      }
    });
  };

  const seekVideoTo = (vid, targetTime) => {
    const clamped = Math.max(0, Math.min((vid.duration || targetTime) - 0.001, targetTime));
    if (Math.abs(vid.currentTime - clamped) < 0.004 && vid.readyState >= 2) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        vid.removeEventListener('seeked', finish);
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(finish, 1500);
      vid.addEventListener('seeked', finish, { once: true });
      try {
        vid.currentTime = clamped;
      } catch {
        finish();
      }
    });
  };

  try {
    if (document.fonts && document.fonts.ready) {
      await document.fonts.ready;
    }

    const createEngine = (${input.engineFactorySource});
    M = createEngine();
    ${packsJs}

    canvas = document.createElement('canvas');
    canvas.width = payload.width;
    canvas.height = payload.height;
    const ctx = canvas.getContext('2d', { alpha: true, willReadFrequently: true });
    if (!ctx) throw new Error('Falha ao inicializar contexto Canvas 2D para exportação.');

    const totalAllFrames = payload.jobs.reduce((acc, j) => acc + j.totalFrames, 0);
    let completedFrames = 0;
    const overlays = {};

    for (let jIdx = 0; jIdx < payload.jobs.length; jIdx += 1) {
      const job = payload.jobs[jIdx];
      if (!M.hasModel(job.templateId)) {
        throw new Error('Modelo AtlasMotion não encontrado no worker: ' + job.templateId);
      }

      for (const bd of job.backdrops) {
        await loadBackdropElement(bd);
      }

      const ffArgs = [
        '-y',
        '-hide_banner',
        '-loglevel', 'error',
        '-f', 'rawvideo',
        '-pix_fmt', 'rgba',
        '-s', payload.width + 'x' + payload.height,
        '-framerate', String(payload.fps),
        '-i', 'pipe:0',
        '-c:v', 'qtrle',
        job.overlayPath,
      ];

      const ff = spawn(payload.ffmpegPath, ffArgs, {
        windowsHide: true,
        shell: false,
        detached: false,
        stdio: ['pipe', 'ignore', 'pipe'],
      });

      let ffStderr = '';
      ff.stderr.on('data', (chunk) => {
        ffStderr = (ffStderr + chunk.toString('utf8')).slice(-4096);
      });

      let ffErr = null;
      ff.stdin.on('error', (err) => {
        if (!ffErr) ffErr = err;
      });

      const closePromise = new Promise((resolve, reject) => {
        ff.on('error', (err) => {
          if (!ffErr) ffErr = err;
          reject(err);
        });
        ff.on('close', (code) => {
          if (code === 0) resolve();
          else {
            const err = new Error(ffStderr.trim() || ('FFmpeg qtrle encerrou com código ' + code));
            if (!ffErr) ffErr = err;
            reject(err);
          }
        });
      });
      // Evita UnhandledPromiseRejection caso o processo encerre antes do fim do loop
      closePromise.catch(() => {});

      const waitForDrainOrFail = () =>
        new Promise((resolve, reject) => {
          if (ffErr) {
            reject(ffErr);
            return;
          }
          const onDrain = () => {
            cleanup();
            resolve();
          };
          const onFail = (err) => {
            cleanup();
            reject(err || ffErr || new Error('Pipe do FFmpeg encerrado prematuramente.'));
          };
          const onClose = (code) => {
            cleanup();
            reject(new Error(ffStderr.trim() || ('FFmpeg encerrou antes de concluir quadros (código ' + code + ').')));
          };
          const cleanup = () => {
            ff.stdin.removeListener('drain', onDrain);
            ff.stdin.removeListener('error', onFail);
            ff.removeListener('error', onFail);
            ff.removeListener('close', onClose);
          };
          ff.stdin.once('drain', onDrain);
          ff.stdin.once('error', onFail);
          ff.once('error', onFail);
          ff.once('close', onClose);
        });

      for (let f = 0; f < job.totalFrames; f += 1) {
        if (ffErr) throw ffErr;
        const offsetSec = (f + 0.5) / payload.fps;
        const localSeconds = job.inPoint + offsetSec;
        const globalTime = job.clipStart + offsetSec;

        let activeMedia = null;
        if (job.backdrops.length > 0) {
          const hit = job.backdrops.find((b) => b.clipStart <= globalTime && globalTime < b.clipEnd);
          if (hit) {
            const el = mediaEls.get(hit.fileUrl);
            if (el) {
              if (hit.kind === 'video') {
                await seekVideoTo(el, hit.inPoint + (globalTime - hit.clipStart));
              }
              activeMedia = el;
            }
          }
        }

        const renderProps = activeMedia ? { ...job.properties, media: activeMedia } : job.properties;
        M.renderAt(ctx, job.templateId, renderProps, localSeconds);

        const imageData = ctx.getImageData(0, 0, payload.width, payload.height);
        const buf = Buffer.from(
          imageData.data.buffer,
          imageData.data.byteOffset,
          imageData.data.byteLength,
        );
        const canContinue = ff.stdin.write(buf);
        if (!canContinue) {
          await waitForDrainOrFail();
        }

        completedFrames += 1;
        if (f % 4 === 0 || f === job.totalFrames - 1) {
          send({
            type: 'progress',
            completedFrames,
            totalFrames: totalAllFrames,
            jobIndex: jIdx,
            jobCount: payload.jobs.length,
          });
        }
        if (f % 8 === 7) {
          await new Promise((r) => setTimeout(r, 0));
        }
      }

      ff.stdin.end();
      await closePromise;
      overlays[job.clipId] = job.overlayPath;
    }

    send({ type: 'done', overlays });
  } catch (err) {
    send({
      type: 'error',
      message: err && err.message ? err.message : String(err),
    });
  } finally {
    try {
      for (const el of mediaEls.values()) {
        if (el && el.tagName === 'VIDEO') {
          el.pause();
          el.removeAttribute('src');
          el.load();
        }
      }
      mediaEls.clear();
      if (M) M.disposeResources();
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
    } catch {}
  }
})();
</script>
</body>
</html>`
}

export async function renderTimelineMotionOverlays(input: {
  timeline: EditorTimeline
  assets: Record<string, EditorExportAssetInput | undefined>
  width: number
  height: number
  workDir: string
  onProgress?: (fraction: number, detail: string) => void
}): Promise<Record<string, EditorMotionOverlayInput>> {
  const { timeline, assets, width, height, workDir, onProgress } = input
  const visibleTextTrackIds = new Set(
    timeline.tracks.filter((track) => track.kind === 'text' && !track.hidden).map((track) => track.id),
  )

  const motionClips = timeline.clips
    .filter((clip) => visibleTextTrackIds.has(clip.trackId) && isMotionTextClip(clip) && clip.text)
    .sort((a, b) => a.start - b.start)

  if (motionClips.length === 0) {
    return {}
  }

  fs.mkdirSync(workDir, { recursive: true })
  const fps = timeline.fps

  const jobs: MotionRenderJobSpec[] = motionClips.map((clip, index) => {
    const templateId = clip.text!.templateId
    const meta = motionModelMetaById(templateId)
    const base = defaultPropertiesForModel(meta?.options)
    const properties = clip.text!.motion
      ? normalizeMotionProperties(clip.text!.motion, base)
      : base
    const duration = clipDuration(clip)
    const totalFrames = Math.max(1, Math.round(duration * fps))
    const safeId = clip.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16)
    const overlayPath = path.join(workDir, `motion-${index}-${safeId}.mov`)
    const backdrops =
      templateId === 'V725' && properties.useBackdropMedia !== false
        ? findOverlappingBackdrops(timeline, assets, clip.start, clip.start + duration)
        : []

    return {
      clipId: clip.id,
      templateId,
      properties,
      clipStart: clip.start,
      inPoint: clip.inPoint,
      duration,
      totalFrames,
      overlayPath,
      backdrops,
    }
  })

  const packSources = await resolveMotionPackFunctionsForModels(jobs.map((j) => j.templateId))
  const channel = `atlas:motion-export:${randomUUID()}`
  const payloadPath = path.join(workDir, 'motion-job.json')
  const htmlPath = path.join(workDir, 'motion-worker.html')

  const payload: WorkerPayload = {
    channel,
    ffmpegPath: resolveFfmpegPath(),
    width,
    height,
    fps,
    jobs,
  }
  fs.writeFileSync(payloadPath, JSON.stringify(payload), 'utf8')

  const html = buildWorkerHtml({
    engineFactorySource: Function.prototype.toString.call(createAtlasMotionEngine),
    packSources,
    payloadPath,
  })
  fs.writeFileSync(htmlPath, html, 'utf8')

  const totalFramesAll = jobs.reduce((acc, j) => acc + j.totalFrames, 0)
  logger.info('editor.motion_export.start', {
    clips: jobs.length,
    totalFrames: totalFramesAll,
    width,
    height,
    fps,
  })

  let win: BrowserWindow | null = null
  const timeoutMs = Math.max(15 * 60_000, totalFramesAll * 2500)

  try {
    win = new BrowserWindow({
      width: 320,
      height: 180,
      show: false,
      webPreferences: {
        nodeIntegration: true,
        contextIsolation: false,
        sandbox: false,
        backgroundThrottling: false,
      },
    })
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

    const renderedPaths = await new Promise<Record<string, string>>((resolve, reject) => {
      let settled = false
      const finish = (fn: () => void) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        ipcMain.removeListener(channel, onMessage)
        fn()
      }

      const timer = setTimeout(() => {
        finish(() => reject(new Error('Tempo limite excedido ao renderizar títulos animados.')))
      }, timeoutMs)

      const onMessage = (_event: Electron.IpcMainEvent, msg: WorkerIpcMessage) => {
        if (!msg || typeof msg !== 'object') return
        if (msg.type === 'progress') {
          const frac = msg.totalFrames > 0 ? Math.min(1, msg.completedFrames / msg.totalFrames) : 0
          onProgress?.(
            frac,
            `Renderizando título animado ${msg.jobIndex + 1}/${msg.jobCount}...`,
          )
        } else if (msg.type === 'done') {
          finish(() => resolve(msg.overlays))
        } else if (msg.type === 'error') {
          finish(() => reject(new Error(msg.message || 'Falha ao renderizar título animado.')))
        }
      }

      ipcMain.on(channel, onMessage)

      win!.webContents.once('did-fail-load', (_ev, code, desc) => {
        finish(() => reject(new Error(`Falha ao carregar worker de animação (${code}: ${desc}).`)))
      })
      win!.webContents.once('render-process-gone', (_ev, details) => {
        finish(() => reject(new Error(`Processo de renderização encerrado inesperadamente (${details.reason}).`)))
      })

      void win!.loadURL(pathToFileURL(htmlPath).href).catch((err) => {
        finish(() => reject(err instanceof Error ? err : new Error(String(err))))
      })
    })

    const out: Record<string, EditorMotionOverlayInput> = {}
    for (const [clipId, overlayPath] of Object.entries(renderedPaths)) {
      if (!fs.existsSync(overlayPath) || fs.statSync(overlayPath).size < 128) {
        throw new Error(`Camada transparente do título (${clipId}) ficou vazia.`)
      }
      out[clipId] = { path: overlayPath }
    }

    logger.info('editor.motion_export.done', { clips: Object.keys(out).length })
    return out
  } finally {
    if (win && !win.isDestroyed()) {
      win.destroy()
    }
  }
}
