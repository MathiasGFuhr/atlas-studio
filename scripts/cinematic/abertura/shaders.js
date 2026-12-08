/** Sombreadores da abertura "Mergulho". Cores em linear; VERM é um pouco mais fundo que #ff5a36: a exposição abre a cor até chegar nele. */
'use strict'
const COMMON = `#version 300 es
precision highp float; precision highp int; precision highp sampler2DArray;
const vec3 VERM = vec3(1.0, 0.060, 0.014);
const vec3 EMBER = vec3(0.42, 0.022, 0.005);
const vec3 IVORY = vec3(1.0, 0.83, 0.74);
float h11(float p){p=fract(p*.1031);p*=p+33.33;p*=p+p;return fract(p);}
float h21(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y);}
vec3 heat(float x){x=clamp(x,0.,1.4);return EMBER*.10*x+VERM*2.4*smoothstep(.15,.85,x)*x+IVORY*5.5*pow(smoothstep(.72,1.35,x),2.);}
`

window.SHADERS = {
  /** Colunas de som: um campo infinito de barras de LED, com reflexo no piso úmido (uMirror = -1). */
  FIELD_VS: `${COMMON}
layout(location=0) in vec3 aP; layout(location=1) in vec3 aN;
uniform mat4 uVP; uniform vec3 uEye; uniform float uT,uMirror,uGloss; uniform float uKick[4]; uniform ivec2 uN;
out vec3 vW; out vec3 vN; out vec2 vQ; out float vH,vHeat,vS;
const float SP=.34;
float height(vec2 q,vec2 id,out float ht){
  float r=length(q*vec2(1.,.9)); float w=0.; ht=0.;
  for(int i=0;i<4;i++){ float a=uT-uKick[i]; if(a<0.) continue;
    float f=r-a*5.6; float g=exp(-f*f*1.5)*exp(-a*.75)*exp(-r*.05); float c=exp(-r*r*3.)*exp(-a*5.);
    w+=g*.95+c*.75; ht+=g*1.05+c*.62; }
  w*=.72+.56*h21(id+3.);
  float run=smoothstep(1.7,2.7,uT); float side=smoothstep(.75,5.5,abs(q.x));
  float step_=uT*8.; float b0=vn(vec2(id.x*.42,id.y*.16+floor(step_)*.7)),b1=vn(vec2(id.x*.42,id.y*.16+floor(step_+1.)*.7));
  float band=pow(mix(b0,b1,smoothstep(0.,1.,fract(step_))),1.6); float tall=pow(h21(id),3.);
  float pulse=exp(-mod(uT,.5)*5.);
  float city=run*(side*(.5+5.2*band+5.*tall*side)*(.62+.5*pulse)+.05*band);
  city*=1.+1.4*smoothstep(-20.,-52.,q.y)*side;
  ht+=run*(band*.95+tall*.45+pulse*.30)*(.35+.65*side);
  return .035+w+city;
}
void main(){
  int ix=gl_InstanceID%uN.x, iz=gl_InstanceID/uN.x;
  vec2 id=vec2(float(ix-uN.x/2), floor(uEye.z/SP)+9.-float(iz));
  vec2 q=id*SP; float ht; float h=height(q,id,ht);
  vec3 p=vec3(q.x+aP.x*SP*.74, aP.y*h, q.y+aP.z*SP*.74);
  vQ=aP.xz; vH=h; vHeat=ht; vS=aP.y*h; vN=aN;
  if(uMirror<0.){ p.x+=(h21(id+uGloss)-.5)*.12*p.y; p.z+=(h21(id+uGloss+7.)-.5)*.3*p.y; p.y=-p.y; }
  vW=p; gl_Position=uVP*vec4(p,1.);
}`,
  FIELD_FS: `${COMMON}
in vec3 vW; in vec3 vN; in vec2 vQ; in float vH,vHeat,vS; out vec4 o;
uniform vec3 uEye; uniform float uT,uMirror,uFade;
void main(){
  vec3 c; float e=max(abs(vQ.x),abs(vQ.y)); float ht=clamp(vHeat,0.,1.5);
  if(vN.y>.5){ c=heat(ht*.9)*(.05+.75*ht*ht)+(heat(ht)*1.2+VERM*.05)*smoothstep(.39,.47,e)+heat(ht)*.25*smoothstep(.12,.0,e); }
  else {
    float d=vH-vS; float seg=fract(vS*7.); float led=smoothstep(0.,.16,seg)*smoothstep(1.,.80,seg);
    float g=exp(-d*(1.5+1.6/(vH+.25))); c=heat(ht*(.25+.75*g))*led*g*g*(.1+1.5*ht);
    float edge=smoothstep(.42,.5,max(abs(vQ.x)*(1.-abs(vN.x)),abs(vQ.y)*(1.-abs(vN.z)))); c+=VERM*edge*.30*g*(.15+ht);
  }
  vec3 v=normalize(uEye-vW); float fr=pow(1.-abs(dot(v,vN)),4.); c+=vec3(.05,.016,.011)*fr*(.4+ht);
  float dist=length(uEye-vW); float fog=exp(-dist*.030);
  c*=fog; c+=VERM*.022*(1.-fog)*smoothstep(1.8,2.8,uT)*exp(-abs(vW.y)*.22);
  if(uMirror<0.) c*=.5*exp(-abs(vW.y)*.5);
  c*=1.-smoothstep(-62.,-84.,vW.z);
  o=vec4(c*uFade,1.);
}`,
  /** Telas do túnel: cada uma toca um clipe e tem a barra de progresso do vídeo. */
  SCREEN_VS: `${COMMON}
layout(location=0) in vec2 aQ; layout(location=1) in vec4 iP; layout(location=2) in vec4 iR; layout(location=3) in vec4 iC;
uniform mat4 uVP; uniform vec3 uEye; uniform float uT,uPad; out vec2 vQ; flat out vec4 vC; out float vD; flat out float vK;
void main(){
  float born=smoothstep(0.,1.,clamp((uT-iC.w)/.35,0.,1.)); float s=iP.w*born;
  vec2 l=aQ*2.*(vec2(.5,.28125)+uPad); vec3 p=vec3(l*s,0.);
  float a=iR.x+(1.-born)*2.2,b=iR.y,c=iR.z;
  p=vec3(p.x*cos(c)-p.y*sin(c),p.x*sin(c)+p.y*cos(c),p.z);
  p=vec3(p.x,p.y*cos(b)-p.z*sin(b),p.y*sin(b)+p.z*cos(b));
  p=vec3(p.x*cos(a)+p.z*sin(a),p.y,-p.x*sin(a)+p.z*cos(a));
  vec3 w=iP.xyz+p; vQ=l; vC=iC; vD=length(w-uEye); vK=iR.w; gl_Position=uVP*vec4(w,1.);
}`,
  SCREEN_FS: `${COMMON}
in vec2 vQ; flat in vec4 vC; in float vD; flat in float vK; out vec4 o; uniform sampler2DArray uTex; uniform float uT,uHalo,uFade;
void main(){
  vec2 b=vec2(.5,.28125); float r=.028; vec2 d=abs(vQ)-b+r; float sd=length(max(d,0.))+min(max(d.x,d.y),0.)-r;
  float fog=exp(-vD*.021)*smoothstep(.25,1.6,vD);
  vec2 uv=vec2(vQ.x/b.x*.5+.5,.5-vQ.y/b.y*.5);
  float n=vC.y; float f=mod(floor(uT*24.+vC.z*n),n);
  vec3 t=texture(uTex,vec3(uv,vC.x+f)).rgb;
  if(uHalo>.5){ o=vec4(VERM*exp(-max(sd,0.)*48.)*step(0.,sd)*.5*fog*uFade,1.); return; }
  if(sd>0.) discard;
  vec3 c=pow(t,vec3(1.22))*2.4*vec3(1.04,.90,.82);
  c+=IVORY*.05*smoothstep(.02,0.,abs(vQ.x*.6+vQ.y-.06+vK*.2)-.05);
  float bar=step(vQ.y,-b.y+.030)*step(-b.y+.017,vQ.y)*step(abs(vQ.x),b.x-.022);
  float on=step((vQ.x+b.x-.022)/(2.*b.x-.044),fract(vC.z+uT*.22));
  c=mix(c,mix(vec3(.16,.13,.12),VERM*3.2,on),bar);
  c+=VERM*smoothstep(-.007,-.001,sd)*1.3;
  o=vec4(c*fog*uFade,1.);
}`,
  STREAK_VS: `${COMMON}
layout(location=0) in vec3 aP; uniform mat4 uVP; uniform vec3 uEye; uniform float uT; out float vA; out float vF; flat out float vI;
void main(){ float i=float(gl_InstanceID); float a=h11(i*1.7)*6.283; float r=2.2+9.*h11(i*3.1); float len=2.+9.*h11(i*5.3);
  float span=90.; float z=uEye.z+6.-mod(h11(i*7.7)*span+uEye.z*.55+uT*14.,span);
  vec3 p=vec3(cos(a)*r+aP.x*.018,2.6+sin(a)*r+aP.y*.018,z-(aP.z+.5)*len);
  vA=aP.z+.5; vF=length(p-uEye); vI=h11(i*9.1); gl_Position=uVP*vec4(p,1.); }`,
  STREAK_FS: `${COMMON}
in float vA,vF; flat in float vI; out vec4 o; uniform float uFade;
void main(){ vec3 c=mix(VERM*2.6,IVORY*3.2,step(.82,vI)); o=vec4(c*sin(vA*3.14159)*exp(-vF*.03)*uFade*(.25+vI),1.); }`,
  DUST_VS: `${COMMON}
uniform mat4 uVP; uniform vec3 uEye; uniform float uT,uPx,uAmt; out float vA;
void main(){ float i=float(gl_VertexID); vec3 s=vec3(14.,7.,22.); vec3 b=vec3(h11(i*1.3),h11(i*2.9),h11(i*4.7));
  b.xy+=vec2(sin(uT*.4+i),cos(uT*.33+i*1.7))*.01; vec3 p=uEye+(fract(b-uEye/s)-vec3(.5))*s; p.z-=4.;
  vec4 c=uVP*vec4(p,1.); gl_Position=c; float d=max(c.w,.2); gl_PointSize=clamp(uPx*(.008+.014*h11(i*8.3))/d,1.,26.);
  vA=uAmt*(.1+.9*pow(h11(i*6.1),3.))*smoothstep(.3,1.2,d)*smoothstep(12.,3.,d); }`,
  DUST_FS: `${COMMON}
in float vA; out vec4 o; void main(){ float d=length(gl_PointCoord-.5)*2.; o=vec4(mix(VERM,IVORY,.35)*vA*smoothstep(1.,.2,d)*1.4,1.); }`,
  /** Faísca, flare anamórfico e onda de choque no plano da órbita da marca. */
  SPARK_FS: `${COMMON}
in vec2 vUv; out vec4 o; uniform vec3 uSpark; uniform vec2 uRes; uniform float uAmp,uLine,uRing,uRingA;
void main(){ vec2 p=(vUv*2.-1.-uSpark.xy)*vec2(uRes.x/uRes.y,1.); float s=uSpark.z; float d=length(p)/s;
  vec3 c=IVORY*9.*exp(-d*d*9.)+VERM*(1.6/(1.+d*d*9.))*exp(-d*.35);
  float L=exp(-abs(p.y)/(.0035*s+.0009))*exp(-abs(p.x)/(uLine+.001)); c+=mix(VERM*2.5,IVORY*5.,exp(-abs(p.x)/(uLine*.25+.001)))*L;
  c+=VERM*.22*exp(-abs(p.y)/(.03*s+.004))*exp(-abs(p.x)/(uLine*.7+.001));
  c*=uAmp;
  float a=-.244; vec2 q=mat2(cos(a),sin(a),-sin(a),cos(a))*p; q.y*=2.9; float r=length(q)-uRing;
  c+=(IVORY*2.6*exp(-abs(r)*90.)+VERM*2.2*exp(-abs(r)*11.)*step(r,.02))*uRingA;
  c+=VERM*1.1*exp(-abs(length(p)-uRing*.8)*26.)*uRingA;
  o=vec4(c,1.); }`,
  QUAD_VS: `#version 300 es
out vec2 vUv; void main(){ vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2)); vUv=p; gl_Position=vec4(p*2.-1.,0.,1.); }`,
  /** Uma tela do mergulho (tela dentro de tela). */
  LEVEL_VS: `${COMMON}
uniform vec4 uRect; uniform vec2 uRot; uniform float uAsp,uPad; uniform vec2 uJit; out vec2 vQ;
void main(){ vec2 c=vec2(float(gl_VertexID&1),float((gl_VertexID>>1)&1))*2.-1.; vQ=c*(1.+uPad);
  vec2 p=uRect.xy+vQ*uRect.zw; p.x*=uAsp; p=mat2(uRot.x,uRot.y,-uRot.y,uRot.x)*p; p.x/=uAsp; gl_Position=vec4(p+uJit,0.,1.); }`,
  LEVEL_FS: `${COMMON}
in vec2 vQ; out vec4 o; uniform sampler2D uTex; uniform float uGain,uFrame,uProg;
void main(){ vec2 b=vec2(1.7778,1.); vec2 p=vQ*b; float r=.07*uFrame; vec2 d=abs(p)-b+r; float sd=length(max(d,0.))+min(max(d.x,d.y),0.)-r;
  if(sd>0.){ o=vec4(VERM*exp(-sd*7.)*.5*uFrame,0.); return; }
  vec3 c=texture(uTex,vec2(vQ.x*.5+.5,.5-vQ.y*.5)).rgb; c=pow(c,vec3(1.14))*uGain*vec3(1.04,.90,.82);
  c+=VERM*smoothstep(-.02,-.002,sd)*2.2*uFrame;
  float bar=step(p.y,-.93)*step(-.955,p.y)*step(abs(p.x),1.70);
  c=mix(c,mix(vec3(.2,.17,.16),VERM*3.6,step((p.x+1.70)/3.40,uProg)),bar*uFrame);
  o=vec4(c,1.); }`,
  /** Partículas: explodem em galáxia no plano da órbita e voltam, cada uma para o seu pixel da marca. */
  PART_VS: `${COMMON}
layout(location=0) in vec2 aT; layout(location=1) in vec4 aC;
uniform mat4 uVP; uniform float uTau,uPx,uPush,uFade; uniform vec2 uCen; out vec3 vC; out float vA;
void main(){ float i=float(gl_VertexID); float a=h11(i*1.31),b=h11(i*2.77),c=h11(i*4.19),e=h11(i*7.3);
  float R=.18+3.3*pow(b,2.2); float thick=mix(.10,1.,step(.8,c));
  float grow=1.-exp(-uTau*(2.6+2.2*e)); float ang=a*6.2831+uTau*(1.9/(.35+R*.6));
  vec3 g=vec3(cos(ang)*R,(h11(i*9.7)*2.-1.)*thick*R*.75,sin(ang)*R)*grow*(1.+.10*sin(ang*2.-R*4.+uTau*1.2));
  float tl=.42; g=vec3(g.x,g.y*cos(tl)-g.z*sin(tl),g.y*sin(tl)+g.z*cos(tl));
  float ro=.244; g=vec3(g.x*cos(ro)-g.y*sin(ro),g.x*sin(ro)+g.y*cos(ro),g.z);
  float st=.62+.52*e+.16*(aT.x*.4+.5)+step(aT.y,uCen.y-.22)*.14; float k=clamp((uTau-st)/(1.98-st),0.,1.); k=k*k*k*(k*(k*6.-15.)+10.);
  vec3 p=mix(g+vec3(uCen,0.),vec3(uCen+(aT-uCen)*uPush,0.),k);
  float sw=(1.-k)*k*2.6; vec2 rel=p.xy-uCen; p.xy=uCen+mat2(cos(sw),sin(sw),-sin(sw),cos(sw))*rel;
  vec4 clip=uVP*vec4(p,1.); gl_Position=clip; float w=max(clip.w,.05);
  float px=uPx*mix(.0032+.006*pow(e,6.),.0024,k)/w; gl_PointSize=clamp(px,1.,16.);
  vec3 base=mix(mix(vec3(1.5,.13,.03),vec3(1.5,1.05,.8),step(.90,h11(i*5.9))),aC.rgb*vec3(1.5,1.2,1.05),k*.9);
  vC=base*(1.+exp(-uTau*3.5)*2.); float cov=min(1.,px); vA=uFade*aC.a*mix((.05+.75*pow(e,5.))*(.35+.65*smoothstep(.2,1.3,R)),.30,k)*cov*cov*smoothstep(.1,.5,w); }`,
  PART_FS: `${COMMON}
in vec3 vC; in float vA; out vec4 o; void main(){ float d=length(gl_PointCoord-.5)*2.; o=vec4(vC*vA*smoothstep(1.,.35,d),1.); }`,
  COPY_FS: `#version 300 es
precision highp float; in vec2 vUv; out vec4 o; uniform sampler2D uA; uniform float uK; void main(){ o=texture(uA,vUv)*uK; }`,
  DOWN_FS: `#version 300 es
precision highp float; in vec2 vUv; out vec4 o; uniform sampler2D uA; uniform vec2 uPxl; uniform float uFirst;
void main(){ vec3 s=vec3(0.); float w=0.; for(int y=-1;y<=2;y++)for(int x=-1;x<=2;x++){ vec2 d=vec2(float(x),float(y))-.5; float g=exp(-dot(d,d)*.42);
  vec3 c=texture(uA,vUv+d*uPxl).rgb; if(uFirst>.5){ float l=max(c.r,max(c.g,c.b)); g/=1.+l*.6; c*=smoothstep(.15,1.1,l); } s+=c*g; w+=g; } o=vec4(s/w,1.); }`,
  UP_FS: `#version 300 es
precision highp float; in vec2 vUv; out vec4 o; uniform sampler2D uA,uB; uniform vec2 uPxl; uniform float uK;
void main(){ vec3 s=vec3(0.); for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){ float g=(2.-abs(float(x)))*(2.-abs(float(y)))/16.; s+=texture(uA,vUv+vec2(float(x),float(y))*uPxl).rgb*g; } o=vec4(texture(uB,vUv).rgb+s*uK,1.); }`,
  ANA_FS: `#version 300 es
precision highp float; in vec2 vUv; out vec4 o; uniform sampler2D uA; uniform float uPx,uFirst;
void main(){ vec3 s=vec3(0.); float w=0.; for(int i=-14;i<=14;i++){ float f=float(i); float g=exp(-f*f/70.); vec3 c=texture(uA,vUv+vec2(f*uPx,0.)).rgb; if(uFirst>.5) c=max(c-1.1,0.); s+=c*g; w+=g; } o=vec4(s/w,1.); }`,
  RAY_FS: `#version 300 es
precision highp float; in vec2 vUv; out vec4 o; uniform sampler2D uA; uniform vec2 uC; uniform float uLen,uSeed;
void main(){ vec2 d=(uC-vUv)*uLen; vec3 s=vec3(0.); float w=0.; float j=fract(52.98*fract(dot(gl_FragCoord.xy,vec2(.0671,.00584)))+uSeed);
  for(int i=0;i<64;i++){ float f=(float(i)+j)/64.; float g=pow(1.-f,1.4); s+=texture(uA,vUv+d*f).rgb*g; w+=g; } o=vec4(s/w,1.); }`,
  POST_FS: `#version 300 es
precision highp float; in vec2 vUv; out vec4 o; uniform sampler2D uA,uBloom,uAna,uRay,uCard;
uniform vec2 uFlashC; uniform float uCA,uGrain,uSeed,uBloomK,uAnaK,uRayK,uCardK,uFlash,uIn,uVig,uLayer;
float h(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
vec3 tone(vec3 x){ float m=max(x.r,max(x.g,x.b)); x=mix(x,vec3(m),smoothstep(2.,16.,m)*.5); x*=1.2; return (x*(2.51*x+.03))/(x*(2.43*x+.59)+.14)*step(0.,x.r+1.); }
vec3 srgb(vec3 c){ c=clamp(c,0.,1.); return mix(c*12.92,1.055*pow(c,vec3(1./2.4))-.055,step(.0031308,c)); }
void main(){ vec2 c=vUv-.5; float r2=dot(c,c); vec3 s=vec3(0.),wt=vec3(0.);
  if(uCA<.0005) s=texture(uA,vUv).rgb;
  else { for(int i=0;i<7;i++){ float f=float(i)/6.; float k=(f-.5)*uCA*(.25+r2*3.); vec3 m=max(vec3(0.),1.-abs(vec3(f,f-.5,f-1.))*2.5);
    s+=texture(uA,vUv-c*k).rgb*m; wt+=m; } s/=wt; }
  s+=texture(uBloom,vUv).rgb*uBloomK+texture(uAna,vUv).rgb*uAnaK*vec3(1.,.55,.45)+texture(uRay,vUv).rgb*uRayK;
  s*=mix(1.,1.-smoothstep(.12,.62,r2)*.75,uVig); float fd=length((vUv-uFlashC)*vec2(1.778,1.)); s=s*(1.+uFlash*1.5)+(vec3(1.,.50,.36)*1.6*exp(-fd*fd*7.)+vec3(1.,.11,.04)*.55*exp(-fd*1.8))*uFlash;
  vec3 col=srgb(tone(s)); float l=dot(col,vec3(.3,.6,.1));
  float g=h(gl_FragCoord.xy+uSeed*517.)+h(gl_FragCoord.yx+uSeed*211.)-1.;
  vec3 card=texture(uCard,vec2(vUv.x,1.-vUv.y)).rgb*uCardK; col=card+col*(1.-card)*mix(1.,uLayer,uCardK);
  col+=g*uGrain*(1.-l*.7); col=mix(vec3(15.,13.,13.)/255.,col,uIn);
  o=vec4(clamp(col,0.,1.),1.); }`,
}
