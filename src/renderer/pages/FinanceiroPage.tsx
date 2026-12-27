import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  Building2,
  CircleDollarSign,
  Plus,
  Receipt,
  Scale,
  TrendingUp,
  Wallet,
} from 'lucide-react'
import {
  monthlyProfit,
  sumInvestments,
  sumMonthlyExpenses,
  sumMonthlyRevenues,
  DEFAULT_FINANCE_GOAL,
  type FinanceLedgerState,
} from '@shared/finance/ledger'
import { formatBrl } from '@shared/finance/revenueGoal'
import heroImage from '../assets/home-hero.jpg'
import { Button } from '../components/Button'
import { Card } from '../components/Card'
import {
  FinanceLedgerPanels,
  type FinanceCreateKind,
} from '../components/financeiro/FinanceLedgerPanels'
import {
  RevenueGoalPlanner,
  type RevenueGoalSnapshot,
} from '../components/financeiro/RevenueGoalPlanner'
import { useToast } from '../components/Toast'
import { getAtlasApi } from '../lib/api'
import { loadFinanceLedger } from '../lib/financeStore'
import { cn } from '../lib/utils'

const EMPTY_LEDGER: FinanceLedgerState = { investments: [], revenues: [], expenses: [] }

const PLANNED_AREAS = [
  {
    icon: Building2,
    title: 'Regime',
    body: 'ME, MEI e os dados da empresa ligados à operação.',
    tone: 'info' as const,
  },
  {
    icon: Scale,
    title: 'Impostos',
    body: 'Pagamentos e prazos. Conformidade legal ainda em estudo.',
    tone: 'muted' as const,
  },
]

const TONE_ICON: Record<(typeof PLANNED_AREAS)[number]['tone'], string> = {
  info: 'border-info/20 bg-info-subtle text-info',
  muted: 'border-border-soft bg-elevated text-muted',
}

export function FinanceiroPage() {
  const api = getAtlasApi()
  const { pushError } = useToast()
  const [ledger, setLedger] = useState<FinanceLedgerState>(EMPTY_LEDGER)
  const { investments, revenues, expenses } = ledger
  // Só libera cadastro depois de ler o banco: salvar antes apagaria o que já existe.
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [snapshot, setSnapshot] = useState<RevenueGoalSnapshot | null>(null)
  const [createRequest, setCreateRequest] = useState<FinanceCreateKind | null>(null)

  const investedTotal = useMemo(() => sumInvestments(investments), [investments])
  const monthlyRevenue = useMemo(() => sumMonthlyRevenues(revenues), [revenues])
  const monthlyExpenses = useMemo(() => sumMonthlyExpenses(expenses), [expenses])
  const profit = useMemo(() => monthlyProfit(revenues, expenses), [revenues, expenses])

  const handleSnapshot = useCallback((next: RevenueGoalSnapshot) => {
    setSnapshot(next)
  }, [])

  const clearCreateRequest = useCallback(() => setCreateRequest(null), [])

  const reload = useCallback(async () => {
    try {
      setLedger(await loadFinanceLedger(api.finance))
      setStatus('ready')
    } catch (error) {
      setStatus('error')
      pushError(error, 'Não foi possível abrir o Financeiro.')
    }
  }, [api, pushError])

  useEffect(() => {
    void reload()
  }, [reload])

  function change(patch: Partial<FinanceLedgerState>) {
    const next = { ...ledger, ...patch }
    setLedger(next)
    void api.finance.save(next).catch((error) => {
      pushError(error, 'A alteração não foi salva.')
      void reload()
    })
  }

  if (status !== 'ready') {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-sm text-muted">
        {status === 'loading' ? 'Abrindo o Financeiro…' : (
          <>
            <p>Não foi possível ler os lançamentos. Nada foi apagado.</p>
            <Button variant="secondary" onClick={() => void reload()}>Tentar de novo</Button>
          </>
        )}
      </div>
    )
  }

  return (
    <div className="relative h-full overflow-y-auto">
      <div className="relative mx-auto flex w-full max-w-[1400px] flex-col gap-4 px-4 py-5 sm:px-6 sm:py-6 lg:px-8">
        <FinanceHero />

        <Card padding="sm" className="overflow-hidden !p-0">
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4">
            <FinanceStat
              className="border-b border-border-soft sm:border-r xl:border-b-0"
              icon={<CircleDollarSign className="h-4 w-4 text-muted" />}
              label="Receita / mês"
              value={formatBrl(monthlyRevenue)}
              hint="Todas as fontes"
            />
            <FinanceStat
              className="border-b border-border-soft sm:border-r-0 xl:border-b-0 xl:border-r"
              icon={<Receipt className="h-4 w-4 text-warning" />}
              label="Despesas / mês"
              value={formatBrl(monthlyExpenses)}
              hint="Não afeta a meta"
            />
            <FinanceStat
              className="border-b border-border-soft sm:border-r xl:border-b-0 xl:border-r"
              icon={<Wallet className={cn('h-4 w-4', profit >= 0 ? 'text-success' : 'text-danger')} />}
              label="Lucro / mês"
              value={formatBrl(profit)}
              valueTone={profit >= 0 ? 'accent' : 'danger'}
              hint="Receitas − despesas"
            />
            <FinanceStat
              icon={<TrendingUp className="h-4 w-4 text-muted" />}
              label="Investido"
              value={formatBrl(investedTotal)}
              hint={
                snapshot?.goalAmount
                  ? `Meta ${formatBrl(snapshot.goalAmount)}`
                  : 'Capital da meta'
              }
            />
          </div>
        </Card>

        <Card padding="md" className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="text-xs font-medium text-muted-2">
              Ações rápidas
            </p>
            <p className="mt-1 text-sm text-muted">
              Cadastre sem rolar até o final da página.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              icon={<Plus className="h-4 w-4" />}
              onClick={() => setCreateRequest('revenue')}
            >
              Nova receita
            </Button>
            <Button
              variant="secondary"
              icon={<Plus className="h-4 w-4" />}
              onClick={() => setCreateRequest('expense')}
            >
              Novo gasto
            </Button>
            <Button
              variant="secondary"
              icon={<Plus className="h-4 w-4" />}
              onClick={() => setCreateRequest('investment')}
            >
              Novo investimento
            </Button>
          </div>
        </Card>

        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,0.9fr)]">
          <RevenueGoalPlanner
            settings={ledger.goal ?? DEFAULT_FINANCE_GOAL}
            onSettingsChange={(goal) => change({ goal })}
            investedTotal={investedTotal}
            monthlyRevenueTotal={monthlyRevenue}
            monthlyProfitTotal={profit}
            onSnapshot={handleSnapshot}
          />
          <ModuleRoadmap />
        </div>
        <FinanceLedgerPanels
          investments={investments}
          revenues={revenues}
          expenses={expenses}
          onInvestmentsChange={(next) => change({ investments: next })}
          onRevenuesChange={(next) => change({ revenues: next })}
          onExpensesChange={(next) => change({ expenses: next })}
          onExpenseWithCapitalChange={(nextExpenses, nextInvestments) => change({ expenses: nextExpenses, investments: nextInvestments })}
          createRequest={createRequest}
          onCreateRequestHandled={clearCreateRequest}
        />
      </div>
    </div>
  )
}

