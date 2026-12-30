import {
  attachBrokerStdioProxy,
  redirectConsoleToStderr,
  runBrokerCliCallLite,
} from './stdioProxy'

const argv = process.argv
const brokerUrl = process.env.ATLAS_BROKER_URL?.trim() || ''
const brokerToken = process.env.ATLAS_BROKER_TOKEN?.trim() || ''
const hasBrokerConnection = Boolean(brokerUrl && brokerToken)

async function loadAndRunFullRuntime(): Promise<void> {
  const runtimeUrl = new URL('./atlas-ai-studio-mcp-runtime.mjs', import.meta.url).href
  const runtime = (await import(runtimeUrl)) as {
    runAtlasMcpRuntime: (args: string[]) => Promise<void>
  }
  await runtime.runAtlasMcpRuntime(argv)
}

if (argv.includes('--stdio') && hasBrokerConnection) {
  redirectConsoleToStderr()
  attachBrokerStdioProxy({
    brokerUrl,
    brokerToken,
    onEofDrained: () => process.exit(0),
    onBrokenPipe: () => process.exit(0),
  })
  process.on('SIGTERM', () => process.exit(0))
  process.on('SIGINT', () => process.exit(0))
} else if ((argv.includes('--call') || argv.includes('--list-tools')) && hasBrokerConnection) {
  redirectConsoleToStderr()
  void runBrokerCliCallLite(argv, brokerUrl, brokerToken).catch((err) => {
    process.stderr.write(
      `[atlas-mcp-cli-fatal] ${err instanceof Error ? err.stack || err.message : String(err)}\n`,
    )
    process.exit(1)
  })
} else {
  void loadAndRunFullRuntime().catch((err) => {
    const tag = argv.includes('--broker-daemon')
      ? '[atlas-broker-fatal]'
      : argv.includes('--stdio')
        ? '[atlas-mcp-fatal]'
        : '[atlas-mcp-cli-fatal]'
    process.stderr.write(
      `${tag} ${err instanceof Error ? err.stack || err.message : String(err)}\n`,
    )
    process.exit(1)
  })
}
