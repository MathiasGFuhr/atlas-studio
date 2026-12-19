import { BrainCircuit, BookOpen, GitBranch, History, Telescope } from 'lucide-react'
import { PageHeader } from '../components/PageHeader'
import { PageShell } from '../components/PageShell'

const plannedAreas = [
  { icon: BookOpen, title: 'Memórias', description: 'Preferências, identidade dos artistas e técnicas de produção.' },
  { icon: GitBranch, title: 'Conexões e aprendizado', description: 'Relações, evidências e revisão de novos conhecimentos.' },
  { icon: History, title: 'Continuidade', description: 'Retomada de trabalhos e contexto entre sessões de IA.' },
  { icon: Telescope, title: 'Pesquisa e direção', description: 'Referências, estudos audiovisuais e técnicas de montagem.' },
] as const

/** Estrutura visual inicial. Não consulta nem ativa o motor de memória. */
export function AtlasNeuralPage() {
  return (
    <PageShell>
      <PageHeader
        breadcrumb="Inteligência do Atlas"
        title="Atlas Neural"
        subtitle="A central de memória e conhecimento do estúdio."
      />
      <section aria-labelledby="neural-status-title" className="max-w-4xl rounded-2xl bg-card p-5 sm:p-7">
        <div className="flex items-start gap-4">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-elevated text-muted">
            <BrainCircuit aria-hidden="true" className="h-6 w-6" strokeWidth={1.65} />
          </div>
          <div className="min-w-0">
            <h2 id="neural-status-title" className="text-title font-semibold text-text">
              Memória ainda não conectada
            </h2>
            <p className="mt-1 max-w-xl text-body text-muted">
              Esta central está preparada para receber o segundo cérebro do Atlas.
              Nenhum dado está sendo coletado ou alterado por esta tela.
            </p>
          </div>
        </div>
        <h3 className="mt-7 text-body-sm font-semibold text-muted">Áreas previstas</h3>
        <dl className="mt-2 divide-y divide-border-soft">
          {plannedAreas.map(({ icon: Icon, title, description }) => (
            <div key={title} className="py-3">
              <dt className="flex items-center gap-3 text-body font-medium text-text">
                <Icon aria-hidden="true" className="h-5 w-5 shrink-0 text-muted" strokeWidth={1.65} />
                {title}
              </dt>
              <dd className="ml-8 mt-1 text-body-sm text-muted">{description}</dd>
            </div>
          ))}
        </dl>
      </section>
    </PageShell>
  )
}
