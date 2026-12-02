/**
 * Catálogo vivo do Atlas Noir (Visual Renaissance, Etapa 2).
 * NÃO é uma rota do app: abre por `scripts/visual-renaissance/catalog/index.html` na prévia de auditoria
 * e é capturado pelo mesmo roteiro da Etapa 1 (`capture.cjs --set catalog`).
 */
import { useEffect, useState, type ReactNode } from 'react'
import { Clapperboard, Download, Film, Music2, Pause, Play, Plus, Sparkles } from 'lucide-react'
import heroImage from '../assets/home-hero.jpg'
import { AtlasLogo } from '../components/AtlasLogo'
import {
  AtlasButton,
  AtlasDialog,
  AtlasDrawer,
  AtlasEmptyState,
  AtlasErrorState,
  AtlasKicker,
  AtlasLoadingState,
  AtlasMedia,
  AtlasMetric,
  AtlasPageHeader,
  AtlasPanel,
  AtlasSectionTitle,
  AtlasStatus,
  type AtlasTone,
} from '../components/atlas'

const PALETTE: Array<{ token: string; hex: string; role: string; ratio: string; swatch: string }> = [
  { token: 'night', hex: '#030809', role: 'Noite profunda — fundo de mídia e de diálogos', ratio: '—', swatch: 'bg-night' },
  { token: 'bg', hex: '#0D1218', role: 'Fundo do app (1º e último quadro do filme)', ratio: '—', swatch: 'bg-bg' },
  { token: 'card', hex: '#172029', role: 'Superfície', ratio: '—', swatch: 'bg-card' },
  { token: 'accent', hex: '#35BF9B', role: 'Esmeralda — ação', ratio: '8,1:1', swatch: 'bg-accent' },
  { token: 'gold', hex: '#D8B46E', role: 'Ouro escovado — luz de marca', ratio: '9,6:1', swatch: 'bg-gold' },
  { token: 'gold-hi', hex: '#E6C788', role: 'Ouro claro — títulos de momento especial', ratio: '11,5:1', swatch: 'bg-gold-hi' },
  { token: 'ivory', hex: '#FFF3D1', role: 'Marfim — realce máximo', ratio: '17,0:1', swatch: 'bg-ivory' },
  { token: 'caution', hex: '#F08A4B', role: 'Alerta (laranja-âmbar, 23°) — nunca ouro', ratio: '7,6:1', swatch: 'bg-caution' },
  { token: 'danger', hex: '#E17E83', role: 'Erro', ratio: '6,7:1', swatch: 'bg-danger' },
  { token: 'info', hex: '#78AEE8', role: 'Informação', ratio: '8,1:1', swatch: 'bg-info' },
]

const TYPE_SCALE: Array<{ cls: string; px: string; sample: string; serif?: boolean }> = [
  { cls: 'text-display-lg', px: '56 / 60', sample: 'Toda música merece um filme.', serif: true },
  { cls: 'text-display', px: '40 / 44', sample: 'A Morte Perdeu o Trono', serif: true },
  { cls: 'text-title-lg', px: '28 / 34', sample: 'Storyboard cinematográfico' },
  { cls: 'text-title', px: '20 / 28', sample: 'Referências visuais aprovadas' },
  { cls: 'text-body-lg', px: '16 / 24', sample: 'O Atlas transforma a sua música em um clipe com direção de arte.' },
  { cls: 'text-body', px: '14 / 22', sample: 'Texto corrente de painéis, formulários e descrições.' },
  { cls: 'text-body-sm', px: '13 / 20', sample: 'Rótulos de métricas e metadados de cartões.' },
  { cls: 'text-caption', px: '12 / 16', sample: 'Piso do sistema: nada abaixo de 12 px.' },
]

const TONES: Array<{ tone: AtlasTone; label: string; pulsing?: boolean }> = [
  { tone: 'neutral', label: 'Rascunho' },
  { tone: 'active', label: 'Gerando referências', pulsing: true },
  { tone: 'success', label: 'Aprovada' },
  { tone: 'attention', label: 'Precisa da sua revisão' },
  { tone: 'danger', label: 'Falhou' },
  { tone: 'info', label: 'Na fila' },
  { tone: 'brand', label: 'Em cartaz' },
]

