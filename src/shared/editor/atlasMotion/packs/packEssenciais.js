export function registerPack(M) {
'use strict';
const {clamp,smooth,text,pieces,line,rect,arc,clip}=M.utils,PI=Math.PI,TAU=2*PI,S=t=>smooth(t),P=(t,a,b)=>S((t-a)/(b-a));
const serif='Georgia, Times New Roman, serif',sans='Arial, sans-serif',display='Impact, Arial Narrow, sans-serif',mono='Courier New, monospace',italic='Palatino Linotype, Georgia, serif';
const hash=n=>{let x=Math.sin(n*127.1+311.7)*43758.5453123;return x-Math.floor(x)};
const blend=(a,b,t)=>{let x=parseInt(a.slice(1),16),y=parseInt(b.slice(1),16);return '#'+[16,8,0].map(k=>Math.round(((x>>k)&255)*(1-t)+((y>>k)&255)*t).toString(16).padStart(2,'0')).join('')};
function group(c,x,y,a,fn,sx=1,sy=sx,rot=0){c.save();c.translate(x,y);c.rotate(rot);c.scale(sx,sy);c.globalAlpha*=clamp(a);fn();c.restore()}
function polygon(c,pts,fn){c.save();c.beginPath();pts.forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y));c.closePath();c.clip();fn();c.restore()}
function path(c,pts,color,a=1,w=2){if(pts.length<2)return;c.save();c.globalAlpha*=clamp(a);c.strokeStyle=color;c.lineWidth=w;c.lineCap='round';c.lineJoin='round';c.beginPath();pts.forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y));c.stroke();c.restore()}
function dot(c,x,y,r,col,a=1){c.save();c.globalAlpha*=clamp(a);c.fillStyle=col;c.beginPath();c.arc(x,y,Math.max(.01,r),0,TAU);c.fill();c.restore()}
function canvas(w,h){return M.createCanvas(w,h)}
const cache=new Map();M.registerDisposer(()=>{for(const v of cache.values())if(v&&v.b){v.b.width=0;v.b.height=0}cache.clear()});function remember(key,fn){if(cache.has(key)){const v=cache.get(key);cache.delete(key);cache.set(key,v);return v}const v=fn();cache.set(key,v);while(cache.size>18)cache.delete(cache.keys().next().value);return v}
// Glyph buffer has no background. Surface treatments are clipped to the glyph alpha.
function layer(title,o,p,style,quality){let key=JSON.stringify([title,o,p.titleColor,p.accent,style,quality]);return remember(key,()=>{
 let W=Math.ceil(o.max+100),H=Math.ceil(o.height+100),r=quality,b=canvas(W*r,H*r),x=b.getContext('2d');x.scale(r,r);let a=o.align==='left'?-o.max/2:o.align==='right'?o.max/2:0;
 const paint=(opt={})=>text(x,title,W/2+a,H/2,{...o,color:p.titleColor,...opt});
 if(style==='outline'){paint({stroke:true,strokeWidth:2.7});}
 else if(style==='engrave'){paint({color:p.accent,stroke:true,strokeWidth:5});paint({});}
 else{paint();if(['foil','glass','chrome','sunset','ink','halftone','press','hatch','scan','paper','grain','mosaic','emboss','duo','cut'].includes(style)){
 x.globalCompositeOperation='source-in';
 if(['foil','glass','chrome','sunset','emboss','duo'].includes(style)){let g=x.createLinearGradient(0,H*.25,0,H*.8);let stops=style==='chrome'?[[0,blend(p.titleColor,'#ffffff',.8)],[.26,p.titleColor],[.49,blend(p.titleColor,'#000000',.65)],[.53,blend(p.titleColor,'#ffffff',.9)],[.8,p.accent],[1,p.titleColor]]:style==='glass'?[[0,blend(p.titleColor,'#ffffff',.6)],[.35,p.titleColor],[.6,blend(p.titleColor,p.accent,.65)],[1,p.titleColor]]:style==='duo'?[[0,p.titleColor],[.49,p.titleColor],[.5,p.accent],[1,p.accent]]:[[0,blend(p.titleColor,'#ffffff',.35)],[.35,p.titleColor],[.62,blend(p.titleColor,p.accent,.4)],[1,blend(p.titleColor,'#000000',.22)]];stops.forEach(([z,c])=>g.addColorStop(z,c));x.fillStyle=g;x.fillRect(0,0,W,H)}
 else {x.fillStyle=p.titleColor;x.fillRect(0,0,W,H);x.globalCompositeOperation='source-atop';let dark=blend(p.titleColor,'#000000',.48);x.fillStyle=dark;
 if(style==='halftone')for(let j=0;j<H;j+=8)for(let i=0;i<W;i+=8){x.beginPath();x.arc(i+(j%16?4:0),j,1.2+1.4*hash(i+j*W),0,TAU);x.fill()}
 else if(style==='hatch'||style==='scan'){x.strokeStyle=blend(p.titleColor,p.accent,.65);x.lineWidth=style==='scan'?1.8:2;for(let j=-W;j<H;j+=style==='scan'?7:12){x.beginPath();x.moveTo(0,j);x.lineTo(W,j+(style==='scan'?0:W*.5));x.stroke()}}
 else if(style==='mosaic'){for(let i=0;i<W;i+=26)for(let j=0;j<H;j+=26){x.fillStyle=blend(p.titleColor,p.accent,.13+.40*hash(i*17+j));x.fillRect(i,j,25,25)}}
 else {let num=style==='paper'?1400:style==='press'?1100:style==='ink'?1600:850;for(let i=0;i<num;i++){let a=hash(i*5),xx=hash(i*5+1)*W,yy=hash(i*5+2)*H;x.globalAlpha=style==='ink'?.15+.4*a:.12+.18*a;x.fillRect(xx,yy,1+hash(i*5+3)*5,1+hash(i*5+4)*2)}x.globalAlpha=1;if(style==='cut'){x.globalCompositeOperation='destination-out';for(let i=0;i<8;i++)x.fillRect(0,H*(.33+i*.045),W,1.4)}}}
 }}
 let samples=[];if(style==='particle'){const tiny=canvas(180,Math.round(H/W*180)),g=tiny.getContext('2d');g.drawImage(b,0,0,tiny.width,tiny.height);const d=g.getImageData(0,0,tiny.width,tiny.height).data;for(let yy=0;yy<tiny.height;yy+=2)for(let xx=0;xx<tiny.width;xx+=2){if(d[(yy*tiny.width+xx)*4+3]>100)samples.push([xx/tiny.width*W-W/2,yy/tiny.height*H-H/2]);}samples=samples.filter((_,i)=>i%Math.max(1,Math.ceil(samples.length/320))===0)}
 return {b,W,H,r,samples};});}
