let cacheGeneration = 0

export function getAtlasMediaCacheGeneration(): number {
  return cacheGeneration
}

export function bumpAtlasMediaCacheGeneration(): void {
  cacheGeneration += 1
}
