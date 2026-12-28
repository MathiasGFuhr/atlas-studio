import { deflateSync } from 'node:zlib'
import type { StageCamera, StageLayout } from '../../../shared/atlasPreview/contracts'
import { projectEntities, projectPoint, guideColor } from '../../../shared/atlasPreview/stageGeometry'

function crc32(data: Buffer): number {
  let c=0xffffffff
  for(const b of data){c^=b;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0)}
  return (c^0xffffffff)>>>0
}
function chunk(type:string,data:Buffer) {
  const name=Buffer.from(type),len=Buffer.alloc(4),crc=Buffer.alloc(4)
  len.writeUInt32BE(data.length);crc.writeUInt32BE(crc32(Buffer.concat([name,data])))
  return Buffer.concat([len,name,data,crc])
}
/** Deterministic local geometry guide, not a photorealistic generation or a visual classifier. */
export function renderStageGuide(layout:StageLayout,camera:StageCamera,width=768,height=432):Buffer{
  const pix=Buffer.alloc(width*height*3)
  type RGB=[number,number,number]
  const put=(x:number,y:number,c:RGB)=>{x=Math.round(x);y=Math.round(y);if(x<0||x>=width||y<0||y>=height)return;const p=(y*width+x)*3;pix[p]=c[0];pix[p+1]=c[1];pix[p+2]=c[2]}
  const rect=(x:number,y:number,w:number,h:number,c:RGB)=>{for(let yy=Math.max(0,Math.floor(y));yy<Math.min(height,Math.ceil(y+h));yy++)for(let xx=Math.max(0,Math.floor(x));xx<Math.min(width,Math.ceil(x+w));xx++)put(xx,yy,c)}
  const line=(a:{x:number;y:number},b:{x:number;y:number},c:RGB)=>{
    const ax=a.x*width,ay=a.y*height,bx=b.x*width,by=b.y*height
    const n=Math.min(4096,Math.max(1,Math.ceil(Math.hypot(bx-ax,by-ay))))
    for(let i=0;i<=n;i++)put(ax+(bx-ax)*i/n,ay+(by-ay)*i/n,c)
  }
  const circle=(cx:number,cy:number,r:number,c:RGB)=>{const rr=Math.min(Math.max(r,1),width);for(let y=Math.max(0,Math.floor(cy-rr));y<Math.min(height,cy+rr);y++)for(let x=Math.max(0,Math.floor(cx-rr));x<Math.min(width,cx+rr);x++)if((x-cx)**2+(y-cy)**2<=rr**2)put(x,y,c)}
  rect(0,0,width,height,[38,36,35]);rect(0,height*.55,width,height*.45,[66,62,58])
  const project=(x:number,y:number,z:number)=>projectPoint({x,y,z},camera,width/height)
  for(let x=-layout.width/2;x<=layout.width/2;x+=1){const a=project(x,-layout.depth/2,0),b=project(x,layout.depth/2,0);if(a&&b)line(a,b,[102,96,91])}
  for(let y=-layout.depth/2;y<=layout.depth/2;y+=1){const a=project(-layout.width/2,y,0),b=project(layout.width/2,y,0);if(a&&b)line(a,b,[102,96,91])}
  for(const p of projectEntities(layout,camera,width/height)){
    const hex=guideColor(layout,p.entity).slice(1),c:RGB=[parseInt(hex.slice(0,2),16),parseInt(hex.slice(2,4),16),parseInt(hex.slice(4,6),16)]
    const x=p.base.x*width, y=p.base.y*height, top=p.top.y*height, h=Math.min(height*2,Math.max(3,p.size*height))
    if(p.entity.kind==='singer'||p.entity.kind==='musician'||p.entity.kind==='audience'){
      circle(x,top+h*.12,h*.12,c);rect(x-h*.16,top+h*.25,h*.32,h*.46,c);rect(x-h*.14,top+h*.71,h*.1,h*.29,c);rect(x+h*.04,top+h*.71,h*.1,h*.29,c)
    }else if(/microfone/i.test(p.entity.name)){
      // Pedestal fino: um bloco inteiro cobria a boca do cantor no guia.
      rect(x-h*.012,y-h,h*.024,h,c);circle(x,y-h,h*.03,c)
    }else{rect(x-h*.13,y-h,h*.26,h,c)}
  }
  const raw=Buffer.alloc((width*3+1)*height)
  for(let y=0;y<height;y++)pix.copy(raw,y*(width*3+1)+1,y*width*3,(y+1)*width*3)
  const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(width,0);ihdr.writeUInt32BE(height,4);ihdr[8]=8;ihdr[9]=2
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))])
}
