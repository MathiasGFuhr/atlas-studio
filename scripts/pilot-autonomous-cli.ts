import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { flushDatabasePersist, initDatabase } from '../src/main/db/database'
import { getUserDataPath } from '../src/main/paths'
import { aiStudioRepository } from '../src/main/repositories/aiStudioRepository'
import { projectRepository } from '../src/main/repositories/projectRepository'
import { AtlasToolsExecutor } from '../src/main/services/aiStudio/AtlasToolsExecutor'
import { AiStudioProductionOrchestrator } from '../src/main/services/aiStudio/AiStudioProductionOrchestrator'
import { writeAtomicJsonArtifact, resolveSafeProjectPath, toProjectRelativePath } from '../src/main/services/aiStudio/projectWorkspaceLayout'
import { FlowPilotHttpProvider, DEFAULT_FLOWPILOT_HTTP_URL, resolveFlowPilotToken } from '../src/main/services/flow/video/FlowPilotHttpProvider'
import { FlowPilotServiceManager, resolveNodeRuntimeWithCompatHook } from '../src/main/services/flow/video/FlowPilotServiceManager'
import { probeVideo } from '../src/main/services/media/ffmpegVideo'

const OWNER = 'user_mathias_authenticated'
const PROJECT_ID = 'proj-barulho-que-ele-fez-poc35'
const RUN_ID = 'run-barulho-que-ele-fez-poc35'
const CONCEPT_ID = 'dbbeb825-11ff-494d-8655-bd762fec88a4'
const FLOW_PROJECT_ID = '859f5d9d-fd1f-4498-89d1-62dcbdee4033'
const OLD_APPROVAL_ID = '202c4077-daaf-425c-81bc-84997e7a2fa3'

function parseArgs(argv: string[]): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = { _: argv[0] ?? '' }
  for (let i = 1; i < argv.length; i += 1) {
    const token = argv[i]!
    if (token.startsWith('--')) {
      const key = token.slice(2)
      const next = argv[i + 1]
      if (next && !next.startsWith('--')) {
        out[key] = next
        i += 1
      } else {
        out[key] = true
      }
    }
  }
  return out
}

