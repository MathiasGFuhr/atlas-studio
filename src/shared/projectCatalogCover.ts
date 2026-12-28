/** Small, local-only preview for a project card. Never a reference upload. */
export type ProjectCatalogCoverKind = 'thumbnail' | 'scene' | 'scenario' | 'outfit' | 'singer'
export interface ProjectCatalogCover {
  url: string
  kind: ProjectCatalogCoverKind
}
export type ProjectCatalogCovers = Record<string, ProjectCatalogCover | null>
