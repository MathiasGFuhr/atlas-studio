import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Loader2, Map as MapIcon, Pause, RefreshCw, SlidersHorizontal, Sparkles } from 'lucide-react'
import type { Channel } from '../../../shared/types'
import { automationRunning, type PreviewAutomaticConfig, type PreviewProject } from '../../../shared/atlasPreview/contracts'
import { choosePresentation, isFree, PRESENTATIONS, type PreviewPresentation, tellsStory } from '../../../shared/atlasPreview/presentations'
import { extraImageLimit, MAX_IMAGE_RETRIES } from '../../../shared/atlasPreview/imageReview'
import { getAtlasApi } from '../../lib/api'
import { Modal } from '../Modal'
import { ApprovedConcept, ConceptPanel, conceptStageText } from './ConceptPanel'
import { Button, Field } from './controls'
import { hasManualDirection, type PreviewStep } from './previewSteps'
import { PresentationPicker } from './PresentationPicker'
import { StepAction } from './StepHeader'
import { SHOW_PRESENTATIONS } from '../../../shared/atlasPreview/show'
import { MAX_STORY_PLACES } from '../../../shared/atlasPreview/storyPlaces'
import type { ShowSongContext } from './useShow'
import { conceptErrorText, type PreviewConceptState } from './usePreviewConcept'
import { usePreviewVoices } from './usePreviewVoices'
import { VoicesPanel } from './VoicesPanel'
import { voicesBlock } from './voicesView'

interface IdeaStepProps {
  p: PreviewProject
  busy: boolean
  concept: PreviewConceptState
  slot: HTMLElement | null
  modelField: ReactNode
  aiPicker?: ReactNode
  stageDirty: boolean
  onOpenStage: () => void
  /** Põe ou tira o segundo cantor do mapa. */
  onSecondSinger: (channelId: string | null) => void
  onStart: (config: PreviewAutomaticConfig) => void
  onPause?: () => void
  onResetIdea?: () => void
  videoRunning?: boolean
  onStep: (step: PreviewStep) => void
  /** Presente nas músicas de um show. */
  show?: ShowSongContext
}

