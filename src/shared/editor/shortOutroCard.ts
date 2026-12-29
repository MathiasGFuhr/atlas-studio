import { textOnAccent, type ShortOutroDirection } from './shortDirection'

const escape = (raw: string) => raw.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

/** Encerramento de um único Short (9:16) ou trecho horizontal (16:9): imagem, frase, cor e composição vêm dele. */
export function buildShortOutroHtml(input: {
  outro: ShortOutroDirection
  imageDataUrl: string | null
  language: string
  signature: string
  width: number
  height: number
}): string {
  const { outro, imageDataUrl, width, height } = input
  const landscape = width > height * 1.1
  const u = (landscape ? height : width) / 1080
  const px = (n: number) => `${Math.round(n * u)}px`
  const serif = outro.font === 'serif'
  const baseHeadline = landscape
    ? outro.headline.length <= 22 ? 96 : outro.headline.length <= 40 ? 78 : 64
    : outro.headline.length <= 22 ? 124 : outro.headline.length <= 40 ? 98 : 78
  const size = baseHeadline * (outro.layout === 'poster' ? 1.1 : outro.layout === 'frame' || outro.layout === 'record' ? 0.84 : 1)
  const image = imageDataUrl ? `url("${imageDataUrl}")` : `radial-gradient(circle at 50% 30%, ${outro.accent}66, #17120f 70%)`
  const text = {
    eyebrow: outro.eyebrow ? `<p class="eyebrow">${escape(outro.eyebrow)}</p>` : '',
    headline: `<h1>${escape(outro.headline)}</h1>`,
    subline: outro.subline ? `<p class="sub">${escape(outro.subline)}</p>` : '',
    button: outro.button ? `<p class="button">${escape(outro.button)}</p>` : '',
    sign: input.signature ? `<p class="sign">${escape(input.signature)}</p>` : '',
  }
  const all = `${text.eyebrow}${text.headline}${text.subline}${text.button}${text.sign}`
  // No 9:16, a base de 24% fica livre para título, canal e botões do YouTube Shorts. No 16:9, composição cinematográfica horizontal.
  const layouts: Record<ShortOutroDirection['layout'], { css: string; html: string }> = landscape
    ? {
        portrait: {
          css: `.shade{background:linear-gradient(90deg,#000e 0%,#000b 48%,#0004 100%),linear-gradient(180deg,#0002 25%,#000d 100%)} .box{justify-content:flex-end;align-items:flex-start;text-align:left} .copy{max-width:${px(1100)}}`,
          html: `<div class="copy">${all}</div>`,
        },
        frame: {
          css: `.bg{filter:blur(${px(46)}) brightness(.36);transform:scale(1.15)} .box{justify-content:center;align-items:center} .split{display:flex;align-items:center;gap:${px(84)};width:100%} .pic{width:${px(660)};height:${px(440)};flex-shrink:0;border:${px(10)} solid #f6efe3;box-shadow:0 ${px(28)} ${px(72)} #000c} .copy{min-width:0;flex:1;display:flex;flex-direction:column;align-items:flex-start;text-align:left}`,
          html: `<div class="split"><div class="pic"></div><div class="copy">${all}</div></div>`,
        },
        verse: {
          css: `.bg{filter:blur(${px(22)}) brightness(.34);transform:scale(1.1)} .box{justify-content:center;align-items:flex-start;text-align:left} .copy{max-width:${px(1180)}} h1{font-style:${serif ? 'italic' : 'normal'}} .copy:before{content:"";display:block;width:${px(112)};height:${px(7)};background:${outro.accent};margin-bottom:${px(34)}}`,
          html: `<div class="copy">${all}</div>`,
        },
        band: {
          css: `.shade{background:linear-gradient(180deg,#0003 18%,#000d 58%,#000f 100%)} .box{justify-content:flex-end;align-items:stretch;text-align:left;padding-left:0;padding-right:0} .strip{background:${outro.accent};padding:${px(42)} ${px(120)}} .strip h1,.strip .eyebrow{color:${textOnAccent(outro.accent)};text-shadow:none} .rest{padding:${px(20)} ${px(120)} 0;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:${px(24)}} .rest .sub{margin-top:0;max-width:${px(960)}} .rest .button{margin-top:0;background:#fff;color:#14100c} .rest .sign{width:100%;margin-top:${px(8)}}`,
          html: `<div class="strip">${text.eyebrow}${text.headline}</div><div class="rest">${text.subline}${text.button}${text.sign}</div>`,
        },
        record: {
          css: `.bg{filter:blur(${px(56)}) brightness(.3);transform:scale(1.2)} .box{justify-content:center;align-items:center} .split{display:flex;align-items:center;gap:${px(96)};width:100%} .pic{width:${px(470)};height:${px(470)};flex-shrink:0;border-radius:50%;box-shadow:0 0 0 ${px(8)} ${outro.accent},0 0 0 ${px(38)} #0d0b0b,0 0 0 ${px(41)} #fff3,0 ${px(28)} ${px(100)} #000} .copy{min-width:0;flex:1;display:flex;flex-direction:column;align-items:flex-start;text-align:left}`,
          html: `<div class="split"><div class="pic"></div><div class="copy">${all}</div></div>`,
        },
        poster: {
          css: `.shade{background:linear-gradient(90deg,#000e 0%,#000a 56%,#0004 100%),linear-gradient(180deg,#000d 0%,#0003 45%,#000e 100%)} .box{justify-content:space-between;align-items:flex-start;text-align:left} .top{max-width:${px(1260)}} .bottom{max-width:${px(1060)}} h1{text-transform:uppercase;line-height:.98}`,
          html: `<div class="top">${text.eyebrow}${text.headline}</div><div class="bottom">${text.subline}${text.button}${text.sign}</div>`,
        },
      }
    : {
        portrait: {
          css: `.shade{background:linear-gradient(180deg,#0002 14%,#000c 42%,#000f 72%)} .box{justify-content:flex-end;align-items:flex-start;text-align:left}`,
          html: all,
        },
        frame: {
          css: `.bg{filter:blur(${px(46)}) brightness(.4);transform:scale(1.15)} .box{justify-content:center;align-items:center;text-align:center} .pic{width:${px(560)};height:${px(700)};border:${px(10)} solid #f6efe3;box-shadow:0 ${px(30)} ${px(80)} #000b;margin-bottom:${px(46)}}`,
          html: `<div class="pic"></div>${all}`,
        },
        verse: {
          css: `.bg{filter:blur(${px(20)}) brightness(.36);transform:scale(1.1)} .box{justify-content:center;align-items:flex-start;text-align:left} h1{font-style:${serif ? 'italic' : 'normal'}} .box:before{content:"";width:${px(120)};height:${px(8)};background:${outro.accent};margin-bottom:${px(44)}}`,
          html: all,
        },
        band: {
          css: `.shade{background:linear-gradient(180deg,#0002 30%,#000d 60%,#000f 100%)} .box{justify-content:flex-end;align-items:stretch;text-align:left;padding-left:0;padding-right:0} .strip{background:${outro.accent};padding:${px(56)} ${px(96)}} .strip h1,.strip .eyebrow{color:${textOnAccent(outro.accent)};text-shadow:none} .rest{padding:${px(8)} ${px(96)} 0} .button{background:#fff;color:#14100c}`,
          html: `<div class="strip">${text.eyebrow}${text.headline}</div><div class="rest">${text.subline}${text.button}${text.sign}</div>`,
        },
        record: {
          css: `.bg{filter:blur(${px(60)}) brightness(.32);transform:scale(1.2)} .box{justify-content:center;align-items:center;text-align:center} .pic{width:${px(620)};height:${px(620)};border-radius:50%;box-shadow:0 0 0 ${px(8)} ${outro.accent},0 0 0 ${px(44)} #0d0b0b,0 0 0 ${px(47)} #fff3,0 ${px(30)} ${px(120)} #000;margin:${px(20)} 0 ${px(96)}}`,
          html: `<div class="pic"></div>${all}`,
        },
        poster: {
          css: `.shade{background:linear-gradient(180deg,#000e 0%,#000b 34%,#0003 48%,#000d 62%,#000f 100%)} .box{justify-content:space-between;align-items:flex-start;text-align:left} h1{text-transform:uppercase;line-height:.98}`,
          html: `<div>${text.eyebrow}${text.headline}</div><div>${text.subline}${text.button}${text.sign}</div>`,
        },
      }
  const layout = layouts[outro.layout]
  const boxPadding = landscape
    ? `${Math.round(height * 0.1)}px ${px(120)}`
    : `${Math.round(height * 0.12)}px ${px(96)} ${Math.round(height * 0.24)}px`
  return `<!doctype html><html lang="${escape(input.language)}"><head><meta charset="utf-8"><style>
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:${width}px;height:${height}px;overflow:hidden;background:#0c0a09;-webkit-font-smoothing:antialiased}
.stage{position:relative;width:${width}px;height:${height}px;overflow:hidden}
.bg,.shade{position:absolute;inset:0}
.bg,.pic{background-image:${image};background-size:cover;background-position:center}
.box{position:absolute;inset:0;display:flex;flex-direction:column;padding:${boxPadding}}
h1{font-family:${serif ? '"Instrument Serif",Georgia,"Times New Roman",serif' : '"Archivo","Segoe UI",Arial,sans-serif'};font-weight:${serif ? 400 : 800};font-size:${px(size)};line-height:1.06;letter-spacing:${serif ? '-.01em' : '-.025em'};color:#fff;text-wrap:balance;overflow-wrap:anywhere;text-shadow:0 ${px(3)} ${px(26)} #000a}
p{font-family:"Archivo","Segoe UI",Arial,sans-serif;color:#fff;text-shadow:0 ${px(2)} ${px(16)} #000b}
.eyebrow{font-size:${px(landscape ? 24 : 32)};font-weight:600;color:${outro.accent};margin-bottom:${px(landscape ? 16 : 22)}}
.sub{font-size:${px(landscape ? 30 : 38)};line-height:1.32;margin-top:${px(landscape ? 22 : 30)};text-wrap:balance}
.button{display:inline-block;align-self:auto;background:${outro.accent};color:${textOnAccent(outro.accent)};text-shadow:none;font-size:${px(landscape ? 26 : 34)};font-weight:700;padding:${px(landscape ? 16 : 22)} ${px(landscape ? 34 : 40)};border-radius:${px(landscape ? 14 : 16)};margin-top:${px(landscape ? 28 : 40)}}
.sign{font-size:${px(landscape ? 22 : 28)};opacity:.82;margin-top:${px(landscape ? 22 : 32)}}
${layout.css}
</style></head><body><div class="stage"><div class="bg"></div><div class="shade"></div><div class="box">${layout.html}</div></div><script>window.__ATLAS_SEEK__=function(){};window.__atlasRenderReady=true</script></body></html>`
}
