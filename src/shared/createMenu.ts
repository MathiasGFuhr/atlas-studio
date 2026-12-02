/** `production` = Nova produção do Clipe com IA (fluxo principal do produto; Visual Renaissance N1). */
export type CreateMenuId = 'production' | 'music' | 'channel' | 'task'
export type CreateMenuArea = 'music' | 'home'

export function createMenuAreaFromPath(pathname: string): CreateMenuArea {
  if (pathname.startsWith('/musica')) return 'music'
  return 'home'
}

/** "Nova produção" sempre primeiro; depois prioriza a área atual sem esconder opções. */
export function createMenuOrder(area: CreateMenuArea): CreateMenuId[] {
  if (area === 'music') return ['production', 'music', 'task', 'channel']
  return ['production', 'music', 'channel', 'task']
}
