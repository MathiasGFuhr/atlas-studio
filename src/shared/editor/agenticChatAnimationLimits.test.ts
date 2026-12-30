import { describe, expect, it } from 'vitest'
import { buildAgenticChatPrompt, type AgenticChatOnDemandContext } from './agenticChatContext'
import { MOTION_RENDER_LIMITS } from '../../main/services/creativeRuntime/MotionCompositionEngine'
import { REMOTION_RENDER_LIMITS } from '../creativeRuntime/remotion'

const context: AgenticChatOnDemandContext = {
  editorProjectId: 'ed', mcpProjectId: 'music', runId: null, projectName: 'Exemplo', aspect: '16:9', fps: 24,
  durationSec: 240, timelineVersion: 1,
}
const base = {
  userText: 'Crie uma abertura animada.', mode: 'execute' as const, autonomyMode: 'autonomous_direction' as const,
  provider: 'claude' as const, scopes: ['edit' as const], historyMessages: [], mcpAttached: true,
  exposedTools: ['execute_creative_code', 'render_remotion_video', 'timeline_apply_patch'], context,
}

describe('animações originais na edição com IA', () => {
  it.each([
    ['chat', undefined],
    ['etapa', { kind: 'segment' as const, startSec: 0, endSec: 30 }],
  ])('%s: orienta 1080p com liberdade criativa no Remotion sem teto artificial de composições', (_nome, stageContext) => {
    const prompt = buildAgenticChatPrompt({ ...base, stageContext })
    expect(prompt).toContain('1920×1080')
    expect(prompt).toContain(`até ${REMOTION_RENDER_LIMITS.maxDurationSec} s`)
    expect(prompt).toContain(`${REMOTION_RENDER_LIMITS.maxMediaBindings}`)
    expect(prompt).not.toMatch(/1280|2–5|2 e 5 s|1–2 chamadas|até duas composições|até quatro composições/)
  })

  it('o renderizador dá tempo para um render em 1080p sem passar do limite do broker', () => {
    expect(MOTION_RENDER_LIMITS.maxRenderTimeoutMs).toBe(240_000)
    expect(MOTION_RENDER_LIMITS.maxFramesDiskBytes).toBe(1024 * 1024 * 1024)
    expect(REMOTION_RENDER_LIMITS.maxDurationSec).toBeGreaterThanOrEqual(600)
    expect(REMOTION_RENDER_LIMITS.maxMediaBindings).toBeGreaterThanOrEqual(100)
  })
})
