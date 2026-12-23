import type { FlowProviderCapabilities } from '../../../../shared/flowVideo'
import type {
  FlowProvider, FlowImageSubmitRequest, FlowImageEditSubmitRequest,
  FlowVideoSubmitRequest, FlowProviderJobResult, FlowRemoteAssetRef,
  FlowDownloadedAssetInfo, FlowJobSubmission,
} from './FlowProvider'

// Closed tool catalog: the built-in MCP never accepts a shell command, arbitrary
// URL, browser cookie, or vendor API key. The same authenticated FlowPilot
// engine performs all operations. No extra process or serialized media payload.
type FlowTools = {
  flow_capabilities: { args: NonNullable<Parameters<FlowProvider['capabilities']>[0]>; result: FlowProviderCapabilities }
  flow_submit_image: { args: FlowImageSubmitRequest; result: FlowJobSubmission }
  flow_submit_image_edit: { args: FlowImageEditSubmitRequest; result: FlowJobSubmission }
  flow_submit_video: { args: FlowVideoSubmitRequest; result: FlowJobSubmission }
  flow_get_job: { args: { externalJobId: string }; result: FlowProviderJobResult }
  flow_download_asset: { args: { assetRef: FlowRemoteAssetRef; destPath: string }; result: FlowDownloadedAssetInfo }
  flow_cancel_job: { args: { externalJobId: string }; result: boolean }
}

export class AtlasFlowMcpProvider implements FlowProvider {
  readonly id = 'atlas_flow'
  readonly kind = 'mcp_local' as const
  readonly label = 'Atlas Flow MCP (local)'
  readonly isMock = false

  private nextRequestId = 0
  constructor(private readonly engine: FlowProvider) {}

  // Direct in-process dispatch is intentional: no loopback hop, no JSON/base64
  // copies of media, and no separate browser/session owner.
  private async call<K extends keyof FlowTools>(name: K, args: FlowTools[K]['args']): Promise<FlowTools[K]['result']> {
    const handlers: { [T in keyof FlowTools]: (input: FlowTools[T]['args']) => Promise<FlowTools[T]['result']> } = {
      flow_capabilities: (input) => this.engine.capabilities(input),
      flow_submit_image: (input) => this.engine.submitImage(input),
      flow_submit_image_edit: (input) => {
        if (!this.engine.submitImageEdit) throw new Error('Edição de imagem indisponível no Flow.')
        return this.engine.submitImageEdit(input)
      },
      flow_submit_video: (input) => this.engine.submitVideo(input),
      flow_get_job: ({ externalJobId }) => this.engine.getJob(externalJobId),
      flow_download_asset: ({ assetRef, destPath }) => this.engine.downloadAsset(assetRef, destPath),
      flow_cancel_job: ({ externalJobId }) => this.engine.cancelJob?.(externalJobId) ?? Promise.resolve(false),
    }
    // MCP local transport: the closed, typed tool request and response stay in
    // memory, while retaining JSON-RPC correlation and structured results.
    const request = { jsonrpc: '2.0' as const, id: ++this.nextRequestId,
      method: 'tools/call' as const, params: { name, arguments: args } }
    const response = { jsonrpc: '2.0' as const, id: request.id,
      result: { structuredContent: await handlers[request.params.name](request.params.arguments) } }
    return response.result.structuredContent
  }

  private labelCapabilities(caps: FlowProviderCapabilities): FlowProviderCapabilities {
    return { ...caps, providerId: this.id, providerKind: this.kind, providerLabel: this.label }
  }

  async capabilities(options: NonNullable<Parameters<FlowProvider['capabilities']>[0]> = {}) {
    return this.labelCapabilities(await this.call('flow_capabilities', options))
  }

  async capabilitiesForDispatch() {
    return this.labelCapabilities(await (this.engine.capabilitiesForDispatch?.() ??
      this.engine.capabilities({ probeMode: 'quick' })))
  }

  invalidateCreditsCache() {
    if (this.engine.invalidateCreditsCache) this.engine.invalidateCreditsCache()
    else this.engine.invalidateCapabilitiesCache?.()
  }

  getCachedCapabilities() {
    const caps = this.engine.getCachedCapabilities?.()
    return caps ? this.labelCapabilities(caps) : null
  }

  invalidateCapabilitiesCache() { this.engine.invalidateCapabilitiesCache?.() }

  async getStatus() {
    const status = await this.engine.getStatus()
    return { ...status, providerId: this.id, kind: this.kind, label: this.label }
  }

  submitImage(req: FlowImageSubmitRequest) { return this.call('flow_submit_image', req) }
  submitImageEdit(req: FlowImageEditSubmitRequest) { return this.call('flow_submit_image_edit', req) }
  submitVideo(req: FlowVideoSubmitRequest) { return this.call('flow_submit_video', req) }
  /** Leitura da lista de pedidos do conector; permite reencontrar um envio cujo recibo se perdeu. */
  get listJobs(): FlowProvider['listJobs'] { return this.engine.listJobs?.bind(this.engine) }
  getJob(externalJobId: string) { return this.call('flow_get_job', { externalJobId }) }
  downloadAsset(assetRef: FlowRemoteAssetRef, destPath: string) { return this.call('flow_download_asset', { assetRef, destPath }) }
  cancelJob(externalJobId: string) { return this.call('flow_cancel_job', { externalJobId }) }
}
