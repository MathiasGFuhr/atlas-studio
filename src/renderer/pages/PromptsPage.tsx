import { PageShell } from '../components/PageShell'
import { QuickPromptsPanel } from '../components/QuickPromptsPanel'
import { useOptionalActiveProject } from '../hooks/useActiveProject'
import { environmentBreadcrumb } from '../lib/environments'

/**
 * Biblioteca de Meus prompts, acessível pelo sidebar do ambiente Música.
 */
export function PromptsPage() {
  const activeProject = useOptionalActiveProject()
  return (
    <PageShell scroll={false} className="flex min-h-0 flex-col">
      <div className="mx-auto flex min-h-0 w-full max-w-[1440px] flex-1 flex-col">
        <QuickPromptsPanel projectId={activeProject?.activeProjectId || null} breadcrumb={environmentBreadcrumb('music', 'Biblioteca de Prompts')} />
      </div>
    </PageShell>
  )
}
