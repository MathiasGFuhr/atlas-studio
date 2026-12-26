/** Sombreadores próprios do instalador. Os demais (piso, partículas, faísca, bloom) vêm do "Mergulho", em scripts/cinematic/abertura/shaders.js. */
'use strict'
window.PALCO = {
  /** O campo do "Mergulho" com progresso: as colunas acendem da esquerda para a direita e dançam no espectro da trilha. */
  CAMPO_VS: `${COMMON}
layout(location=0) in vec3 aP; layout(location=1) in vec3 aN;
uniform mat4 uVP; uniform vec3 uEye; uniform float uT,uMirror,uGloss,uProg,uFrente,uSuga,uCalmo; uniform float uOnda[4]; uniform float uB[8]; uniform ivec2 uN;
out vec3 vW; out vec3 vN; out vec2 vQ; out float vH,vHeat,vS;
const float SP=.34;
float altura(vec2 q,vec2 id,out float ht){
  float r=length(q*vec2(1.,.9)); float w=0.; ht=0.;
  for(int i=0;i<4;i++){ float a=uT-uOnda[i]; if(a<0.||a>6.) continue;
    float f=r-a*5.6; float g=exp(-f*f*1.5)*exp(-a*.75)*exp(-r*.05); float c=exp(-r*r*3.)*exp(-a*5.);
    w+=g*.8+c*.6; ht+=g*.95+c*.62; }
  w*=.72+.56*h21(id+3.);
  float n=vn(id*.21+vec2(uT*.32,-uT*.24)); float u=(q.x+6.2)/12.4;
  float solo=.05+.30*n*n*uCalmo; ht+=.20*n*n*uCalmo;
  float lit=(1.-smoothstep(-.014,.014,u-uProg))*step(.0005,uProg);
  float pos=clamp(u,0.,1.)*7.; int i0=int(pos); float b=mix(uB[i0],uB[min(i0+1,7)],fract(pos));
  float var=.30+.95*pow(h21(id),2.2)+.55*vn(vec2(id.x*.5,id.y*.3+floor(uT*8.)*.7));
  float fundo=smoothstep(3.,-16.,q.y); float laje=smoothstep(4.6,2.6,q.y);
  float alto=lit*(.14+1.55*b*var)*(.42+.95*fundo)*laje;
  float fr=exp(-abs(u-uProg)*70.)*uFrente*laje; alto+=fr*(.6+.9*h21(id+9.))*(.6+.6*fundo);
  ht+=lit*min(.92,.16+.52*b*var)*laje+fr*.95;
  return (solo+w+alto)*(1.-uSuga);
}
void main(){
  int ix=gl_InstanceID%uN.x, iz=gl_InstanceID/uN.x;
  vec2 id=vec2(float(ix-uN.x/2), floor(uEye.z/SP)+4.-float(iz));
  vec2 q=id*SP; float ht; float h=altura(q,id,ht); q*=1.-uSuga*.97;
  vec3 p=vec3(q.x+aP.x*SP*.74, aP.y*h, q.y+aP.z*SP*.74);
  vQ=aP.xz; vH=h; vHeat=ht*(1.-.45*uSuga)+uSuga*.25; vS=aP.y*h; vN=aN;
  if(uMirror<0.){ p.x+=(h21(id+uGloss)-.5)*.12*p.y; p.z+=(h21(id+uGloss+7.)-.5)*.3*p.y; p.y=-p.y; }
  vW=p; gl_Position=uVP*vec4(p,1.);
}`,
  /** Junta o quadro novo ao anterior. Um pixel inválido (NaN) se espalharia pelo borrão e nunca mais sairia. */
  JUNTA_FS: `#version 300 es
precision highp float; in vec2 vUv; out vec4 o; uniform sampler2D uA;
void main(){ vec3 c=texture(uA,vUv).rgb; bvec3 ruim=bvec3(isnan(c.r)||isinf(c.r),isnan(c.g)||isinf(c.g),isnan(c.b)||isinf(c.b)); o=vec4(any(ruim)?vec3(0.):clamp(c,0.,60.),1.); }`,
  /** Brasa que sobe do chão no quadro final, como na última imagem da abertura. */
  BRASA_FS: `${COMMON}
in vec2 vUv; out vec4 o; uniform float uK,uT;
void main(){ vec2 p=vec2((vUv.x-.5)/.30,(vUv.y+.06)/.24); float n=vn(vec2(vUv.x*5.+uT*.12,vUv.y*4.-uT*.25)); float g=exp(-dot(p,p))*(.75+.5*n);
  o=vec4((VERM*.42*g+IVORY*.05*pow(g,6.)+EMBER*.05*exp(-abs(vUv.y-.3)*2.))*uK,1.); }`,
  /** Textos e botões, em pixels, por cima da imagem pronta. */
  FOLHA_VS: `#version 300 es
uniform vec4 uRect; uniform vec2 uRes; out vec2 vUv;
void main(){ vec2 c=vec2(float(gl_VertexID&1),float((gl_VertexID>>1)&1)); vUv=c; vec2 p=(uRect.xy+c*uRect.zw)/uRes; gl_Position=vec4(p.x*2.-1.,1.-p.y*2.,0.,1.); }`,
  FOLHA_FS: `#version 300 es
precision highp float; in vec2 vUv; out vec4 o; uniform sampler2D uTex; uniform vec4 uCor; uniform vec4 uCorte;
void main(){ float y=gl_FragCoord.y; float m=uCorte.z>.5?smoothstep(uCorte.x,uCorte.x+uCorte.w,y)*(1.-smoothstep(uCorte.y-uCorte.w,uCorte.y,y)):1.; o=texture(uTex,vUv)*vec4(uCor.rgb,1.)*uCor.a*m; }`,
}