export function IdeaStep({ p, busy, concept, slot, modelField, aiPicker, stageDirty, onOpenStage, onSecondSinger, onStart, onPause, onResetIdea, videoRunning = false, onStep, show }: IdeaStepProps) {
  const { config, changeConfig: change, idea } = concept
  const a = p.automation
  const [channels, setChannels] = useState<Channel[]>([])
  const [channelsError, setChannelsError] = useState('')
  const [dialog, setDialog] = useState<'choices' | 'advanced' | null>(null)
  useEffect(() => {
    let alive = true
    getAtlasApi().channels.list({ channelType: 'music' }).then((v) => { if (alive) setChannels(v) }).catch((e) => { if (alive) setChannelsError(conceptErrorText(e)) })
    return () => { alive = false }
  }, [])
  const singer = p.layouts.find((l) => l.id === p.layoutId)?.entities.find((e) => e.kind === 'singer')?.name ?? p.channelName ?? 'cantor'
  const locked = busy || concept.loading || concept.stage !== null
  const duoConfig = a?.config ?? config
  const secondId = duoConfig.formation === 'duo' ? duoConfig.secondaryChannelId ?? null : null
  // No solo a lista mostra onde a plateia canta; a dupla ainda sem o segundo cantor espera a escolha.
  const showVoices = secondId !== null || (duoConfig.formation === 'solo' && duoConfig.audience && (!!a || !hasManualDirection(p)))
  const voices = usePreviewVoices(p.id, showVoices)
  const secondSinger = p.layouts.find((l) => l.id === p.layoutId)?.entities.filter((e) => e.kind === 'singer')[1]?.name ?? channels.find((c) => c.id === secondId)?.name ?? 'Segundo cantor'
  const voicesPanel = showVoices && <VoicesPanel state={voices} secondaryChannelId={secondId} primary={singer} secondary={secondId ? secondSinger : ''} audience={duoConfig.audience} masterUrl={p.masterUrl} readOnly={!!a} disabled={busy} />
  // O mapa acompanha a dupla escolhida, inclusive a que já estava salva ou veio da conversa.
  const duoChannel = !a && config.formation === 'duo' ? config.secondaryChannelId ?? null : null
  const syncedDuo = useRef('')
  useEffect(() => {
    if (!duoChannel || locked || stageDirty) return
    const key = duoChannel + '|' + p.layoutId
    if (syncedDuo.current === key) return
    syncedDuo.current = key
    onSecondSinger(duoChannel)
  }, [duoChannel, locked, stageDirty, p.layoutId, onSecondSinger])

  const stageEntities = p.layouts.find((l) => l.id === p.layoutId)?.entities ?? []
  const singersOnStage = stageEntities.filter((e) => e.kind === 'singer').length
  // Solo escolhido na tela ou na conversa: o segundo cantor sai do mapa.
  const syncedSolo = useRef('')
  useEffect(() => {
    if (a || config.presentation !== 'solo' || singersOnStage < 2 || locked || stageDirty || syncedSolo.current === p.layoutId) return
    syncedSolo.current = p.layoutId
    onSecondSinger(null)
  }, [a, config.presentation, singersOnStage, locked, stageDirty, p.layoutId, onSecondSinger])

  if (a) {
    const running = automationRunning(a) && !a.interrupted
    const inFlight = a.references.some((r) => ['queued', 'running', 'uncertain'].includes(r.status)) || p.scenes.some((s) => ['queued', 'running', 'uncertain'].includes(s.generation?.status ?? ''))
    const isShowOtherSong = Boolean(show && !show.isLead)
    const otherShowSongsStarted = Boolean(show?.isLead && show.view.songs.some((s) => s.previewId !== p.id && s.started))
    const resetBlocked = isShowOtherSong
      ? `A ideia do show só pode ser refeita em "${show!.leadName}".`
      : otherShowSongsStarted
        ? 'Outras músicas do show já começaram com este visual.'
        : running
          ? 'Pause a criação antes de refazer a ideia.'
          : inFlight
            ? 'Aguarde as imagens em andamento terminarem ou confira as pendentes no Flow.'
            : videoRunning
              ? 'Espere os vídeos terminarem antes de refazer a ideia.'
              : ''
    const canReset = !isShowOtherSong && Boolean(onResetIdea)
    const resetDisabled = busy || Boolean(resetBlocked)
    return <>
      <StepAction slot={slot}>
        {running && onPause && <Button secondary disabled={busy} title="Impede novos envios; o que já foi enviado pode terminar" onClick={onPause}><Pause size={15} /> Pausar</Button>}
        <Button onClick={() => onStep('visual')}>Ver o visual</Button>
      </StepAction>
      {a.config.concept
        ? <ApprovedConcept idea={a.config.concept} singer={singer} config={a.config} canReset={canReset} resetDisabled={resetDisabled} resetHint={resetBlocked} onReset={onResetIdea} />
        : <div className="ap-blank">
            <h2>Esta montagem foi criada sem uma ideia escrita</h2>
            <p>As imagens saíram direto da música e das escolhas do clipe.{resetBlocked ? ` ${resetBlocked}` : ''}</p>
            {canReset && <div className="ap-stage-toolbar"><Button secondary disabled={resetDisabled} title={resetBlocked || undefined} onClick={onResetIdea}><RefreshCw size={15} /> Refazer a ideia</Button></div>}
          </div>}
      {voicesPanel}
      <footer className="ap-step-footer"><span>{choicesText(a.config)}</span><Button secondary onClick={onOpenStage}><MapIcon size={15} /> Palco e câmeras</Button></footer>
    </>
  }

  if (show && !show.isLead) {
    const writing = show.song.state === 'creating', unheard = show.song.state === 'needs-voices', stopped = show.view.show.images === 'paused' || show.song.state === 'problem'
    return <>
      <StepAction slot={slot}><Button secondary onClick={show.openLead}>Ver a ideia do show</Button></StepAction>
      <div className="ap-step-intro"><div>
        <h2>{writing ? 'A IA está escrevendo as cenas desta música' : 'A ideia vem do show'}</h2>
        <p role="status">{writing ? 'O palco, a roupa e a banda são os mesmos do show. Pode sair desta tela.'
          : unheard ? 'Confira abaixo quem canta cada verso. Sem isso, esta música não começa.'
          : stopped ? 'A criação está parada. Continue quando quiser.'
          : show.view.show.directedOrder ? 'Esta música começa sozinha quando chegar a vez dela, com o mesmo palco, roupa e banda.'
          : `Aprove a ideia em "${show.leadName}". Depois o Atlas cria esta música com o mesmo palco, roupa e banda.`}</p>
      </div>{stopped && !writing && !unheard && <Button disabled={show.busy} onClick={() => void show.act(() => getAtlasApi().atlasPreviewShows.resumeImages(show.view.show.id, true, true))}>Continuar</Button>}</div>
      {voicesPanel}
    </>
  }

  const manual = hasManualDirection(p)
  const duoMissing = config.formation === 'duo' && !config.secondaryChannelId
  const waiting = duoMissing ? null : voicesBlock(config, voices.voices)
  const cannotGenerate = locked || manual || duoMissing || stageDirty || waiting !== null || voices.busy
  // Antes da ideia, banda e plateia ainda são da IA; depois, aparecem para a pessoa mudar.
  const auto = !!config.autoPresentation || isFree(config.presentation), undecided = !!config.autoPresentation && !idea
  const alone = !auto && config.presentation === 'solo'
  const picker = <PresentationPicker value={config.presentation} auto={auto} onAuto={() => change({ presentation: 'free', autoPresentation: true })} disabled={locked} soloBlocked={stageDirty && singersOnStage > 1} {...(show ? { only: SHOW_PRESENTATIONS } : {})} onPick={(presentation: PreviewPresentation) => change(choosePresentation(config, presentation))} />
  const reviewChoice = <label className="ap-check"><input type="checkbox" checked={config.autoReview !== false} disabled={locked} onChange={(e) => change({ autoReview: e.target.checked })} /> <span>A IA confere as imagens e refaz as que saírem com defeito: até {MAX_IMAGE_RETRIES} novas tentativas por imagem e {extraImageLimit(p.duration)} imagens extras no Flow, no total.</span></label>
  const createIdea = () => void concept.ask().catch((e) => concept.setError(conceptErrorText(e)))

  return <>
    <StepAction slot={slot}>
      {manual ? <Button onClick={() => onStep('scenes')}>Ver as cenas</Button>
        : idea ? <Button disabled={cannotGenerate} onClick={() => onStart({ ...config, concept: idea })}><Sparkles size={16} /> {busy ? 'Preparando…' : 'Aprovar e criar as imagens'}</Button>
          : <Button disabled={locked || duoMissing} onClick={createIdea}>{concept.stage ? <Loader2 size={16} className="ap-spin" /> : <Sparkles size={16} />} {concept.stage ? 'Criando a ideia…' : 'Criar a ideia'}</Button>}
    </StepAction>
    {concept.error && <div role="alert" className="ap-error">{concept.error} <button type="button" onClick={() => concept.setError('')}>Fechar</button></div>}
    {manual && <div className="ap-notice-line" role="status"><p><strong>Esta montagem já tem cenas feitas à mão.</strong> Para a IA criar tudo sozinha sem mexer nelas, comece outra montagem.</p></div>}
    {!manual && duoMissing && <div className="ap-notice-line" role="status"><p><strong>Falta escolher o segundo cantor.</strong></p><Button secondary disabled={locked} onClick={() => setDialog('choices')}>Escolher</Button></div>}
    {!manual && stageDirty && <div className="ap-notice-line" role="status"><p><strong>O palco tem mudanças não salvas.</strong> Salve ou descarte antes de criar as imagens.</p><Button secondary onClick={onOpenStage}>Abrir o palco</Button></div>}

    {!manual && idea && waiting && voices.voices && <div className="ap-notice-line" role="status"><p><strong>{waiting}</strong> Depois disso o Atlas cria as imagens.</p><Button secondary onClick={() => { const title = document.getElementById('ap-voices-title'); title?.scrollIntoView({ block: 'start' }) }}>Ver quem canta</Button></div>}

    {concept.loading ? <div className="ap-blank" role="status"><Loader2 size={22} className="ap-spin" /><p>Abrindo a ideia…</p></div>
      : idea ? <ConceptPanel concept={concept} singer={singer} disabled={busy} aiPicker={aiPicker} />
        : <div className="ap-idea-start">
          <h2>{concept.stage ? conceptStageText[concept.stage] : show ? 'Primeiro, a ideia do show' : 'Primeiro, a ideia do clipe'}</h2>
          <p role="status">{concept.stage ? 'Pode levar alguns minutos. Se quiser, saia desta tela: a ideia continua sendo escrita.' : show ? 'A IA ouve esta música e propõe palco, roupas e luz. O que você aprovar aqui vale para todas as músicas do show.' : 'Escolha o tipo de clipe. A IA ouve a música e propõe história, roupas, cenário e luz. Você lê, muda o que quiser, e só depois as imagens são criadas.'}</p>
          {!manual && picker}
          <Field label="Já tem algo em mente? (opcional)"><textarea rows={4} placeholder="Ex.: show ao ar livre no fim de tarde, palco de madeira, figurino elegante…" maxLength={2500} disabled={locked} value={config.brief} onChange={(e) => change({ brief: e.target.value })} /></Field>
        </div>}

    {!manual && !concept.loading && voicesPanel}
    {!manual && !concept.loading && idea && reviewChoice}

    <footer className="ap-step-footer">
      <span>{choicesText(config, undecided)} <button type="button" className="ap-link" disabled={locked} aria-label="Mudar as escolhas do clipe" onClick={() => setDialog('choices')}>Mudar</button></span>
      {!manual && !idea && aiPicker}
      <Button secondary onClick={onOpenStage}><MapIcon size={15} /> Palco e câmeras</Button>
      <Button secondary onClick={() => setDialog('advanced')}><SlidersHorizontal size={15} /> Opções avançadas</Button>
    </footer>

    <Modal open={dialog === 'choices'} title="Escolhas do clipe" onClose={() => setDialog(null)} footer={<div className="ap-shell"><Button onClick={() => setDialog(null)}>Pronto</Button></div>}>
      <div className="ap-shell ap-dialog-form">
        {picker}
        {alone ? <p className="ap-hint">No Solo aparece só o cantor. Para ter dupla, banda ou plateia, escolha outro tipo.</p> : <>
        {show ? <p className="ap-hint">Quem canta foi escolhido ao criar o show e vale para todas as músicas.</p> : <>
        <Field label="Quem canta"><select value={config.formation} disabled={locked || stageDirty} onChange={(e) => { const formation = e.target.value as PreviewAutomaticConfig['formation']; change({ formation, secondaryChannelId: null }); if (formation === 'solo') onSecondSinger(null) }}><option value="solo">Cantor solo</option><option value="duo">Dupla ou participação</option></select></Field>
        {config.formation === 'duo' && <Field label="Segundo cantor"><select value={config.secondaryChannelId ?? ''} disabled={locked || stageDirty} onChange={(e) => change({ secondaryChannelId: e.target.value || null })}><option value="">Selecione o cantor</option>{channels.filter((c) => c.id !== p.sourceChannelId && c.name !== p.channelName).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>{channelsError && <small>{channelsError}</small>}</Field>}
        </>}
        {!show && stageDirty && <p className="ap-hint">Salve as mudanças do palco para poder trocar quem canta.</p>}
        {undecided ? <p className="ap-hint">A IA também decide se há banda e plateia. O que ela escolher aparece aqui e você pode mudar.</p> : <>
        <label className="ap-check"><input type="checkbox" checked={config.withBand} disabled={locked} onChange={(e) => change({ withBand: e.target.checked, autoPresentation: undefined })} /> Com banda</label>
        <label className="ap-check"><input type="checkbox" checked={config.audience} disabled={locked} onChange={(e) => change({ audience: e.target.checked, autoPresentation: undefined })} /> Com plateia</label>
        </>}
        </>}
        {idea && <Field label="O que você já tinha em mente (opcional)"><textarea rows={3} maxLength={2500} disabled={locked} value={config.brief} onChange={(e) => change({ brief: e.target.value })} /></Field>}
      </div>
    </Modal>
    <Modal open={dialog === 'advanced'} title="Opções avançadas" onClose={() => setDialog(null)}>
      <div className="ap-shell ap-dialog-form">
        {modelField}
        <p className="ap-hint">Serão criados: cada cantor{config.withBand ? ', banda' : ''}{isFree(config.presentation) ? idea?.places?.length ? `, ${idea.places.length === 1 ? 'um lugar' : `${idea.places.length} lugares`}` : `, até ${MAX_STORY_PLACES} lugares` : tellsStory(config.presentation) ? ', cenário principal da história' : ', microfone, cenário vazio, palco em vários ângulos'}{config.audience ? ', plateia' : ''} e uma imagem por cena. Nos vídeos, quem canta, a banda e o palco de longe saem no ComfyUI; o resto, no Flow.</p>
        {!idea && !manual && reviewChoice}
        {!idea && !manual && <div className="ap-dialog-row"><p>{auto ? 'Para a IA inventar o formato do clipe, crie a ideia primeiro.' : waiting ?? 'Pular a leitura da ideia e criar as imagens direto da música.'}</p><Button secondary disabled={cannotGenerate || auto} onClick={() => { setDialog(null); onStart(config) }}>Criar sem ver a ideia</Button></div>}
      </div>
    </Modal>
  </>
}

function choicesText(c: PreviewAutomaticConfig, undecided = false): string {
  if (undecided) return ['Formato livre, criado pela IA', c.formation === 'duo' ? 'Dupla' : 'Um cantor'].join(' · ')
  if (c.presentation === 'solo') return 'Solo · só o cantor'
  return [PRESENTATIONS[c.presentation].label, c.formation === 'duo' ? 'Dupla' : 'Um cantor', c.withBand ? 'Com banda' : 'Sem banda', c.audience ? 'Com plateia' : 'Sem plateia'].join(' · ')
}