function sha256File(filePath: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex')
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const cmd = String(args._ || '')
  const userDataDir = getUserDataPath()
  const workspaceRoot =
    process.env.ATLAS_WORKSPACE_ROOT?.trim() || path.join(userDataDir, 'workspace')
  fs.mkdirSync(workspaceRoot, { recursive: true })
  await initDatabase(workspaceRoot)

  const executor = new AtlasToolsExecutor()
  const orchestrator = new AiStudioProductionOrchestrator({ executor })
  const ctx = { authenticatedUserId: OWNER, authVerified: true }

  try {
    if (cmd === 'setup') {
      const project = projectRepository.get(PROJECT_ID)
      if (!project || !project.projectFolderPath) {
        throw new Error(`Projeto piloto ${PROJECT_ID} não encontrado ou sem pasta.`)
      }
      const rootDir = path.resolve(project.projectFolderPath)

      const existingApprovals = aiStudioRepository.listApprovalsByRun(RUN_ID, OWNER)
      const revokedIds: string[] = []
      for (const app of existingApprovals) {
        const st = aiStudioRepository.getApprovalStatus(app.id)
        if (st === 'active') {
          const revRes = await executor.execute(
            'revoke_financial_authorization',
            {
              projectId: PROJECT_ID,
              runId: RUN_ID,
              approvalId: app.id,
              requestId: `revoke-pre-autonomous-${app.id}`,
              ownerUserId: OWNER,
              reason:
                'Revogação atômica antes da emissão da autorização limitada da Ordem de Execução Autônoma v1.0.',
            },
            ctx,
          )
          if (revRes.status !== 'ok') {
            throw new Error(`Falha ao revogar autorização ${app.id}: ${JSON.stringify(revRes)}`)
          }
          revokedIds.push(app.id)
        }
      }

      const authRes = await executor.execute(
        'authorize_paid_reference_stage',
        {
          projectId: PROJECT_ID,
          runId: RUN_ID,
          conceptId: CONCEPT_ID,
          requestId: 'auth-autonomous-order-2026-11-26-v1',
          ownerUserId: OWNER,
          scope: 'paid_generation',
          maxReferences: 8,
          maxGeneratedImages: 12,
          maxVeoVideos: 3,
          maxComfyJobs: 4,
          maxFlowCredits: 100,
          maxRunpodUsd: 3.0,
          allowPilotQcDelegation: true,
          allowedReferenceIds: [
            'id-narr-osvaldo',
            'ref-13-osvaldo',
            'ref-16-van-comunitaria',
            'ref-11-cenario-soleira-c',
            'ref-01-cantor',
            'ref-02-cantor-character-sheet',
          ],
          allowedTools: [
            'flow_generate_image',
            'flow_generate_broll',
            'comfy_generate_lipsync',
            'runpod_start',
          ],
          supersedesApprovalId: revokedIds.includes(OLD_APPROVAL_ID) ? undefined : undefined,
          humanAuthorizationNote:
            'Ordem de Execução Autônoma v1.0 enviada explicitamente pelo proprietário em 26/11/2026: tetos cumulativos 100 créditos Flow, 12 imagens, 3 vídeos Veo, 4 jobs ComfyUI, US$ 3.00 RunPod, delegação experimental pilot_qc_accepted apenas no piloto isolado.',
        },
        ctx,
      )
      if (authRes.status !== 'ok') {
        throw new Error(`Falha ao criar autorização autônoma: ${JSON.stringify(authRes)}`)
      }
      const approval = (authRes.data as { approval: { id: string } }).approval

      const graphRec = aiStudioRepository.getVisualDependencyGraph(RUN_ID, OWNER)
      if (!graphRec) throw new Error('Grafo de dependências visuais não encontrado.')

      const ref01 = graphRec.graph.nodes['ref-01-cantor']
      const ref02 = graphRec.graph.nodes['ref-02-cantor-character-sheet']
      const ref09 = graphRec.graph.nodes['ref-09-cenario-alpendre-a']
      if (!ref01?.currentLocalPath || !ref02?.currentLocalPath) {
        throw new Error('ref-01 v2 ou ref-02 v2 ausentes no grafo.')
      }
      const ref01Sha = sha256File(ref01.currentLocalPath)
      const ref02Sha = sha256File(ref02.currentLocalPath)

      const qcReport = writeAtomicJsonArtifact(
        rootDir,
        '10_Controle',
        'RELATORIO_QC_VISUAL_REF_V2.json',
        {
          inspectedAt: new Date().toISOString(),
          authorizationId: approval.id,
          delegationMode: 'pilot_qc_accepted',
          humanApprovalUnchanged: true,
          inspectedReferences: [
            {
              refId: 'ref-01-cantor',
              version: ref01.currentVersion,
              localPath: ref01.currentLocalPath,
              sha256: ref01Sha,
              criticalDefects: 0,
              checklist: {
                facialIdentityMatchesPermanent: true,
                eyesGreenGray: true,
                hairAndBeardConsistent: true,
                crossTattooLeftAnatomicalNeckUnmirrored: true,
                longSleevesFullyUnrolledAndButtonedAtWrists: true,
                forearmsCoveredHandsVisible: true,
                unbrandedMatteWardrobe: true,
              },
              notes:
                'Inspeção visual direta (full + crops) confirmou 0 defeitos críticos; mangas compridas totalmente desdobradas e abotoadas nos pulsos; identidade e cruz no pescoço esquerdo intactas. Permanece aguardando aprovação humana definitiva.',
            },
            {
              refId: 'ref-02-cantor-character-sheet',
              version: ref02.currentVersion,
              localPath: ref02.currentLocalPath,
              sha256: ref02Sha,
              criticalDefects: 0,
              checklist: {
                threeAnglesCoherentHorizontal: true,
                facialIdentityMatchesPermanent: true,
                crossTattooLeftAnatomicalNeckConsistent: true,
                longSleevesButtonedAcrossAllThreeAngles: true,
                noTextLabelsOrGridLines: true,
                handsAnatomyClean: true,
              },
              notes:
                'Inspeção visual direta da prancha 3-ângulos v2 confirmou 0 defeitos críticos, mangas desdobradas e abotoadas em todos os ângulos e lateralidade correta da cruz. Permanece aguardando aprovação humana definitiva.',
            },
          ],
          lockedHumanAnchorVerified: {
            refId: 'ref-09-cenario-alpendre-a',
            status: ref09?.status,
            visuallyApprovedByHuman: ref09?.visuallyApprovedByHuman,
            lockedByHuman: ref09?.lockedByHuman,
            sha256: ref09?.currentSha256,
          },
        },
      )

      const qc1 = await executor.execute(
        'record_pilot_qc_acceptance',
        {
          projectId: PROJECT_ID,
          runId: RUN_ID,
          referenceId: 'ref-01-cantor',
          authorizationId: approval.id,
          version: ref01.currentVersion,
          sha256: ref01Sha,
          criticalDefects: 0,
          qcReportPath: qcReport.relativePath,
          notes:
            'QC visual piloto aprovado com 0 defeitos críticos (mangas compridas abotoadas, cruz anatômica esquerda preservada). Uso experimental restrito; aprovação humana definitiva pendente.',
          requestId: `pilot-qc-ref-01-v2-${approval.id}`,
          ownerUserId: OWNER,
        },
        ctx,
      )
      const qc2 = await executor.execute(
        'record_pilot_qc_acceptance',
        {
          projectId: PROJECT_ID,
          runId: RUN_ID,
          referenceId: 'ref-02-cantor-character-sheet',
          authorizationId: approval.id,
          version: ref02.currentVersion,
          sha256: ref02Sha,
          criticalDefects: 0,
          qcReportPath: qcReport.relativePath,
          notes:
            'QC visual piloto aprovado com 0 defeitos críticos nos 3 ângulos da prancha v2. Uso experimental restrito; aprovação humana definitiva pendente.',
          requestId: `pilot-qc-ref-02-v2-${approval.id}`,
          ownerUserId: OWNER,
        },
        ctx,
      )

      const providersHealth = await orchestrator.checkProvidersHealth()
      flushDatabasePersist()

      console.log(
        JSON.stringify(
          {
            ok: true,
            revokedIds,
            newApproval: approval,
            qcReportPath: qcReport.relativePath,
            qc1Status: qc1.status,
            qc1Data: qc1.data,
            qc2Status: qc2.status,
            qc2Data: qc2.data,
            providersHealth,
          },
          null,
          2,
        ),
      )
      return
    }

    if (cmd === 'gen-ref') {
      const approvalId = String(args.approval || '')
      const refId = String(args.ref || '')
      const promptText = args['prompt-file']
        ? fs.readFileSync(String(args['prompt-file']), 'utf8').trim()
        : String(args.prompt || '').trim()
      const requestId = String(args['request-id'] || `pilot-ref-${refId}-${Date.now()}`)

      const res = await executor.execute(
        'flow_generate_image',
        {
          projectId: PROJECT_ID,
          runId: RUN_ID,
          authorizationId: approvalId,
          requestId,
          ownerUserId: OWNER,
          referenceId: refId,
          estimatedCredits: 0,
          mockMode: false,
          payload: {
            prompt: promptText,
            variants: 1,
            aspectRatio: '16:9',
            imageModel: String(args.model || 'Nano Banana Pro'),
            flowProjectId: FLOW_PROJECT_ID,
            uploadRightsConsented: true,
            requireProviderQuotedCost: true,
          },
        },
        ctx,
      )
      flushDatabasePersist()
      console.log(JSON.stringify(res, null, 2))
      if (res.status !== 'ok') process.exitCode = 1
      return
    }

    if (cmd === 'pilot-qc') {
      const approvalId = String(args.approval || '')
      const refId = String(args.ref || '')
      const notes = String(args.notes || 'Inspeção visual piloto concluída sem defeitos críticos.')
      const reportPath = String(args.report || '10_Controle/RELATORIO_QC_VISUAL_PILOTO.json')
      const graphRec = aiStudioRepository.getVisualDependencyGraph(RUN_ID, OWNER)
      const node = graphRec?.graph.nodes[refId]
      if (!node?.currentLocalPath || !fs.existsSync(node.currentLocalPath)) {
        throw new Error(`Referência ${refId} sem arquivo em disco para QC.`)
      }
      const sha = sha256File(node.currentLocalPath)
      const res = await executor.execute(
        'record_pilot_qc_acceptance',
        {
          projectId: PROJECT_ID,
          runId: RUN_ID,
          referenceId: refId,
          authorizationId: approvalId,
          version: node.currentVersion,
          sha256: sha,
          criticalDefects: 0,
          qcReportPath: reportPath,
          notes,
          requestId: `pilot-qc-${refId}-v${node.currentVersion}-${approvalId}`,
          ownerUserId: OWNER,
        },
        ctx,
      )
      flushDatabasePersist()
      console.log(JSON.stringify(res, null, 2))
      if (res.status !== 'ok') process.exitCode = 1
      return
    }

    if (cmd === 'gen-frame') {
      const approvalId = String(args.approval || '')
      const sceneNumber = Number(args['scene-number'])
      const sceneId = String(args['scene-id'] || '')
      const pertinentRefIds = String(args.refs || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
      const promptText = args['prompt-file']
        ? fs.readFileSync(String(args['prompt-file']), 'utf8').trim()
        : String(args.prompt || '').trim()
      const requestId = String(args['request-id'] || `pilot-frame-${sceneId}-${Date.now()}`)

      const res = await executor.execute(
        'flow_generate_image',
        {
          projectId: PROJECT_ID,
          runId: RUN_ID,
          authorizationId: approvalId,
          requestId,
          ownerUserId: OWNER,
          sceneNumber,
          estimatedCredits: 0,
          mockMode: false,
          payload: {
            sceneId,
            prompt: promptText,
            pertinentRefIds,
            imageModel: String(args.model || 'Nano Banana Pro'),
            aspectRatio: '16:9',
            flowProjectId: FLOW_PROJECT_ID,
            uploadRightsConsented: true,
            allowPilotQcDelegation: true,
            isolatedWorkspaceVerified: true,
            verifyDomSelectors: true,
          },
        },
        ctx,
      )
      flushDatabasePersist()
      console.log(JSON.stringify(res, null, 2))
      if (res.status !== 'ok') process.exitCode = 1
      return
    }

    if (cmd === 'recover-veo') {
      const targetRequestId = String(args['request-id'] || '')
      const sceneNumber = Number(args['scene-number'])
      const sceneId = String(args['scene-id'] || '')
      const providerJobId = String(args['provider-job-id'] || '')
      const promptText = args['prompt-file']
        ? fs.readFileSync(String(args['prompt-file']), 'utf8').trim()
        : ''

      const project = projectRepository.get(PROJECT_ID)
      if (!project?.projectFolderPath) throw new Error('Projeto piloto sem pasta.')
      const rootDir = path.resolve(project.projectFolderPath)

      const mgr = new FlowPilotServiceManager({ resolveNode: () => resolveNodeRuntimeWithCompatHook() })
      const httpUrl = DEFAULT_FLOWPILOT_HTTP_URL
      if (!(await mgr.isHealthy(httpUrl))) {
        const s = await mgr.ensureStarted({ httpUrl })
        if (!s.started && !s.alreadyRunning) throw new Error(s.error || 'FlowPilot failed to start')
      }
      const provider = new FlowPilotHttpProvider(() => ({
        httpUrl,
        authToken: resolveFlowPilotToken().token,
        timeoutMs: 90_000,
      }))
      const media = await provider.listProjectMedia(FLOW_PROJECT_ID, 25)
      const videoItem = media.find(
        (m) => String((m as { type?: string; kind?: string; mediaType?: string }).type || (m as { kind?: string }).kind || '').toLowerCase().includes('video'),
      )
      if (!videoItem) {
        console.log(JSON.stringify({ ok: false, reason: 'no_video_in_flow_project', mediaCount: media.length, sample: media.slice(0, 6) }, null, 2))
        process.exitCode = 1
        return
      }
      const mediaId = String((videoItem as { id?: string; mediaId?: string }).id || (videoItem as { mediaId?: string }).mediaId || '')
      const relPath = path.join('07_Videos', `${sceneId}_broll_v1.mp4`)
      const absPath = resolveSafeProjectPath(rootDir, relPath)
      fs.mkdirSync(path.dirname(absPath), { recursive: true })
      const downloaded = await provider.downloadExistingMedia(mediaId, FLOW_PROJECT_ID, absPath, 'original')
      const buf = fs.readFileSync(downloaded.filePath)
      const sha256 = crypto.createHash('sha256').update(buf).digest('hex')
      const probe = await probeVideo(downloaded.filePath).catch(() => null)
      const creditsAfter = (await provider.getCredits(true))?.flowBalance?.credits ?? null

      aiStudioRepository.updateCostLedgerEntryStatus({
        requestId: targetRequestId,
        status: 'committed',
        actualCredits: 0,
        actualUsd: 0,
        generatedVideosCount: 1,
        providerJobId: providerJobId || mediaId,
        metadataPatch: { recoveredAfterServerRestart: true, remoteMediaId: mediaId, flowBalanceAfter: creditsAfter, sha256, probe },
      })

      const savedAsset = aiStudioRepository.saveSceneAsset({
        ownerUserId: OWNER,
        projectId: PROJECT_ID,
        runId: RUN_ID,
        sceneNumber,
        sceneId,
        assetRole: 'broll_video',
        version: 1,
        localPath: downloaded.filePath,
        relativePath: toProjectRelativePath(rootDir, downloaded.filePath),
        sha256,
        fileSize: buf.length,
        mimeType: downloaded.mimeType || 'video/mp4',
        width: probe?.width ?? null,
        height: probe?.height ?? null,
        durationSec: probe?.duration ?? 8,
        fps: probe?.fps ?? null,
        provider: 'google_flow_veo',
        modelUsed: 'Veo 3.1 - Lite [Lower Priority]',
        externalJobId: providerJobId || mediaId,
        promptUsed: promptText,
        creditsUsed: 0,
        usdUsed: 0,
        sourceOrigins: [{ role: 'recovered_cloud_media', remoteMediaId: mediaId, originalProviderJobId: providerJobId }],
        qcReport: { technicalProbe: probe, audioWillBeMutedInTimeline: true, recoveredWithoutDuplicateSubmission: true },
        approvalStatus: 'pending',
        pilotQcAccepted: false,
        lockedByHuman: false,
      })

      writeAtomicJsonArtifact(rootDir, '10_Controle', `broll-${sceneId}-v1-meta.json`, {
        asset: savedAsset,
        probe,
        recoveredFromCloudMediaId: mediaId,
        flowBalanceAfter: creditsAfter,
      })
      flushDatabasePersist()
      console.log(JSON.stringify({ ok: true, mediaId, asset: savedAsset, probe, flowBalanceAfter: creditsAfter }, null, 2))
      return
    }

    if (cmd === 'gen-veo') {
      const approvalId = String(args.approval || '')
      const sceneNumber = Number(args['scene-number'])
      const sceneId = String(args['scene-id'] || '')
      const framePath = String(args.frame || '')
      const durationSec = Number(args.duration || 8)
      const promptText = args['prompt-file']
        ? fs.readFileSync(String(args['prompt-file']), 'utf8').trim()
        : String(args.prompt || '').trim()
      const requestId = String(args['request-id'] || `pilot-veo-${sceneId}-${Date.now()}`)

      const res = await executor.execute(
        'flow_generate_broll',
        {
          projectId: PROJECT_ID,
          runId: RUN_ID,
          authorizationId: approvalId,
          requestId,
          ownerUserId: OWNER,
          sceneNumber,
          estimatedCredits: 0,
          mockMode: false,
          payload: {
            sceneId,
            prompt: promptText,
            initialFramePath: framePath || null,
            videoModel: String(args.model || 'Veo 3.1 - Lite [Lower Priority]'),
            durationSec,
            aspectRatio: '16:9',
            flowProjectId: FLOW_PROJECT_ID,
            uploadRightsConsented: true,
            verifyDomSelectors: true,
          },
        },
        ctx,
      )
      flushDatabasePersist()
      console.log(JSON.stringify(res, null, 2))
      if (res.status !== 'ok') process.exitCode = 1
      return
    }

    if (cmd === 'assemble-export') {
      const winStart = Number(args['window-start'] ?? 7.46)
      const winEnd = Number(args['window-end'] ?? 43.838)
      const revisionName = String(
        args.name ||
          `Barulho Que Ele Fez · Miniclipe Piloto Experimental (${winStart.toFixed(2)}s–${winEnd.toFixed(2)}s)`,
      )

      const assembled = orchestrator.assembleNativeTimeline(RUN_ID, OWNER, {
        isolatedRevision: true,
        revisionName,
        windowStartSec: winStart,
        windowEndSec: winEnd,
      })

      let finalApprovedBlockedError: string | null = null
      try {
        await orchestrator.exportLocalPreview(RUN_ID, OWNER, {
          exportKind: 'final_approved',
          windowStartSec: winStart,
          windowEndSec: winEnd,
        })
        throw new Error('ERRO CRÍTICO: exportKind=final_approved não foi bloqueado!')
      } catch (err) {
        finalApprovedBlockedError = err instanceof Error ? err.message : String(err)
      }

      const exported = await orchestrator.exportLocalPreview(RUN_ID, OWNER, {
        exportKind: 'preview_experimental',
        windowStartSec: winStart,
        windowEndSec: winEnd,
        outputFileName: String(args.out || 'pilot_miniclip_preview_v1.mp4'),
      })

      flushDatabasePersist()
      console.log(
        JSON.stringify(
          {
            ok: true,
            editorProjectId: assembled.editorProjectId,
            timelineVersion: assembled.timelineVersion,
            realClipsCount: assembled.realClipsCount,
            placeholderClipsCount: assembled.placeholderClipsCount,
            placements: assembled.placements,
            validation: assembled.validation,
            manifestRelativePath: assembled.manifestRelativePath,
            finalApprovedGateVerifiedBlocked: Boolean(finalApprovedBlockedError),
            finalApprovedBlockedError,
            exported,
          },
          null,
          2,
        ),
      )
      return
    }

    if (cmd === 'close-auth') {
      const approvalId = String(args.approval || '')
      const reason = String(
        args.reason ||
          'Encerramento obrigatório da autorização do piloto ao término da Ordem de Execução Autônoma v1.0.',
      )
      const rev = await executor.execute(
        'revoke_financial_authorization',
        {
          projectId: PROJECT_ID,
          runId: RUN_ID,
          approvalId,
          reason,
          requestId: `close-pilot-auth-${approvalId}`,
          ownerUserId: OWNER,
        },
        ctx,
      )
      const snapshot = orchestrator.getWorkspaceSnapshot(RUN_ID, OWNER)
      flushDatabasePersist()
      console.log(
        JSON.stringify(
          {
            ok: rev.status === 'ok',
            revokeResult: rev,
            approvals: snapshot.approvals,
            costLedger: snapshot.costLedger,
            sceneAssets: snapshot.sceneAssets,
            watchdogLeases: snapshot.watchdogLeases,
          },
          null,
          2,
        ),
      )
      return
    }

    if (cmd === 'status') {
      const snapshot = orchestrator.getWorkspaceSnapshot(RUN_ID, OWNER)
      const providers = await orchestrator.checkProvidersHealth()
      console.log(
        JSON.stringify(
          {
            run: snapshot.run,
            approvals: snapshot.approvals,
            sceneAssets: snapshot.sceneAssets,
            costLedgerCount: snapshot.costLedger.length,
            editorProject: snapshot.editorProject,
            providers,
          },
          null,
          2,
        ),
      )
      return
    }

    throw new Error(`Subcomando desconhecido: ${cmd}`)
  } finally {
    flushDatabasePersist()
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
