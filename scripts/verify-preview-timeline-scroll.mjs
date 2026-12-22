import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..')
const require=createRequire(import.meta.url)
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'atlas-preview-scroll-report-'))
const reportPath=path.join(temp,'result.json')
try{
  const env={...process.env,ATLAS_PREVIEW_TIMELINE_SCROLL_REPORT:reportPath}
  delete env.ELECTRON_RUN_AS_NODE
  const headless=process.platform==='linux'&&!env.DISPLAY&&!env.WAYLAND_DISPLAY?['--headless','--ozone-platform=headless','--disable-gpu']:[]
  const child=spawnSync(require('electron'),[...headless,path.join(root,'scripts','test-preview-timeline-scroll.cjs')],{cwd:root,env,stdio:'inherit',windowsHide:true,timeout:60000})
  const report=fs.existsSync(reportPath)?JSON.parse(fs.readFileSync(reportPath,'utf8')):null
  console.log('[preview-timeline-scroll-report]',JSON.stringify(report))
  if(child.error||child.status!==0||report?.ok!==true)throw Error('Preview timeline interaction test failed: '+(report?.error??child.error?.message??'missing positive report (exit '+child.status+')'))
}finally{fs.rmSync(temp,{recursive:true,force:true})}
