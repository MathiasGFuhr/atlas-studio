import { BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { z } from 'zod'
import { IPC } from '../../shared/types'
import { PreviewEditSchema, PreviewModeSchema, PreviewAutomaticConfigSchema, PreviewReferenceRegenerateInputSchema } from '../../shared/atlasPreview/contracts'
import { PreviewAiSendInputSchema } from '../../shared/atlasPreview/chat'
import { ownerStationGate } from '../services/security/ownerStationGate'
import { catalogPreview, createPreview, deletePreview, syncPreview, setPreviewSceneWriter, setPreviewImageReviewer, patchPreview, importPreviewReference, seedMusicCuts, previewGuide, previewWaveform, generatePreviewImages, startAutomaticPreview, pauseAutomaticPreview, resumeAutomaticPreview, finishAutomaticPreview, regenerateAutomaticReference, selectAutomaticReferenceVersion, importAutomaticReference, reconcilePreviewFlow, readPreviewPlan } from '../services/atlasPreview/AtlasPreviewService'
import { PreviewConceptAskInputSchema, PreviewConceptSaveInputSchema } from '../../shared/atlasPreview/concept'
import { askPreviewConcept, assertPreviewConceptIdle, getPreviewConcept, savePreviewConcept } from '../services/atlasPreview/previewConceptService'
import { PreviewVoiceSaveInputSchema } from '../../shared/atlasPreview/voices'
import { allTogether, cancelPreviewVoices, getPreviewVoices, listenPreviewVoices, savePreviewVoices, startManualVoices, type PreviewVoiceDeps } from '../services/atlasPreview/previewVoiceService'
import { logger } from '../services/logging/logger'
import { createPreviewImageReviewer, reviewPreviewImages } from '../services/atlasPreview/previewImageReview'
import { writePreviewScenes } from '../services/atlasPreview/previewSceneDirector'
import { resolveProjectDialogPath } from '../services/storage/projectDialogPath'
import { clearPreviewChat, getPreviewChat, sendPreviewChat, type PreviewChatRuntimeDeps } from '../services/atlasPreview/AtlasPreviewChatService'

import { getPreviewVideos, preparePreviewVideos, controlPreviewVideos, onPreviewDelivered, withPreviewVideoActivity } from '../services/atlasPreview/AtlasPreviewVideoProductionService'

const id=z.string().regex(/^[a-zA-Z0-9_-]{1,96}$/)
const rev=z.number().int().positive()
const role=z.enum(['singer','band','stage','object','camera'])
export function registerAtlasPreviewHandlers(deps: PreviewChatRuntimeDeps & PreviewVoiceDeps = {}){
  setPreviewSceneWriter(input=>writePreviewScenes(input,deps))
  setPreviewImageReviewer(createPreviewImageReviewer(deps))
  // Editor aberto recebe as cenas novas na hora, sem perder o que está sendo editado.
  onPreviewDelivered(event=>{for(const win of BrowserWindow.getAllWindows())if(!win.isDestroyed())win.webContents.send(IPC.editor.projectChanged,event)})
  ipcMain.handle(IPC.atlasPreview.catalog,async()=>{await ownerStationGate.assertAllowed();return withPreviewVideoActivity(catalogPreview())})
  ipcMain.handle(IPC.atlasPreview.create,async(_e,input)=>{
    await ownerStationGate.assertAllowed()
    const data=z.object({projectId:id,trackId:id,mode:PreviewModeSchema,importLive:z.boolean(),secondaryChannelId:id.nullable().optional()}).strict().parse(input)
    const created=await createPreview(data)
    // A montagem já existe: se a escuta não começar, a etapa Ideia oferece tentar de novo.
    // No solo a escuta acha onde a plateia canta.
    if(data.secondaryChannelId||data.mode==='automatic')try{listenPreviewVoices(created.id,data.secondaryChannelId??null,deps)}catch(error){logger.warn('atlas_preview.voice_listen_not_started',{message:error instanceof Error?error.message:String(error)})}
    return created
  })
  ipcMain.handle(IPC.atlasPreview.get,async(_e,p)=>{await ownerStationGate.assertAllowed();return syncPreview(id.parse(p))})
  ipcMain.handle(IPC.atlasPreview.remove,async(_e,p)=>{await ownerStationGate.assertAllowed();assertPreviewConceptIdle(id.parse(p));cancelPreviewVoices(id.parse(p));await deletePreview(id.parse(p),dir=>shell.trashItem(dir))})
  ipcMain.handle(IPC.atlasPreview.patch,async(_e,p,r,op)=>{await ownerStationGate.assertAllowed();return patchPreview(id.parse(p),rev.parse(r),PreviewEditSchema.parse(op))})
  ipcMain.handle(IPC.atlasPreview.importReference,async(_e,p,r,k)=>{
    await ownerStationGate.assertAllowed()
    const pid=id.parse(p),revision=rev.parse(r),kind=role.parse(k)
    const selection=await dialog.showOpenDialog({properties:['openFile'],filters:[{name:'Imagens de referência',extensions:['png','jpg','jpeg','webp']}]})
    if(selection.canceled||!selection.filePaths[0])return null
    return importPreviewReference(pid,revision,selection.filePaths[0],kind)
  })
  ipcMain.handle(IPC.atlasPreview.seedCuts,async(_e,p,r,analyze)=>{await ownerStationGate.assertAllowed();return seedMusicCuts(id.parse(p),rev.parse(r),z.boolean().parse(analyze))})
  ipcMain.handle(IPC.atlasPreview.waveform,async(_e,p)=>{await ownerStationGate.assertAllowed();return previewWaveform(id.parse(p))})
  ipcMain.handle(IPC.atlasPreview.guide,async(_e,p,l,c)=>{await ownerStationGate.assertAllowed();return previewGuide(id.parse(p),id.parse(l),id.parse(c))})
  ipcMain.handle(IPC.atlasPreview.generate,async(_e,p,r,scenes,paid,consent)=>{await ownerStationGate.assertAllowed();return generatePreviewImages(id.parse(p),rev.parse(r),z.array(id).min(1).max(500).parse(scenes),z.boolean().parse(paid),z.boolean().parse(consent))})
  ipcMain.handle(IPC.atlasPreview.startAutomatic,async(_e,p,r,c,paid,consent)=>{await ownerStationGate.assertAllowed();assertPreviewConceptIdle(id.parse(p));return startAutomaticPreview(id.parse(p),rev.parse(r),PreviewAutomaticConfigSchema.parse(c),z.boolean().parse(paid),z.boolean().parse(consent))})
  ipcMain.handle(IPC.atlasPreview.pauseAutomatic,async(_e,p,r)=>{await ownerStationGate.assertAllowed();return pauseAutomaticPreview(id.parse(p),rev.parse(r))})
  ipcMain.handle(IPC.atlasPreview.resumeAutomatic,async(_e,p,r,paid,consent)=>{await ownerStationGate.assertAllowed();return resumeAutomaticPreview(id.parse(p),rev.parse(r),z.boolean().parse(paid),z.boolean().parse(consent))})
  ipcMain.handle(IPC.atlasPreview.finishAutomatic,async(_e,p,r)=>{await ownerStationGate.assertAllowed();return finishAutomaticPreview(id.parse(p),rev.parse(r))})
  ipcMain.handle(IPC.atlasPreview.regenerateReference,async(_e,p,r,input)=>{await ownerStationGate.assertAllowed();return regenerateAutomaticReference(id.parse(p),rev.parse(r),PreviewReferenceRegenerateInputSchema.parse(input))})
  ipcMain.handle(IPC.atlasPreview.selectReferenceVersion,async(_e,p,r,key,refId)=>{await ownerStationGate.assertAllowed();return selectAutomaticReferenceVersion(id.parse(p),rev.parse(r),z.string().trim().min(1).max(64).parse(key),id.parse(refId))})
  ipcMain.handle(IPC.atlasPreview.importAutomaticReference,async(_e,p,r,key)=>{
    await ownerStationGate.assertAllowed()
    const pid=id.parse(p),revision=rev.parse(r),refKey=z.string().trim().min(1).max(64).parse(key)
    let defaultPath:string|undefined
    try{defaultPath=resolveProjectDialogPath({projectId:readPreviewPlan(pid).sourceProjectId})}catch{/* fallback padrão do sistema */}
    const selection=await dialog.showOpenDialog({
      ...(defaultPath?{defaultPath}:{}),
      title:'Importar imagem de referência',
      properties:['openFile'],
      filters:[{name:'Imagens de referência',extensions:['png','jpg','jpeg','webp']}],
    })
    if(selection.canceled||!selection.filePaths[0])return null
    return importAutomaticReference(pid,revision,refKey,selection.filePaths[0])
  })
  ipcMain.handle(IPC.atlasPreview.reconcileFlow,async(_e,p,r,confirmReset)=>{await ownerStationGate.assertAllowed();return reconcilePreviewFlow(id.parse(p),rev.parse(r),z.boolean().optional().default(false).parse(confirmReset))})
  ipcMain.handle(IPC.atlasPreview.videoGet,async(_e,p)=>{await ownerStationGate.assertAllowed();return getPreviewVideos(id.parse(p))})
  ipcMain.handle(IPC.atlasPreview.videoPrepare,async(_e,p,r)=>{await ownerStationGate.assertAllowed();return preparePreviewVideos(id.parse(p),rev.parse(r))})
  ipcMain.handle(IPC.atlasPreview.videoControl,async(_e,p,r,a,confirmed,scene)=>{await ownerStationGate.assertAllowed();return controlPreviewVideos(id.parse(p),rev.parse(r),z.enum(['start','pause','cancel','retry','deliver','release']).parse(a),z.boolean().parse(confirmed),id.optional().parse(scene))})
  ipcMain.handle(IPC.atlasPreview.reviewImages,async(_e,p,withAi)=>{await ownerStationGate.assertAllowed();return reviewPreviewImages(syncPreview(id.parse(p)),z.boolean().parse(withAi),deps)})
  ipcMain.handle(IPC.atlasPreview.chatGet,async(_e,p)=>{await ownerStationGate.assertAllowed();return getPreviewChat(id.parse(p),deps)})
  ipcMain.handle(IPC.atlasPreview.chatSend,async(_e,input)=>{await ownerStationGate.assertAllowed();return sendPreviewChat(PreviewAiSendInputSchema.parse(input),deps)})
  ipcMain.handle(IPC.atlasPreview.chatClear,async(_e,p)=>{await ownerStationGate.assertAllowed();return clearPreviewChat(id.parse(p),deps)})
  ipcMain.handle(IPC.atlasPreview.conceptGet,async(_e,p)=>{await ownerStationGate.assertAllowed();return getPreviewConcept(id.parse(p))})
  ipcMain.handle(IPC.atlasPreview.conceptSave,async(_e,input)=>{await ownerStationGate.assertAllowed();savePreviewConcept(PreviewConceptSaveInputSchema.parse(input))})
  ipcMain.handle(IPC.atlasPreview.conceptAsk,async(_e,input)=>{await ownerStationGate.assertAllowed();return askPreviewConcept(PreviewConceptAskInputSchema.parse(input),deps)})
  ipcMain.handle(IPC.atlasPreview.voicesGet,async(_e,p)=>{await ownerStationGate.assertAllowed();return getPreviewVoices(id.parse(p))})
  ipcMain.handle(IPC.atlasPreview.voicesListen,async(_e,p,c)=>{await ownerStationGate.assertAllowed();return listenPreviewVoices(id.parse(p),id.nullable().parse(c),deps)})
  ipcMain.handle(IPC.atlasPreview.voicesCancel,async(_e,p)=>{await ownerStationGate.assertAllowed();return cancelPreviewVoices(id.parse(p))})
  ipcMain.handle(IPC.atlasPreview.voicesSave,async(_e,input)=>{await ownerStationGate.assertAllowed();return savePreviewVoices(PreviewVoiceSaveInputSchema.parse(input))})
  ipcMain.handle(IPC.atlasPreview.voicesManual,async(_e,p,c)=>{await ownerStationGate.assertAllowed();return startManualVoices(id.parse(p),id.nullable().parse(c))})
  ipcMain.handle(IPC.atlasPreview.voicesTogether,async(_e,p,c)=>{await ownerStationGate.assertAllowed();return allTogether(id.parse(p),id.nullable().parse(c))})
}