function FinanceHero() {
  return (
    <section className="relative overflow-hidden rounded-2xl border border-border-soft bg-topbar">
      <div className="absolute inset-0" aria-hidden>
        <img src={heroImage} alt="" className="h-full w-full object-cover object-[center_35%] opacity-40" />
        <div className="absolute inset-0 bg-gradient-to-r from-topbar via-topbar/88 to-topbar/50" />
        <div className="absolute inset-0 bg-gradient-to-t from-topbar/90 via-transparent to-topbar/45" />
      </div>

      <div className="relative grid min-h-[196px] grid-cols-1 items-end gap-6 px-5 py-6 sm:min-h-[220px] sm:px-8 sm:py-7 lg:grid-cols-[1.2fr_0.8fr] lg:items-center">
        <div className="min-w-0">
          <p className="mb-2 text-xs font-medium text-muted">
            Atlas / Operação
          </p>
          <h1 className="font-display text-[2rem] leading-[1.08] tracking-[-0.015em] text-ivory sm:text-[2.5rem]">
            Financeiro
          </h1>
          <p className="mt-2.5 max-w-lg text-sm leading-relaxed text-muted sm:text-[15px]">
            Receitas, despesas e lucro do mês. O progresso da meta usa só o capital investido.
          </p>
        </div>

        <div className="justify-self-start rounded-2xl border border-border-soft bg-surface/90 px-4 py-3.5 lg:justify-self-end">
          <p className="text-xs font-medium text-muted">Foco</p>
          <p className="mt-1.5 font-display text-[1.18rem] leading-snug text-ivory sm:text-[1.32rem]">
            Receita e gasto mostram o lucro. Investimento move a meta.
          </p>
        </div>
      </div>
    </section>
  )
}

function FinanceStat({
  icon,
  label,
  value,
  valueTone = 'default',
  hint,
  className,
}: {
  icon: ReactNode
  label: string
  value: string
  valueTone?: 'default' | 'accent' | 'danger'
  hint?: string
  className?: string
}) {
  return (
    <div className={cn('flex min-h-[100px] min-w-0 items-center gap-4 px-5 py-5', className)}>
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border-soft bg-surface">
        {icon}
      </div>
      <div className="min-w-0">
        <p className="text-xs font-medium text-muted-2">{label}</p>
        <p
          className={cn(
            'mt-1.5 truncate text-[22px] font-semibold tabular-nums tracking-tight',
            valueTone === 'accent'
              ? 'text-success'
              : valueTone === 'danger'
                ? 'text-danger'
                : 'text-ivory',
          )}
        >
          {value}
        </p>
        {hint ? <p className="mt-1 truncate text-xs leading-snug text-muted-2">{hint}</p> : null}
      </div>
    </div>
  )
}

function ModuleRoadmap() {
  return (
    <Card padding="lg" className="flex h-full flex-col">
      <div className="mb-4">
        <p className="text-xs font-medium text-muted-2">Roadmap</p>
        <h2 className="mt-1 font-display text-xl tracking-tight text-ivory">Ainda por vir</h2>
        <p className="mt-1 text-sm text-muted">Regime ME/MEI e impostos.</p>
      </div>

      <div className="flex flex-1 flex-col gap-2.5">
        {PLANNED_AREAS.map((area, index) => (
          <div
            key={area.title}
            className="flex items-start gap-3 rounded-xl border border-border-soft bg-surface px-3.5 py-3"
          >
            <span
              className={cn(
                'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border',
                TONE_ICON[area.tone],
              )}
            >
              <area.icon className="h-4 w-4" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <p className="text-sm font-medium text-ivory">{area.title}</p>
                <span className="font-mono text-xs tabular-nums text-muted-2">0{index + 1}</span>
              </div>
              <p className="mt-0.5 text-xs leading-relaxed text-muted">{area.body}</p>
            </div>
          </div>
        ))}
      </div>
    </Card>
  )
}
