import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { afterEach,beforeEach,describe,expect,it,vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb } from '../aiStudio/aiStudioTestDb'
import { setNeuralEnabled,setNeuralFeature } from './NeuralAccessPolicy'
import { inspectNeuralVideo,parseNeuralVisionSamples } from './NeuralVisionInspection'
let db:AppDatabase,root:string
const identity=vi.hoisted(()=>vi.fn(async()=> 'a'))
vi.mock('../../db/database',()=>({getDb:()=>db,requestDatabasePersistSoon:()=>true}))
vi.mock('../../paths',()=>({getUserDataPath:()=>root}))
vi.mock('./NeuralIdentity',()=>({resolveNeuralOwner:identity}))
vi.mock('../audio/ffmpeg',()=>({runFfmpegResult:vi.fn()}))
const now='2026-12-19T12:00:00.000Z'
const input={expectedAccountId:'a',editorProjectId:'editor',assetId:'asset',confirmLocalInspection:true as const}
const setVision=(enabled:boolean)=>setNeuralFeature('a',{expectedAccountId:'a',feature:'vision',enabled})
const sample='frame:0 pts:0 pts_time:0\nlavfi.signalstats.YMIN=30\nlavfi.signalstats.YMAX=60\nlavfi.signalstats.YAVG=45\nlavfi.signalstats.SATAVG=40\n'
const fake=()=>({code:0,stdout:sample,stderr:''})
describe('Neural Vision — análise local limitada e explícita',()=>{
  let video:string
  beforeEach(async()=>{
    db=await createIsolatedTestDb();identity.mockResolvedValue('a');root=fs.mkdtempSync(path.join(os.tmpdir(),'neural-vision-test-'))
    const dir=path.join(root,'editor','editor','asset');fs.mkdirSync(dir,{recursive:true})
    video=path.join(dir,'test.mp4');fs.writeFileSync(video,'synthetic mock bytes')
    db.prepare('INSERT INTO channels(id,name,created_at,updated_at) VALUES (?,?,?,?)').run('ch','Ch',now,now)
    db.prepare('INSERT INTO artist_profiles(id,owner_user_id,channel_id,stage_name,created_at,updated_at) VALUES (?,?,?,?,?,?)').run('profile','a','ch','Ch',now,now)
    db.prepare('INSERT INTO projects(id,name,channel_id,created_at,updated_at) VALUES (?,?,?,?,?)').run('song','Song','ch',now,now)
    db.prepare('INSERT INTO editor_projects(id,name,music_project_id,channel_id,timeline_version,timeline_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)').run('editor','Editor','song','ch',1,'{}',now,now)
    db.prepare('INSERT INTO ai_studio_runs(id,owner_user_id,project_id,channel_id,editor_project_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?)').run('run','a','song','ch','editor',now,now)
    db.prepare('INSERT INTO editor_assets(id,project_id,kind,name,source_path,created_at) VALUES (?,?,?,?,?,?)').run('asset','editor','video','test',video,now)
    setNeuralEnabled('a',{expectedAccountId:'a',enabled:true})
  })
  afterEach(()=>fs.rmSync(root,{recursive:true,force:true}))
  it('exige opt-in, conta e arquivo gerenciado; rejeita travessia e links',async()=>{
    const run=vi.fn(async()=>fake())
    await expect(inspectNeuralVideo('a',input,run)).rejects.toThrow()
    setVision(true)
    await expect(inspectNeuralVideo('b',input,run)).rejects.toThrow()
    await expect(inspectNeuralVideo('a',{...input,editorProjectId:'foreign'},run)).rejects.toThrow()
    const outside=path.join(root,'outside.mp4');fs.writeFileSync(outside,'test')
    db.prepare('UPDATE editor_assets SET source_path=? WHERE id=?').run(outside,'asset')
    await expect(inspectNeuralVideo('a',input,run)).rejects.toThrow()
    if(process.platform!=='win32'){
      fs.unlinkSync(video);fs.symlinkSync(outside,video)
      db.prepare('UPDATE editor_assets SET source_path=? WHERE id=?').run(video,'asset')
      await expect(inspectNeuralVideo('a',input,run)).rejects.toThrow()
    }
    expect(run).not.toHaveBeenCalled()
  })
  it('usa uma cópia temporária, FFmpeg limitado, sem retornar caminhos ou escrever memória',async()=>{
    setVision(true)
    const run=vi.fn(async(args:string[])=>{
      expect(args).toContain('file,pipe')
      expect(args).toContain('trim=duration=8,fps=4,scale=240:-2,format=yuv420p,signalstats,metadata=print:file=-')
      expect(args).not.toContain(video)
      return fake()
    })
    const result=await inspectNeuralVideo('a',input,run)
    expect(result).toMatchObject({sampleCount:1,meanLuma:45,contrastSpread:30,inspection:'sampled_local_metrics'})
    expect(result.sourceSha256).toMatch(/^[a-f0-9]{64}$/)
    const copied=run.mock.calls[0]![0][run.mock.calls[0]![0].indexOf('-i')+1]!
    expect(fs.existsSync(copied)).toBe(false)
    expect(JSON.stringify(result)).not.toContain(root)
    expect(db.prepare('SELECT COUNT(*) AS n FROM ai_studio_memory_items').get()?.n).toBe(0)
  })
  it('descarta revogação/reativação, alterações de mídia e logs incompletos',async()=>{
    setVision(true)
    await expect(inspectNeuralVideo('a',input,async()=>{setVision(false);setVision(true);return fake()})).rejects.toThrow()
    await expect(inspectNeuralVideo('a',input,async()=>{fs.appendFileSync(video,'changed');return fake()})).rejects.toThrow()
    expect(()=>parseNeuralVisionSamples(sample.replace('lavfi.signalstats.SATAVG=40',''))).toThrow()
  })
  const ffmpeg=spawnSync('ffmpeg',['-version'],{encoding:'utf8'}).status===0
  it.skipIf(!ffmpeg)('decodifica MP4 sintético real no FFmpeg local e mede 12 amostras de cor',async()=>{
    const encoded=spawnSync('ffmpeg',['-y','-nostdin','-v','error','-f','lavfi','-i','color=c=blue:s=320x180:r=24','-t','3','-c:v','mpeg4',video],{encoding:'utf8'})
    expect(encoded.status).toBe(0)
    setVision(true)
    const report=await inspectNeuralVideo('a',input,async args=>{
      const out=spawnSync('ffmpeg',args,{encoding:'utf8',timeout:15000,maxBuffer:1024*1024})
      return {code:out.status,stdout:out.stdout,stderr:out.stderr}
    })
    expect(report.sampleCount).toBe(12)
    expect(report.lastSampleSec).toBe(2.75)
    expect(report.meanLuma).toBeCloseTo(41,0)
  })
})