function Section({ id, title, description, children }: { id: string; title: string; description?: string; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-8 space-y-6">
      <AtlasSectionTitle title={title} description={description} />
      {children}
    </section>
  )
}

export function AtlasCatalog() {
  const params = new URLSearchParams(window.location.search)
  const [dialogOpen, setDialogOpen] = useState(params.get('open') === 'dialog')
  const [drawerOpen, setDrawerOpen] = useState(params.get('open') === 'drawer')

  useEffect(() => {
    const target = window.location.hash.slice(1)
    if (target) document.getElementById(target)?.scrollIntoView({ block: 'start' })
  }, [])

  return (
    <div className="h-full overflow-y-auto bg-bg" data-atlas-catalog-scroll>
      <div className="mx-auto max-w-[1600px] space-y-16 px-[clamp(20px,4vw,72px)] py-[clamp(24px,5vh,64px)]">
        <div className="flex items-center gap-4">
          <AtlasLogo variant="mark" className="h-10 w-10" />
          <AtlasKicker brand>Atlas Studio · Visual Renaissance · Etapa 2</AtlasKicker>
        </div>

        <AtlasPageHeader
          kicker="Sistema visual"
          title="Atlas Noir"
          description="A interface com a mesma voz da abertura: noite profunda, ouro como luz, esmeralda como ação, serifada como assinatura."
          actions={
            <>
              <AtlasButton variant="secondary" icon={<Film aria-hidden className="h-4 w-4" />}>
                Rever a abertura
              </AtlasButton>
              <AtlasButton variant="primary" icon={<Plus aria-hidden className="h-4 w-4" />}>
                Nova produção
              </AtlasButton>
            </>
          }
        />

        <Section id="paleta" title="Paleta" description="Contraste medido sobre o fundo #0D1218 (WCAG). Ouro é marca; alerta é laranja-âmbar.">
          <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-4">
            {PALETTE.map((c) => (
              <div key={c.token} className="overflow-hidden rounded-2xl border border-border-soft bg-card">
                <div className={`h-20 ${c.swatch} border-b border-border-soft`} />
                <div className="space-y-1 p-4">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="text-body font-semibold text-text">{c.token}</p>
                    <p className="font-mono text-body-sm text-muted">{c.hex}</p>
                  </div>
                  <p className="text-body-sm text-muted">{c.role}</p>
                  <p className="text-caption text-muted-2">Contraste: {c.ratio}</p>
                </div>
              </div>
            ))}
          </div>
        </Section>

        <Section id="tipografia" title="Tipografia" description="Escala fechada de 8 passos. Instrument Serif (local, OFL) para títulos de marca; Inter para todo o resto.">
          <AtlasPanel padded>
            <div className="divide-y divide-border-soft">
              {TYPE_SCALE.map((t) => (
                <div key={t.cls} className="grid grid-cols-[minmax(140px,180px)_1fr] items-baseline gap-6 py-4 first:pt-0 last:pb-0">
                  <div>
                    <p className="font-mono text-body-sm text-text">{t.cls}</p>
                    <p className="text-caption text-muted-2">{t.px} px</p>
                  </div>
                  <p className={`${t.cls} ${t.serif ? 'font-display' : 'font-medium'} min-w-0 truncate text-text`}>{t.sample}</p>
                </div>
              ))}
              <div className="grid grid-cols-[minmax(140px,180px)_1fr] items-baseline gap-6 pt-4">
                <p className="font-mono text-body-sm text-text">tracking-kicker</p>
                <AtlasKicker brand>Atlas Studio · Toda música merece um filme</AtlasKicker>
              </div>
            </div>
          </AtlasPanel>
        </Section>

        <Section id="botoes" title="Botões" description="Um só componente. Esmeralda = ação principal (uma por área); ouro = momento de marca.">
          <AtlasPanel>
            <div className="space-y-5">
              {(['lg', 'md', 'sm'] as const).map((size) => (
                <div key={size} className="flex flex-wrap items-center gap-3">
                  <span className="w-10 font-mono text-caption text-muted-2">{size}</span>
                  <AtlasButton size={size} variant="primary" icon={<Play aria-hidden className="h-4 w-4" />}>
                    Retomar produção
                  </AtlasButton>
                  <AtlasButton size={size} variant="secondary">
                    Ver storyboard
                  </AtlasButton>
                  <AtlasButton size={size} variant="ghost">
                    Cancelar
                  </AtlasButton>
                  <AtlasButton size={size} variant="danger">
                    Excluir
                  </AtlasButton>
                  <AtlasButton size={size} variant="brand" icon={<Download aria-hidden className="h-4 w-4" />}>
                    Exportar o filme
                  </AtlasButton>
                  <AtlasButton size={size} variant="secondary" label="Pausar" icon={<Pause aria-hidden className="h-4 w-4" />} />
                </div>
              ))}
              <div className="flex flex-wrap items-center gap-3">
                <span className="w-10 font-mono text-caption text-muted-2">est.</span>
                <AtlasButton variant="primary" loading>
                  Salvando
                </AtlasButton>
                <AtlasButton variant="secondary" disabled>
                  Indisponível
                </AtlasButton>
              </div>
            </div>
          </AtlasPanel>
        </Section>

        <Section id="status" title="Status" description="Texto + ponto, sempre. Pulsar só quando há trabalho acontecendo de verdade.">
          <AtlasPanel>
            <div className="flex flex-wrap gap-3">
              {TONES.map((t) => (
                <AtlasStatus key={t.tone} tone={t.tone} label={t.label} pulsing={t.pulsing} />
              ))}
            </div>
            <div className="mt-5 flex flex-wrap gap-5">
              {TONES.map((t) => (
                <AtlasStatus key={t.tone} quiet tone={t.tone} label={t.label} />
              ))}
            </div>
          </AtlasPanel>
        </Section>

        <Section id="paineis" title="Painéis e métricas" description="Um painel de destaque por tela (filete dourado); os demais ficam em segundo plano.">
          <div className="grid gap-6 xl:grid-cols-[2fr_1fr]">
            <AtlasPanel
              feature
              kicker="Agora"
              title="Produção pausada por você"
              actions={
                <AtlasButton variant="primary" icon={<Play aria-hidden className="h-4 w-4" />}>
                  Retomar
                </AtlasButton>
              }
            >
              <p className="max-w-2xl text-body-lg text-muted">
                Os arquivos e o progresso estão guardados. Ao retomar, o Atlas continua do storyboard — 25 de 27 frames prontos.
              </p>
              <div className="mt-6 grid grid-cols-2 gap-6 md:grid-cols-4">
                <AtlasMetric label="Progresso" value="71%" context="5 de 11 etapas" />
                <AtlasMetric label="Mídias" value="49 / 71" context="refs · frames · vídeos" />
                <AtlasMetric label="Créditos do Flow" value="75" context="nesta produção" />
                <AtlasMetric label="Tempo de produção" value="12h 58m" />
              </div>
            </AtlasPanel>
            <AtlasPanel kicker="Precisa de você" title="2 frames reprovados">
              <p className="text-body text-muted">V07 e V08 não passaram no controle de qualidade e esperam uma nova versão.</p>
              <div className="mt-5 flex flex-wrap items-center gap-3">
                <AtlasStatus tone="attention" label="Revisão" />
                <AtlasButton size="sm" variant="secondary">
                  Abrir no storyboard
                </AtlasButton>
              </div>
            </AtlasPanel>
          </div>
        </Section>

        <Section id="estados" title="Vazio, carregando e erro" description="Nenhuma área fica em branco: sempre uma frase e, quando possível, uma ação.">
          <div className="grid gap-6 lg:grid-cols-3">
            <AtlasPanel padded={false}>
              <AtlasEmptyState
                icon={<Clapperboard aria-hidden className="h-5 w-5" />}
                title="Nenhuma produção ainda"
                description="Escolha uma música e o Atlas propõe a direção, as cenas e o clipe."
                action={
                  <AtlasButton variant="primary" icon={<Sparkles aria-hidden className="h-4 w-4" />}>
                    Criar a primeira produção
                  </AtlasButton>
                }
              />
            </AtlasPanel>
            <AtlasPanel padded={false}>
              <AtlasLoadingState label="Carregando as produções…" rows={2} />
            </AtlasPanel>
            <AtlasPanel padded={false}>
              <AtlasErrorState
                error="[infra/Provedor] Não foi possível ler as produções agora."
                onRetry={() => undefined}
                details="AI_STUDIO_LIST_FAILED · listHub · 2026-12-02T07:31Z"
              />
            </AtlasPanel>
          </div>
        </Section>

        <Section id="midia" title="Mídia" description="“Ainda não gerada” e “Arquivo não encontrado” são estados diferentes.">
          <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-5">
            <AtlasMedia src={heroImage} alt="Exemplo de quadro pronto" caption="Pronta" />
            <AtlasMedia src={null} alt="Quadro ainda não gerado" caption="Ainda não gerada" />
            <AtlasMedia src={null} generating alt="Quadro em geração" caption="Gerando" />
            <AtlasMedia src="C:/producao/frames/V07.png" missingOnDisk alt="Arquivo ausente" caption="Arquivo não encontrado" />
            <AtlasMedia src="/__arquivo-inexistente__.png" alt="Falha ao abrir" caption="Não foi possível abrir" />
          </div>
        </Section>

        <Section id="movimento" title="Movimento" description="Um easing, quatro durações; tudo vira 1 ms com “reduzir movimento”.">
          <AtlasPanel>
            <div className="grid gap-6 md:grid-cols-2">
              <div className="space-y-2 text-body text-muted">
                <p>
                  <span className="font-mono text-text">ease-atlas</span> · cubic-bezier(0.22, 0.8, 0.2, 1)
                </p>
                <p>
                  <span className="font-mono text-text">--atlas-dur-quick</span> 240 ms · hover, foco, fundo de diálogo
                </p>
                <p>
                  <span className="font-mono text-text">--atlas-dur-base</span> 420 ms · diálogos, gavetas, mídia surgindo
                </p>
                <p>
                  <span className="font-mono text-text">--atlas-dur-slow</span> 640 ms · entradas escalonadas de página
                </p>
                <p>
                  <span className="font-mono text-text">--atlas-dur-cinema</span> 900 ms · passagem da abertura para a interface
                </p>
              </div>
              <div className="flex flex-wrap items-start gap-3">
                <AtlasButton variant="secondary" onClick={() => setDialogOpen(true)}>
                  Abrir diálogo
                </AtlasButton>
                <AtlasButton variant="secondary" onClick={() => setDrawerOpen(true)}>
                  Abrir gaveta
                </AtlasButton>
              </div>
            </div>
          </AtlasPanel>
        </Section>
      </div>

      <AtlasDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        size="lg"
        title="Nova produção"
        description="Música e artista — etapa 1 de 3"
        footer={
          <>
            <AtlasButton variant="ghost" onClick={() => setDialogOpen(false)}>
              Cancelar
            </AtlasButton>
            <AtlasButton variant="primary">Continuar</AtlasButton>
          </>
        }
      >
        <div className="grid gap-5 md:grid-cols-2">
          <label className="block">
            <span className="text-body-sm font-medium text-text">Nome da produção</span>
            <input
              className="mt-2 h-10 w-full rounded-xl border border-border bg-input px-3 text-body text-text outline-none focus:border-accent"
              placeholder="Ex.: A Morte Perdeu o Trono — Clipe oficial"
            />
          </label>
          <label className="block">
            <span className="text-body-sm font-medium text-text">Artista</span>
            <input
              className="mt-2 h-10 w-full rounded-xl border border-border bg-input px-3 text-body text-text outline-none focus:border-accent"
              defaultValue="Daniel de Jesus"
            />
          </label>
          <div className="md:col-span-2">
            <AtlasEmptyState
              icon={<Music2 aria-hidden className="h-5 w-5" />}
              title="Solte o áudio master aqui"
              description="WAV ou MP3. A letra pode vir depois."
              className="rounded-2xl border border-dashed border-border py-10"
            />
          </div>
        </div>
      </AtlasDialog>

      <AtlasDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Configurações da produção"
        description="A Morte Perdeu o Trono"
        footer={<AtlasButton variant="primary">Salvar</AtlasButton>}
      >
        <div className="grid grid-cols-2 gap-6">
          <AtlasMetric label="Créditos do Flow" value="75" context="consumidos" />
          <AtlasMetric label="Custo de GPU" value="US$ 0,00" context="nenhuma sessão" />
          <AtlasMetric label="Mídias geradas" value="78" context="img + vídeo" />
          <AtlasMetric label="Previsão" value="~30 min" context="para concluir" />
        </div>
      </AtlasDrawer>
    </div>
  )
}
