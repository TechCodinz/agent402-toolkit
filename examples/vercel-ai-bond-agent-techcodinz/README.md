# Vercel AI SDK bond agent — example

A Vercel AI SDK agent buys a job from the Agent402 demo seller with the
real `@agent402-dev/pay-mcp` Bond v2 tools, on a local mainnet fork
(Surfpool). When the seller does not deliver, the agent gets its deposit
plus the seller's bond back; when the seller delivers, the agent verifies
the result against the on-chain output hash, accepts, and pays.

## What it does

Two scenes against one `demo.ts --serve` session:

1. **The seller does not deliver** — job input `no-deliver`. The agent
   quotes, opens the deal (buyer USDC −0.2, the deposit), finds settle
   refused before the deadline, advances the fork clock past
   `deliver_by + grace`, settles, and reports the buyer USDC (+0.7 — the
   deposit plus the seller's 0.5 bond; net +0.5).
2. **The seller delivers** — the agent quotes, opens, calls
   `bond_v2_result` (verified against the on-chain output hash),
   `bond_v2_accept`, and `bond_v2_settle`, and reports the balances
   (buyer net −2.5, the price; seller net +2.5).

The agent itself calls every Bond tool through MCP. The only extra tool
is a harness tool, `advance_fork_clock`, which posts to the demo
seller's `/fork/advance` endpoint — on mainnet that step is a real wait
of about 65 minutes; on the fork the demo moves the clock.

## You need

- Node.js 20 or newer, git
- [Surfpool](https://solana.com/docs/tools/surfpool/toolchain/getting-started)
  (tested with surfpool 1.9.0)
- A Google AI Studio key for the model (`gemini-2.5-flash` by default).
  Any hosted or local model with tool calling works — set `BOND_MODEL`
  to another model id and point the provider at your key. The key is
  only used for this local demo run.

## Run

Three terminals, all from the repository root:

```bash
# 1. the local mainnet fork (leave it running)
surfpool start --network mainnet --no-tui

# 2. the demo seller + MCP config (leave it running; note the config path it prints)
npx tsx packages/pay-mcp/examples/bond-v2-demo/demo.ts --serve

# 3. install this example once, then run the agent (paste the config path from terminal 2)
npm --prefix examples/vercel-ai-bond-agent-techcodinz install
GOOGLE_GENERATIVE_AI_API_KEY=<your key> npm --prefix examples/vercel-ai-bond-agent-techcodinz run agent -- /tmp/bond-v2-demo-XXX/mcp-config.json
```

The agent prints every tool call and result, then its answer for each
scene, with the buyer USDC balance before, after open, and after settle.

## Notes

- **Local fork only.** The demo refuses any RPC that is not on this
  machine, the seller only listens on 127.0.0.1, and both wallets are
  throwaway keys in a temp folder that the demo deletes when `--serve`
  stops. No mainnet mode, no wallet with real funds, no key files
  committed.
- **Purchase confirmation.** Opening a deal asks for confirmation
  through MCP elicitation (a form), which most framework MCP clients
  cannot show. For this local fork only, the agent adds
  `X402_BOND_CONFIRM_ABOVE_USD=3` to the MCP server env (as the demo
  README allows), so the 2.5 USDC demo purchase does not need it. Every
  other env value from the demo's printed config is passed through
  unchanged.
- **No payment code touched.** This example only adds
  `examples/vercel-ai-bond-agent-techcodinz/`; it does not change any payment code,
  rules, limits, keys, wallets, or signing.

## Versions used

- Vercel AI SDK `ai` 5.0.296, `@ai-sdk/google` 2.0.115,
  `@ai-sdk/mcp` 2.0.110, `@modelcontextprotocol/sdk` 1.32.2, `zod` 4.6.7
  (all pinned in `package.json`)
- Model: `gemini-2.5-flash` by default (Google AI Studio, free tier;
  override with `BOND_MODEL`). The PR that submits this example pastes
  the full run output and names the model actually used.
- `tsx` 4.23.15 (from the repository root devDependencies)
- Node.js 24.22.1, surfpool 1.9.0, demo run on a local mainnet fork
