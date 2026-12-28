import { instrumentEnglish } from './instruments'

const words = (text: string) => new Set(text.split(' '))
/** Só palavras que não existem em inglês: "no", "do", "as" e "a" ficam de fora. */
const PORTUGUESE = words('o os e é um uma uns umas de da das dos em na nas nos ao aos à às pelo pela pelos pelas com sem para por que se ele ela seu sua seus suas mais muito bem já não está estão enquanto quando sobre entre até cantor cantora cantando canta cantam banda músico violão guitarra baixo bateria baterista sanfona sanfoneiro teclado plateia público palco luz luzes câmera camera lenta lento suave devagar parada parado rosto boca olhos mãos mão plano aberto fechado fechada médio quente fria perto longe noite dia rua casa estrada olhando olha tocando toca segurando sorrindo aproximação aproxima afasta gira giro movimento cena corte refrão verso abertura atrás frente lado esquerda direita leve rápido devagarinho microfone')
const ENGLISH = words('the a an of in on at to with and from by as into over under behind through while his her their its he she they is are for slow slowly soft softly close wide shot camera light lights warm singer face eyes mouth hands hand move moves moving toward towards gentle steady lens dolly push pull pan tilt track tracking handheld static tripod sings singing plays playing looks looking no not only drifts drift')
const ONLY_NAME = 'Name'

function isPortuguese(text: string): boolean {
  const list = text.toLowerCase().match(/[\p{L}’']+/gu) ?? []
  // "camera" é igual nas duas línguas: conta para o inglês só quando há outra palavra inglesa.
  const pt = list.filter((w) => w !== 'camera' && (PORTUGUESE.has(w) || /[ãõç]|[áéíóúâêôà]/.test(w))).length
  const en = list.filter((w) => w !== 'camera' && ENGLISH.has(w)).length
  return pt > en
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** Nomes próprios com acento não tornam a frase portuguesa. */
function withoutNames(text: string, names: readonly string[]): string {
  return [...names].filter((n) => n.trim()).sort((a, b) => b.length - a.length).reduce((out, name) => out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escape(name.trim())}(?![\\p{L}\\p{N}])`, 'giu'), ONLY_NAME), text)
}

/** Nome do palco dito em inglês: "Zé · Violão" vira "Zé (acoustic guitar)". */
export function stageNameInEnglish(name: string): string {
  const [person, ...rest] = name.split('·').map((part) => part.trim())
  if (rest.length) return `${person} (${instrumentEnglish(rest.join(' ')) ?? 'musician'})`
  const instrument = instrumentEnglish(name)
  return instrument ? `the ${instrument} player` : name
}

/** Mantém só as frases em inglês. O que está em português já aparece na imagem aprovada e confundiria o modelo de vídeo. */
export function englishOnly(text: string, names: readonly string[] = []): string {
  const people = names.flatMap((name) => [name, name.split('·')[0].trim(), stageNameInEnglish(name)])
  return text.split(/(?<=[.!?;])\s+|\n+/).filter((part) => part.trim() && !isPortuguese(withoutNames(part, people))).join(' ').replace(/;$/, '').trim()
}

/** A IA respondeu alguma parte em português? */
export const hasPortuguese = (text: string, names: readonly string[] = []) => text.trim() !== '' && englishOnly(text, names).length < text.replace(/\n+/g, ' ').replace(/;$/, '').trim().length