function blit(d,opts={}){const {c,l}=d,{x=0,y=0,a=1,sx=1,sy=sx,rot=0,blur=0}=opts;group(c,x,y,a,()=>{if(blur)c.filter=`blur(${blur}px)`;c.drawImage(l.b,-l.W/2,-l.H/2,l.W,l.H)},sx,sy,rot)}
function stripe(d,i,n,dx=0,dy=0,a=1,vertical=false,scale=1){let{c,l}=d;let w=vertical?l.W/n:l.W,h=vertical?l.H:l.H/n,x=vertical?i*w:0,y=vertical?0:i*h;group(c,dx,dy,a,()=>{c.drawImage(l.b,x*l.r,y*l.r,w*l.r,h*l.r,x-l.W/2,y-l.H/2,w*(vertical?scale:1),h*(vertical?1:scale))})}
function textFit(c,s,o){let size=o.size;c.save();for(let i=0;i<30;i++){c.font=`${o.italic?'italic ':''}${o.weight} ${size}px ${o.family}`;let rows=0;for(let para of String(s).split('\n')){let row='';for(let word of para.split(/\s+/)){let n=row?row+' '+word:word;if(row&&c.measureText(n).width+n.length*o.track>o.max){rows++;row=word}else row=n}rows++}if(rows*size*1.17<=o.height&&String(s).split(/\s+/).every(w=>c.measureText(w).width+w.length*o.track<=o.max))break;size*=.9}c.restore();return {...o,size,maxLines:Math.max(1,Math.floor(o.height/(size*1.17))),leading:1.17}}
function glyph(d,fn){pieces(d.c,d.title,d.anchor,0,d.o,fn)}
// 30 separately implemented choreographies, each with a specific graphic surface.
const effects=[
['Silver Gate','Cinema','foil',serif,400,3,'Máscara óptica dupla, metal acetinado e eixo simétrico.',d=>{let a=S(d.q);clip(d.c,-d.w*a,-d.h,d.w*2*a,d.h*2,()=>blit(d,{a:clamp(a*2)}));for(let s of [-1,1])line(d.c,s*d.w*a,-d.h*.85,s*d.w*a,d.h*.85,d.p.accent,Math.sin(PI*a)*.8,2)}],
['Wet Ink','Assinaturas','ink',italic,400,0,'Frente de tinta irregular e pequenos depósitos de pigmento.',d=>{let a=S(d.q),pts=[[-d.w,-d.h]];for(let j=0;j<=24;j++)pts.push([-d.w+2*d.w*a+Math.sin(j*2.2+a*6)*36*Math.sin(PI*a),-d.h+j*d.h/12]);pts.push([-d.w,d.h]);polygon(d.c,pts,()=>blit(d,{a:clamp(a*3)}));}],
['Foundry','Rock','chrome',display,800,0,'Extrusão simulada em camadas e reflexo metálico recortado.',d=>{let a=S(d.q);for(let i=16;i>=1;i--)blit(d,{x:i*(.65+2*(1-a)),y:i*(.72+2*(1-a)),a:a*.33});blit(d,{a,sx:1+.16*(1-a),sy:1+.16*(1-a)})}],
['Dust Choir','Gospel','particle',serif,400,1,'Partículas amostradas da própria máscara dos caracteres.',d=>{let a=S(d.q);d.l.samples.forEach(([x,y],i)=>{let th=hash(i)*TAU,k=1-a;dot(d.c,x+Math.cos(th)*k*(180+hash(i+9)*200),y+Math.sin(th)*k*180,2.1+k,d.p.titleColor,a*(1-P(a,.55,1)))});blit(d,{a:P(a,.33,1)})}],
['Broken Print','Rock','press',display,800,2,'Recortes de impressão e tiras que encaixam fora de fase.',d=>{for(let i=0;i<11;i++){let a=P(d.q,hash(i)*.3,.7+hash(i)*.28);stripe(d,i,11,(i%2?1:-1)*200*(1-a),18*(1-a),a)}}],
['Tape Drift','Analógico','scan',mono,700,0,'Deriva de fita analógica com bandas de leitura e textura de scan.',d=>{let a=S(d.q);for(let i=0;i<18;i++)stripe(d,i,18,Math.sin(i*2.4+a*14)*110*(1-a),0,a);if(a<1)line(d.c,-d.w,d.h*(1-2*a),d.w,d.h*(1-2*a),d.p.accent,Math.sin(PI*a)*.65,3)}],
['Velvet Fold','Editorial','glass',serif,400,-1,'Duas folhas articuladas se abrem em perspectiva simulada.',d=>{let a=S(d.q);for(let i=0;i<2;i++){let s=i?1:-1;clip(d.c,i?0:-d.w,-d.h,d.w,d.h*2,()=>blit(d,{x:s*110*(1-a),sx:.08+.92*a,sy:1+.1*(1-a),a}))}}],
['Waveform','Experimental','duo',sans,800,-1,'Deslocamento ondulatório por colunas, com preenchimento bicolor.',d=>{let a=S(d.q);for(let i=0;i<44;i++)stripe(d,i,44,0,Math.sin(i*.29+d.q*TAU)*100*(1-a),a,true)}],
['Letterpress','Country','press',serif,700,2,'Impressão em relevo com impacto de matriz e pequenas sombras.',d=>{let a=S(d.q);blit(d,{x:5,y:7,a:.3*a});blit(d,{a,sx:1+.19*(1-a),sy:1+.19*(1-a)});if(d.q<.42)blit(d,{a:Math.sin(PI*clamp(d.q/.42))*.24,sx:1.12,sy:1.12})}],
['Glass Fragments','Cinema','glass',sans,400,5,'Seis fragmentos poligonais com deslocamento e encaixe preciso.',d=>{for(let i=0;i<6;i++){let x=-d.w+i*d.w/3,w=d.w/3,a=P(d.q,i*.04,.76+i*.045);polygon(d.c,[[x,-d.h],[x+w+48,-d.h],[x+w-48,d.h],[x-48,d.h]],()=>blit(d,{x:Math.sin(i*5)*120*(1-a),y:(i%2?1:-1)*95*(1-a),a}))}if(d.q>.9)blit(d,{a:P(d.q,.9,1)})}],
['Cathedral','Gospel','engrave',serif,400,4,'Revelação ascendente do contorno e preenchimento de dentro para fora.',d=>{let a=S(d.q);text(d.c,d.title,d.anchor,0,{...d.o,color:d.p.accent,stroke:true,strokeWidth:2,alpha:Math.sin(PI*a)});clip(d.c,-d.w,-d.h*a,d.w*2,d.h*a*2,()=>blit(d,{a}))}],
['Paper Cut','Urban','paper',sans,800,-2,'Colagem de letras com rotações independentes e alinhamento editorial.',d=>{glyph(d,(i,n)=>{let a=P(d.q,hash(i)*.32,.64+hash(i)*.35);return{alpha:a,dx:(hash(i+20)-.5)*140*(1-a),dy:(hash(i+70)-.5)*180*(1-a),rot:(hash(i+30)-.5)*.75*(1-a)}});}],
['Iris Noir','Cinema','grain',serif,400,5,'Diafragma circular com granulação restrita às letras.',d=>{let a=S(d.q);d.c.save();d.c.beginPath();d.c.arc(0,0,Math.hypot(d.w,d.h)*a,0,TAU);d.c.clip();blit(d,{a:clamp(a*3)});d.c.restore();arc(d.c,0,0,Math.hypot(d.w,d.h)*a,-1.3,.2,d.p.accent,Math.sin(PI*a),2)}],
['Elastic Score','Experimental','plain',sans,700,0,'Compressão e expansão de cada coluna como uma pauta elástica.',d=>{let a=S(d.q);for(let i=0;i<30;i++){let z=1+Math.sin(i*.45+a*6)*.55*(1-a);stripe(d,i,30,0,0,a,true,z)}if(a>.82)blit(d,{a:P(a,.82,1)})}],
['Copper Shadow','Country','foil',serif,700,0,'Sombra longa animada e acabamento de cobre suave.',d=>{let a=S(d.q);for(let i=9;i>=1;i--)blit(d,{x:-i*3*(1-a*.65),y:i*3*(1-a*.65),a:.13*a});blit(d,{a,x:60*(1-a),y:-55*(1-a)})}],
['Neon Trace','Urban','outline',display,800,3,'Contorno com brilho interno e pulsos de intensidade controlados.',d=>{let a=S(d.q);clip(d.c,-d.w,-d.h,d.w*2*a,d.h*2,()=>{blit(d,{a:.37*a,blur:10});blit(d,{a:clamp(a*2)})})}],
['Contact Sheet','Analógico','halftone',mono,700,0,'Quadros de contato entram por blocos de exposição independentes.',d=>{for(let y=0;y<3;y++)for(let x=0;x<6;x++){let a=P(d.q,hash(y*6+x)*.28,.7+hash(y*6+x)*.28);clip(d.c,-d.w+x*d.w/3,-d.h+y*d.h*2/3,d.w/3*a+.5,d.h*2/3,()=>blit(d,{a}))}}],
['Orbital Words','Experimental','plain',sans,400,3,'Caracteres em trajetórias elípticas convergentes.',d=>{glyph(d,(i,n)=>{let a=P(d.q,i/Math.max(n,1)*.26,.72+i/Math.max(n,1)*.26),th=(1-a)*PI*1.3*(i%2?1:-1);return{alpha:a,dx:Math.sin(th)*130,dy:(Math.cos(th)-1)*85,rot:Math.sin(th)*.22}})}],
['Silk Ribbon','Editorial','sunset',italic,400,0,'Ondulação de tecido em bandas horizontais com brilho acetinado.',d=>{let a=S(d.q);for(let i=0;i<36;i++)stripe(d,i,36,Math.sin(i*.18+d.q*TAU)*135*(1-a),0,a)}],
['Oblique Type','Urban','hatch',sans,900,-2,'Revelação em lâmina oblíqua e hachuras de impressão.',d=>{let a=S(d.q),x=-d.w+2*d.w*a;polygon(d.c,[[-d.w-100,-d.h],[x+120,-d.h],[x-120,d.h],[-d.w-100,d.h]],()=>blit(d,{a:clamp(a*2)}));if(a>.9)blit(d,{a:P(a,.9,1)})}],
['Ghost Choir','Gospel','plain',serif,400,2,'Vozes visuais em três planos convergem em uma única frase.',d=>{let a=S(d.q);for(let i of [-2,-1,1,2])blit(d,{x:i*55*(1-a),y:i*28*(1-a),a:Math.sin(PI*a)*.22,blur:5*Math.abs(i)*(1-a)});blit(d,{a,sx:1+.07*(1-a)})}],
['Film Burn','Analógico','grain',sans,700,1,'Exposição irregular com halo que permanece restrito ao título.',d=>{let a=S(d.q);blit(d,{a:a*.6,blur:28*(1-a),sx:1+.13*(1-a)});clip(d.c,-d.w,-d.h,2*d.w*a,d.h*2,()=>blit(d,{a:clamp(a*3)}))}],
['Bas Relief','Classical','emboss',serif,700,1,'Relevo simulado com volume raso e luz de superfície.',d=>{let a=S(d.q);for(let i=8;i>=1;i--)blit(d,{x:i*(1-a*.7),y:-i*(1-a*.7),a:.2*a});blit(d,{a,sy:.7+.3*a})}],
['Stained Glass','Gospel','mosaic',serif,400,0,'Vidro colorido em células com revelação por janelas verticais.',d=>{for(let i=0;i<12;i++){let a=P(d.q,Math.abs(i-5.5)/6*.28,.7+Math.abs(i-5.5)/6*.28);stripe(d,i,12,0,(i%2?1:-1)*100*(1-a),a,true)}}],
['Quiet Letter','Acústico','paper',italic,400,0,'Escrita revelada por gesto progressivo, com terminação de linha.',d=>{let a=S(d.q);clip(d.c,-d.w,-d.h,2*d.w*a,d.h*2,()=>blit(d,{a:clamp(a*3)}));let v=P(a,.45,1);path(d.c,Array.from({length:Math.floor(v*48)+1},(_,i)=>[-d.w*.37+i*d.w*.74/48,d.h*.62-Math.sin(i/48*PI)*14]),d.p.accent,v,2)}],
['Hard Cut','Rock','cut',display,800,2,'Montagem de metades tipográficas em cortes rítmicos.',d=>{let a=S(d.q);for(let i=0;i<5;i++)stripe(d,i,5,(i%2?1:-1)*Math.ceil((1-a)*5)/5*170,0,a);}],
['Perspective Hall','Classical','plain',serif,400,5,'Planos de profundidade aproximam-se com escala e foco simulados.',d=>{let a=S(d.q);for(let i=3;i>=1;i--)blit(d,{sx:1+i*.25*(1-a),a:Math.sin(PI*a)*.12,blur:i*5*(1-a)});blit(d,{a,sx:.2+.8*a,sy:.2+.8*a})}],
['Duotone Relay','Live','duo',sans,800,1,'Duas cores no mesmo corpo tipográfico com revelação alternada.',d=>{let a=S(d.q);clip(d.c,-d.w,-d.h,2*d.w*a,d.h,()=>blit(d,{a}));clip(d.c,d.w-2*d.w*a,0,2*d.w*a,d.h,()=>blit(d,{a}))}],
['Night Pulse','Live','chrome',sans,700,4,'Acentos de luz e escala em pulso, com acabamento de metal escuro.',d=>{let a=S(d.q),pulse=Math.sin(a*PI*3)*(1-a);blit(d,{a:clamp(a*2),sx:.72+.28*a+.09*pulse,sy:.72+.28*a+.09*pulse});arc(d.c,0,0,Math.min(d.w,d.h)*(.6+a),0,TAU*a,d.p.accent,Math.sin(PI*a)*.45,2)}],
['Final Breath','Acústico','plain',serif,400,1,'Respiração tipográfica: foco, expansão mínima e silêncio.',d=>{let a=S(d.q);blit(d,{a,sx:.96+.04*a,sy:.96+.04*a,blur:14*(1-a)})}]
];
// Motifs are local to the title, drawn only around its safe box. No full-screen opaque backgrounds.
function motif(d,i,a){let {c,p,w,h}=d, col=p.accent, f=.65*a;const L=(x,y,X,Y,k=1)=>line(c,x,y,X,Y,col,f*k,1.8), D=(x,y,r,k=1)=>dot(c,x,y,r,col,f*k);let u=Math.min(w*.73,440),v=Math.min(h*.83,185);switch(i){
case 0: L(-u*a,v,u*a,v,.8);D(0,v,3);break;
case 1: path(c,Array.from({length:28},(_,n)=>[-u+n*u*2/27,v+Math.sin(n*.19)*7]),col,f,1.8);break;
case 2: for(let k=0;k<3;k++){L(-u-40+k*9,-v,-u-40+k*9,-v+36*a);L(u+40-k*9,v,u+40-k*9,v-36*a)}break;
case 3: for(let k=0;k<11;k++)D((hash(k+60)-.5)*u*2,v+16*hash(k+90),1.2+hash(k)*2,.75);break;
case 4: for(let k=0;k<8;k++)L(-u+k*13,-v,-u+k*13+7,-v-12,.7);L(-u,v,-u+u*.4*a,v,1);break;
case 5: for(let k=0;k<17;k++)L(-u+k*u/8,v,-u+k*u/8,v-12-12*hash(k),.7);break;
case 6: L(-u,-v,-u*.5,-v);L(u*.5,v,u,v);break;
case 7: path(c,Array.from({length:64},(_,n)=>[-u+2*u*n/63,v+Math.sin(n*.36)*9*Math.sin(n/63*PI)]),col,f,2);break;
case 8: rect(c,-u*.22,v-4,u*.44,2,col,f);rect(c,-u*.18,v+3,u*.36,1,col,f*.7);break;
case 9: for(let k=0;k<3;k++)L(u-60+k*15,-v+30,u-35+k*15,-v,.8);break;
case 10: path(c,[[-u*.08,v],[0,v-12],[u*.08,v]],col,f,1.4);D(0,v+6,2);break;
case 11: for(let k=0;k<4;k++){let xx=-u+hash(k+4)*u*.4;rect(c,xx,v+hash(k)*13,10+hash(k+1)*30,3,col,f*.8)}break;
case 12: arc(c,0,0,Math.min(u,v)+12,PI*.75,PI*.9,col,f,1.5);arc(c,0,0,Math.min(u,v)+12,-PI*.25,-PI*.1,col,f,1.5);break;
case 13: for(let k=0;k<7;k++)D(-u*.32+k*u*.106,v,1.5+Math.sin(k)*.5);break;
case 14: L(-u*.45,v,u*.45,v);L(-u*.30,v+6,u*.3,v+6,.55);break;
case 15: L(-u*.8,v,-u*.2,v);L(u*.2,v,u*.8,v);break;
case 16: for(let k=0;k<7;k++)rect(c,-u+k*13,-v,7,4,col,f);break;
case 17: arc(c,0,v-5,22,PI*.12,PI*.88,col,f,1.5);break;
case 18: path(c,[[-u*.6,v],[-u*.2,v-7],[u*.2,v+7],[u*.6,v]],col,f,1.5);break;
case 19: for(let k=0;k<4;k++)L(u-70+k*15,v,u-50+k*15,v-20);break;
case 20: D(-9,v,2);D(0,v,2);D(9,v,2);break;
case 21: L(-u*.15,v,u*.15,v);D(u*.15+8,v,2);break;
case 22: L(-u*.7,-v,u*.7,-v,.5);L(-u*.7,-v+5,u*.7,-v+5,.3);break;
case 23: for(let k=0;k<5;k++){let xx=-24+k*12;path(c,[[xx,v-6],[xx+5,v],[xx,v+6],[xx-5,v],[xx,v-6]],col,f,1)}break;
case 24: path(c,Array.from({length:32},(_,n)=>[-u*.35+n*u*.7/31,v+Math.sin(n/31*PI)*-8]),col,f,1.4);break;
case 25: rect(c,-u,v,25*a,5,col,f);rect(c,u-25*a,-v,25*a,5,col,f);break;
case 26: for(let k=0;k<3;k++)arc(c,0,v-8,7+k*6,PI*.1,PI*.9,col,f*.6,1);break;
case 27: rect(c,-u*.28,v,u*.28*a,3,p.titleColor,f);rect(c,0,v,u*.28*a,3,col,f);break;
case 28: for(let k=0;k<12;k++)L(-u*.3+k*u*.6/11,v,-u*.3+k*u*.6/11,v-8-14*hash(k));break;
case 29: D(0,v,1.8,.7);break;
}}
// Ten art-directed compositions. Each has a different hierarchy and graphic grammar.
const layouts=[
['Screen','Cinema','Abertura',0,0,1510,290,150,'center',0,-285,0,288,'center','center',7.5,(d,a)=>{line(d.c,-690*a,-232,690*a,-232,d.p.accent,.65,1.5);line(d.c,-690*a,233,690*a,233,d.p.accent,.65,1.5)}],
['Margin','Editorial','Abertura',-280,236,1010,210,104,'left',-785,78,-785,385,'left','left',6.5,(d,a)=>{line(d.c,-825,70,-825,70+340*a,d.p.accent,1,4)}],
['Sanctuary','Gospel','Abertura',0,25,1380,320,132,'center',0,-285,0,315,'center','center',8.5,(d,a)=>{arc(d.c,0,-24,370,-PI/2-PI*.44*a,-PI/2+PI*.44*a,d.p.accent,.5,1.4);line(d.c,-76*a,245,76*a,245,d.p.accent,.8,2)}],
['Poster','Rock','Abertura',0,-30,1510,420,190,'center',-760,-350,760,348,'left','right',5.5,(d,a)=>{for(let s of [-1,1]){line(d.c,s*790,-340,s*790,-340+90*a,d.p.accent,.9,3);line(d.c,s*790,340,s*790,340-90*a,d.p.accent,.9,3)} }],
['Folio','Country','Abertura',-370,-50,840,430,133,'left',-790,-340,745,260,'left','right',7.5,(d,a)=>{line(d.c,210,-325,210,-325+650*a,d.p.accent,.6,1.5);arc(d.c,540,-15,106,-PI/2,-PI/2+TAU*a,d.p.accent,.7,2);line(d.c,434,-15,646,-15,d.p.accent,.45,1)}],
['Duplex','Urban','Abertura',315,12,970,340,140,'right',-760,-120,-760,125,'left','left',5.75,(d,a)=>{rect(d.c,-788,-200,315*a,7,d.p.accent,.95);for(let i=0;i<5;i++)line(d.c,-788+i*18,205,-788+i*18,205-35*a,d.p.accent,.65,2)}],
['Stage','Live','Abertura',-110,294,1310,145,105,'left',-765,173,765,409,'left','right',5.5,(d,a)=>{rect(d.c,-805,160,6,255*a,d.p.accent,.95);line(d.c,-765,372,-765+1530*a,372,d.p.accent,.65,2)}],
['Epilogue','Acústico','Encerramento',0,-15,1260,300,116,'center',0,238,0,322,'center','center',8,(d,a)=>{line(d.c,-95*a,170,95*a,170,d.p.accent,.75,1.5);dot(d.c,0,-238,4,d.p.accent,a)}],
['Credits','Editorial','Créditos',-350,42,850,245,98,'left',-775,-206,760,75,'left','right',8,(d,a)=>{line(d.c,150,-310,150,-310+620*a,d.p.accent,.65,1.6);line(d.c,-775,235,-775+440*a,235,d.p.accent,.65,1.2);for(let i=0;i<3;i++)dot(d.c,740-i*16,240,2,d.p.accent,a)}],
['Coda','Cinema','Encerramento',0,140,1500,245,121,'center',0,-226,0,350,'center','center',8.75,(d,a)=>{for(let s of [-1,1]){line(d.c,s*230,-320,s*(230+320*a),-320,d.p.accent,.6,1.5);line(d.c,s*230,-320,s*230,-320+60*a,d.p.accent,.6,1.5)}}]
];
const palettes=[['#f2e6cc','#e5b879'],['#f6eee2','#af836c'],['#e4e6e7','#779aaa'],['#fff2d8','#cfa15c'],['#eee8df','#d75c4a'],['#f0ead7','#82b7a7'],['#f4e5dc','#c8a191'],['#f5eddb','#bba5ef'],['#ebd4af','#b28b53'],['#f0f4ee','#78aebf']];
const sampleTitles=['A luz permanece','The Road Home','Tua Presença','UNBROKEN','Além do Horizonte','SEM LIMITES','LIVE SESSION','Até o último amém.','MF MUSIC GROUP','Obrigado por ouvir.'];
const sampleArtists=['DANIEL DE JESUS','DANIEL DE JESUS','MÁRCIO BRANDÃO','LIVE BAND','DANIEL DE JESUS','LEVI K','MÁRCIO BRANDÃO','DANIEL DE JESUS','DIREÇÃO MUSICAL','DANIEL DE JESUS'];
const sampleCredits=['OFFICIAL MUSIC VIDEO','ACOUSTIC SESSION','LIVE WORSHIP SESSION','LIVE IN CONCERT','COUNTRY & AMERICANA','OFFICIAL MUSIC VIDEO','LIVE SESSION','COM GRATIDÃO','PRODUÇÃO AUDIOVISUAL','ATÉ A PRÓXIMA CANÇÃO'];
const suffix=['Overture','Lower Frame','Vesper','Anthem','Folio','Side B','Live Cut','Epilogue','Credits','Finale'];
function exit(d,j,z,fn){const {c}=d;if(z<=0){fn();return}if(j===0)clip(c,-880,-460*(1-z),1760,920*(1-z),fn);else if(j===1)group(c,-180*z,15*z,1-z,fn);else if(j===2)group(c,0,-32*z,1-z,fn,1+.04*z);else if(j===3)group(c,0,0,1-z,fn,1+.23*z);else if(j===4)clip(c,-900,-480,1800*(1-z),960,fn);else if(j===5)group(c,0,0,1-z,fn,1,.1+.9*(1-z));else if(j===6)group(c,0,95*z,1-z,fn);else if(j===7)group(c,0,10*z,1-z,fn,.98+.02*(1-z));else if(j===8)group(c,0,0,1-z,fn,1-.08*z);else clip(c,-900,-480,1800,960*(1-z),fn)}
for(let i=0;i<effects.length;i++){const j=i%10;
 let [name,cat,style,family,weight,track,desc,move]=effects[i];let [key,layoutCat,kind,x,y,max,height,size,align,ax,ay,cx,cy,aa,ca,duration,decor]=layouts[j];let id=String(i*10+j+1).padStart(3,'0'),color=palettes[(i*3+j)%10];
 // Font, hierarchy and palette are fixed per template, not random at playback.
 const category=j===7||j===9?'Encerramentos':j===8?'Créditos':j===2?'Gospel':j===6?'Live':j===4?'Country':j===3?'Rock':j===5?'Urban':cat;
 const render=({c,p,t})=>{let entry=j===3||j===5?.29:j===2||j===7?.43:.36,q=clamp(t/entry),a=P(t,0,entry*.72),z=P(t,.76,1);let o=textFit(c,p.title,{max,height,size:size*([1.08,.91,1.15,1.04,1.1,.88,1.04,1.12,1.06,1.03,.98,1.14,.92,1.13,1.02,1.12,.88,1.05,1.11,1.13,.96,1.05,1.02,1.06,.88,1.16,.94,1.1,1.06,.95][i]),align,family:p.font||family,italic:[1,18,24,29].includes(i),weight,track,color:p.titleColor});let quality=c.canvas.width>=3000?2:c.canvas.width<=500?.5:1;let l=layer(p.title,o,p,style,quality);let d={c,p,q,o,l,w:l.W/2,h:l.H/2,title:p.title,anchor:align==='left'?-max/2:align==='right'?max/2:0};exit(d,j,z,()=>{
 decor(d,a);let ar=P(t,entry*.18,entry*.86),cr=P(t,entry*.38,entry+.15);
 text(c,p.artist,ax,ay-18*(1-ar),{family:sans,size:j===5?34:30,weight:j===6?700:400,track:j===3?3:5,max:j===5?390:j===8?710:1450,maxLines:1,align:aa,color:p.artistColor,alpha:ar});
 text(c,p.credit,cx,cy+14*(1-cr),{family:j===8?serif:mono,size:j===5?23:24,weight:400,track:2,max:j===5?390:j===4?500:j===8?520:1450,maxLines:1,align:ca,color:p.creditColor,alpha:cr});
 group(c,x,y,1,()=>{if(j!==1&&j!==6&&j!==7)motif(d,i,P(t,entry*.6,entry+.12));if(q>=1){if([2,8,14,15,22].includes(i))move({...d,q:1});else blit(d)}else move(d)});
 });};
 M.add(id,`${name} — ${suffix[j]}`,category,kind,`${desc} Composição ${key}; saída independente.`,render,{title:sampleTitles[j],artist:sampleArtists[j],credit:sampleCredits[j],titleColor:color[0],artistColor:'#f4f0e7',creditColor:'#ded8cf',accent:color[1],duration:duration+(i%3)*.25});let m=M.models.at(-1);Object.assign(m,{motionFamily:name,layoutKey:key,designKey:`premium-${i}-${j}`,surface:style,thumbTitle:sampleTitles[j],featured:j===i%10,collection:'Essenciais v3'});
}

}
