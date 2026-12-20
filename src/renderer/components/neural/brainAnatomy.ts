import cortexVertices0 from './assets/cortex-vertices-0.bin.gz?url&inline'
import cortexVertices1 from './assets/cortex-vertices-1.bin.gz?url&inline'
const cortexVertices = [cortexVertices0, cortexVertices1]
import cortexIndices0 from './assets/cortex-indices-0.bin.gz?url&inline'
import cortexIndices1 from './assets/cortex-indices-1.bin.gz?url&inline'
import cortexIndices2 from './assets/cortex-indices-2.bin.gz?url&inline'
const cortexIndices = [cortexIndices0, cortexIndices1, cortexIndices2]
import cortexFilaments from './assets/cortex-filaments.bin.gz?url&inline'
import cerebellumVertices from './assets/cerebellum-vertices.bin.gz?url&inline'
import cerebellumIndices from './assets/cerebellum-indices.bin.gz?url&inline'
import cerebellumFilaments from './assets/cerebellum-filaments.bin.gz?url&inline'
import stemVertices from './assets/stem-vertices.bin.gz?url&inline'
import stemIndices from './assets/stem-indices.bin.gz?url&inline'
import stemFilaments from './assets/stem-filaments.bin.gz?url&inline'

export interface AnatomyPart {
  name: 'cortex' | 'cerebellum' | 'stem'
  positions: Float32Array
  indices: Uint32Array
  filaments: Uint32Array
}
async function inflate(uri: string | string[]): Promise<ArrayBuffer> {
  const chunks = (Array.isArray(uri) ? uri : [uri]).map(value => Uint8Array.from(atob(value.slice(value.indexOf(',') + 1)), c => c.charCodeAt(0)))
  // Data URIs are embedded in the lazy renderer bundle. No HTTP or file fetch.
  return new Response(new Blob(chunks).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
}

export function decodeBrainIndices(encoded: Uint8Array, count: number, vertexCount: number): Uint32Array {
  const result = new Uint32Array(count)
  let current = 0, shift = 0, previous = 0, index = 0
  for (const byte of encoded) {
    current |= (byte & 127) << shift
    if (byte & 128) { shift += 7; if (shift > 28) throw new Error('Malha inválida'); continue }
    previous += (current >>> 1) ^ -(current & 1)
    if (index >= count || previous < 0 || previous >= vertexCount) throw new Error('Índice anatômico inválido')
    result[index++] = previous
    current = 0; shift = 0
  }
  if (index !== count || shift !== 0) throw new Error('Malha incompleta')
  return result
}
async function part(name: AnatomyPart['name'], vertices: string | string[], indices: string | string[], filaments: string, indexCount: number): Promise<AnatomyPart> {
  const [v, i, f] = await Promise.all([inflate(vertices), inflate(indices), inflate(filaments)])
  const raw = new Int16Array(v)
  const positions = Float32Array.from(raw, n => n / 10000)
  const vertexCount = positions.length / 3
  const lines = new Uint32Array(f)
  if (!Number.isInteger(vertexCount) || lines.length % 3 !== 0) throw new Error('Anatomia inválida')
  for (let j = 0; j < lines.length; j += 3)
    if (lines[j] >= vertexCount || lines[j + 1] >= vertexCount || lines[j + 2] > 1) throw new Error('Filamento inválido')
  return { name, positions, indices: decodeBrainIndices(new Uint8Array(i), indexCount, vertexCount), filaments: lines }
}
let cached: Promise<AnatomyPart[]> | undefined
export function loadBrainAnatomy() {
  if (!cached) cached = Promise.all([
    part('cortex', cortexVertices, cortexIndices, cortexFilaments, 450768),
    part('cerebellum', cerebellumVertices, cerebellumIndices, cerebellumFilaments, 144000),
    part('stem', stemVertices, stemIndices, stemFilaments, 48000),
  ]).catch(error => { cached = undefined; throw error })
  return cached
}
