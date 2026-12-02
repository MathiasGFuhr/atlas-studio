/**
 * Atlas Noir — primitivas do sistema visual (Visual Renaissance, Etapa 2).
 * Substituem, tela a tela a partir da Etapa 3, `components/{Button,Card,Modal,StatusBadge}` e `aiStudio/studio/studioDesign.tsx`.
 * Catálogo vivo: `src/renderer/design/AtlasCatalog.tsx` (fora das rotas do app).
 */
export { AtlasButton, type AtlasButtonProps, type AtlasButtonSize, type AtlasButtonVariant } from './AtlasButton'
export { AtlasStatus } from './AtlasStatus'
export { AtlasKicker, AtlasPageHeader, AtlasSectionTitle } from './AtlasType'
export { AtlasMetric, AtlasPanel } from './AtlasPanel'
export { AtlasEmptyState, AtlasErrorState, AtlasLoadingState, AtlasSkeleton } from './AtlasStateView'
export { AtlasMedia } from './AtlasMedia'
export { AtlasDialog, AtlasDrawer } from './AtlasDialog'
export {
  ATLAS_MEDIA_COPY,
  ATLAS_TONE_CLASSES,
  humanizeErrorMessage,
  resolveMediaState,
  toneFromLegacy,
  type AtlasMediaState,
  type AtlasTone,
} from './atlasState'
