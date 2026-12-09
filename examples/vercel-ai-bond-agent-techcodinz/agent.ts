// Vercel AI SDK agent for the Agent402 Bond v2 demo (local mainnet fork only).
//
// The agent itself calls the real @agent402-dev/pay-mcp Bond v2 tools
// (bond_v2_quote, bond_v2_start, bond_v2_result, bond_v2_accept,
// bond_v2_settle, wallet_status) over MCP, against the demo seller that
// `demo.ts --serve` runs. Two scenes, one --serve session:
//   1. no-deliver: job input contains "no-deliver", the seller breaks its
//      promise; the agent advances the fork clock past deliver_by + grace
//      and settles, getting its 0.2 USDC deposit plus the 0.5 USDC seller
//      bond back (buyer -0.2 at open, +0.7 at settle, net +0.5).
//   2. delivered: the seller delivers; the agent verifies the result
//      against the on-chain output hash, accepts, settles, and reports the
//      balances (buyer net -2.5, seller net +2.5).
//
// Run it (three terminals, from the repository root):
//   1. surfpool start --network mainnet --no-tui
//   2. npx tsx packages/pay-mcp/examples/bond-v2-demo/demo.ts --serve
//      (note the MCP config path it prints, e.g. /tmp/bond-v2-demo-XXX/mcp-config.json)
//   3. GOOGLE_GENERATIVE_AI_API_KEY=<your key> npm --prefix examples/vercel-ai-bond-agent-techcodinz run agent -- <mcp-config-path>
//
// No mainnet mode, no wallet with real funds, no key files committed: the
// MCP config points at a throwaway buyer key in a temp folder that the
// demo deletes when --serve stops. The demo seller only listens on
// 127.0.0.1 and the fork refuses any non-local RPC.
import { readFileSync } from 'node:fs';
import { experimental_createMCPClient } from '@ai-sdk/mcp';
import { generateText, jsonSchema, stepCountIs, tool } from 'ai';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { z } from 'zod';

const SELLER = process.env.BOND_SELLER_URL ?? 'http://127.0.0.1:8791';
const MODEL = process.env.BOND_MODEL ?? 'gemini-2.5-flash';

const apiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY ?? process.env.GEMINI_API_KEY;
if (!apiKey) {
  console.error(
    'Set GOOGLE_GENERATIVE_AI_API_KEY (or GEMINI_API_KEY) to a Google AI Studio key first.\n' +
      'Any hosted or local model with tool calling works; this example defaults to gemini-2.5-flash\n' +
      '(override with BOND_MODEL). The key is only used for this local demo run.',
  );
  process.exit(2);
}

const configPath = process.argv[2];
if (!configPath) {
  console.error(
    'Usage: npm run agent -- <mcp-config-path>\n' +
      'The path is printed by `demo.ts --serve` (…/mcp-config.json in a temp folder).',
  );
  process.exit(2);
}

const config = JSON.parse(readFileSync(configPath, 'utf8')) as {
  mcpServers: { 'agent402-pay': { command: string; args: string[]; env: Record<string, string> } };
};
const server = config.mcpServers['agent402-pay'];
if (!server) throw new Error('mcp-config.json has no agent402-pay server entry');

// @ai-sdk/mcp ships HTTP/SSE transports only, so the stdio server the demo
// prints is connected with the MCP TypeScript SDK's StdioClientTransport,
// which implements the same start/send/close/onmessage transport shape.
const mcpClient = await experimental_createMCPClient({
  transport: new StdioClientTransport({
    command: server.command,
    args: server.args,
    env: { ...server.env, X402_BOND_CONFIRM_ABOVE_USD: '3' }, // local fork only: most framework MCP clients cannot show the purchase-confirmation form (elicitation); the demo README allows this so the 2.5 USDC demo purchase does not need it. Every other env value is passed through unchanged.
    stderr: 'pipe',
  }),
});

const mcpTools = await mcpClient.tools();

// @ai-sdk/mcp 2.0.110 ships MCP tools whose inputSchema is a bare
// `{ jsonSchema }` object, which ai 5.0.296's generateText rejects at
// validation time ("Invalid input ... value is not a function"): every MCP
// call then returns an error-text result, the model never sees a real
// balance or deal address, and it ends up inventing one. The MCP tools
// themselves work fine when called directly. So re-wrap the tools the
// scenes need as static tools with jsonSchema() validators, delegating
// execution to the MCP client's own execute and unwrapping the MCP
// content envelope to plain text for the model.
// Bond v2 tools that move money or change deal state on chain:
// bond_v2_start opens a deal (locks the buyer deposit + seller bond),
// bond_v2_accept pays the price balance, bond_v2_settle claims/closes.
// bond_v2_quote, bond_v2_result and wallet_status only read, and
// advance_fork_clock only moves the local fork clock, so none of them
// counts here. Set inside wrapMcpTool when one of the three returns a
// successful (non-refusal) result; runScene refuses to replay the scene
// once it is set, because a replay would open and pay for a second deal
// while the first is still open or paid.
const STATE_CHANGING_TOOLS = new Set(['bond_v2_start', 'bond_v2_accept', 'bond_v2_settle']);
// Results that prove nothing changed on chain: the tool refused before
// signing, the user declined / confirmation was never given, or the
// transaction failed to send. Anything else — including 'unknown', where
// the transaction may still land — is treated as a state change, so a
// later model error never replays the scene.
const NON_STATE_CHANGING_RESULTS = new Set([
  'refused',
  'failed',
  'confirmation_required',
  'declined_by_user',
]);
let stateChangingToolRan = false;

function wrapMcpTool(name: string) {
  const t: any = mcpTools[name];
  if (!t) throw new Error(`MCP server has no tool ${name}`);
  return tool({
    description: t.description,
    inputSchema: jsonSchema(t.inputSchema.jsonSchema),
    execute: async (input: any, options: any) => {
      const res = await t.execute(input, {
        toolCallId: options.toolCallId,
        messages: options.messages,
      });
      const first = res?.content?.[0];
      const text = first?.type === 'text' ? first.text : JSON.stringify(res);
      if (STATE_CHANGING_TOOLS.has(name)) {
        let changed = true;
        try {
          const parsed = JSON.parse(text);
          if (
            typeof parsed?.result === 'string' &&
            NON_STATE_CHANGING_RESULTS.has(parsed.result)
          ) {
            changed = false;
          }
        } catch {
          // Unparseable result: assume the tool may have changed state.
        }
        if (changed) stateChangingToolRan = true;
      }
      return text;
    },
  });
}

const bondTools = {
  wallet_status: wrapMcpTool('wallet_status'),
  bond_v2_quote: wrapMcpTool('bond_v2_quote'),
  bond_v2_start: wrapMcpTool('bond_v2_start'),
  bond_v2_result: wrapMcpTool('bond_v2_result'),
  bond_v2_accept: wrapMcpTool('bond_v2_accept'),
  bond_v2_settle: wrapMcpTool('bond_v2_settle'),
};

// Harness tool (not a Bond tool): the fork clock does not move by itself.
// On mainnet this step is a real wait of about 65 minutes; on the fork the
// demo seller moves the clock past deliver_by + grace for one deal.
const advanceForkClock = tool({
  description:
    'Move the local fork clock past deliver_by + grace for one open deal, ' +
    'so bond_v2_settle can decide it. Local demo seller only; pass the deal ' +
    'address returned by bond_v2_start.',
  inputSchema: z.object({
    deal: z.string().describe('Deal account address (base58) from bond_v2_start'),
  }),
  execute: async ({ deal }) => {
    const res = await fetch(`${SELLER}/fork/advance`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ deal }),
    });
    return await res.text();
  },
});

const google = createGoogleGenerativeAI({ apiKey });

const system = `You are a buyer agent using the Agent402 Bond v2 tools over MCP.
The demo seller is at ${SELLER}. Its terms (from bond_v2_quote): price 2.5 USDC,
seller bond 0.5 USDC, buyer deposit 0.2 USDC, delivery within 300 seconds, then a
1 hour grace period. This is a LOCAL mainnet fork: no real funds, throwaway wallets.
Rules: follow the numbered steps in the task in order, one step at a time, and do
not repeat a step that already succeeded. Call wallet_status exactly twice per
scene — once at the start and once at the end — and never call the same tool twice
in a row with the same input. Call bond_v2_quote before opening any deal; never
sign or pay anything outside the bond_v2_* tools; report the buyer USDC balance
with the exact numbers the tools return.`;

// Free-tier Gemini regularly answers 503 (overloaded) or 429 (rate limit)
// mid-run; a spike must not kill the whole example. A scene may be
// retried from scratch up to 3 times ONLY while no state-changing tool
// (bond_v2_start, bond_v2_accept, bond_v2_settle) has succeeded: once one
// has, a deal is open or paid, and replaying the scene from the beginning
// would open and pay for a second deal while the first is still open or
// paid. In that case the run stops with an error telling the operator to
// check the deal before resuming by hand.
async function runScene(title: string, task: string) {
  console.log(`\n===== ${title} =====`);
  stateChangingToolRan = false;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      return await runSceneOnce(title, task);
    } catch (e: any) {
      if (stateChangingToolRan) {
        console.error(
          `[no-retry] ${title}: a state-changing Bond tool (bond_v2_start, bond_v2_accept or bond_v2_settle) ` +
            'already succeeded in this scene, so the scene will NOT be replayed from scratch — ' +
            'replaying would open and pay for a second deal while the first is still open or paid. ' +
            'Check the deal id and its on-chain state (bond_v2_job_status / wallet_status) before resuming by hand. ' +
            `Model error was: ${e?.message ?? e}`,
        );
        throw new Error(
          `${title}: not retrying after a model error because a state-changing Bond tool already ran; ` +
            'check the existing deal before resuming — do not replay this scene from scratch.',
        );
      }
      const status = e?.lastError?.statusCode ?? e?.statusCode;
      const retryable = status === 503 || status === 429;
      if (!retryable || attempt === 3) throw e;
      console.log(
        `[retry] ${title}: model overloaded (HTTP ${status}), waiting 60s before attempt ${attempt + 1}/3...`,
      );
      await new Promise((r) => setTimeout(r, 60_000));
    }
  }
}

async function runSceneOnce(title: string, task: string) {
  const { text, steps } = await generateText({
    model: google(MODEL),
    tools: { ...bondTools, advance_fork_clock: advanceForkClock },
    stopWhen: stepCountIs(25),
    system,
    prompt: task,
  });
  for (const [i, step] of steps.entries()) {
    for (const call of step.toolCalls ?? []) {
      console.log(`[step ${i + 1}] tool call: ${call.toolName} ${JSON.stringify(call.input)}`);
    }
    // A result can appear in more than one bucket (toolResults plus the
    // static/dynamic one); dedupe by tool call id so each result prints once.
    const seen = new Set<string>();
    for (const result of [...(step.toolResults ?? []), ...(step.dynamicToolResults ?? []), ...(step.staticToolResults ?? [])]) {
      const id = (result as any).toolCallId as string;
      if (id && seen.has(id)) continue;
      if (id) seen.add(id);
      const out =
        typeof result.output === 'string' ? result.output : JSON.stringify(result.output);
      console.log(`[step ${i + 1}] tool result: ${result.toolName} -> ${out}`);
    }
  }
  console.log(`\n--- ${title} — agent answer ---\n${text}`);
}

try {
  await runScene(
    'Scene 1: the seller does not deliver',
    'Buy the demo job with job input "no-deliver" (the seller will break its promise). ' +
      'Steps: 1) wallet_status and report the buyer USDC balance. ' +
      '2) bond_v2_quote with url "' +
      SELLER +
      '". ' +
      '3) bond_v2_start with url "' +
      SELLER +
      '" and input "no-deliver"; report the deal address. ' +
      '4) wallet_status again and report the buyer USDC balance (expected: 0.2 less than before). ' +
      '5) bond_v2_settle on the deal now — expect it to be refused, and report that. ' +
      '6) advance_fork_clock with the deal address to move the fork clock past deliver_by + grace. ' +
      '7) bond_v2_settle on the deal; report the result. ' +
      '8) wallet_status and report the final buyer USDC balance (expected: 0.7 more than after step 4 — ' +
      'the 0.2 deposit plus the 0.5 seller bond — net +0.5 for the buyer). ' +
      'End with a short summary of the buyer USDC before, after open, and after settle.',
  );

  await runScene(
    'Scene 2: the seller delivers',
    'Buy the demo job with job input "please echo this job" (the seller will deliver). ' +
      'Steps: 1) wallet_status and report the buyer USDC balance. ' +
      '2) bond_v2_quote with url "' +
      SELLER +
      '". ' +
      '3) bond_v2_start with url "' +
      SELLER +
      '" and input "please echo this job"; report the deal address. ' +
      '4) bond_v2_result with url "' +
      SELLER +
      '" and the deal; report whether the result is verified and the work returned. ' +
      '5) bond_v2_accept with url "' +
      SELLER +
      '" and the deal; report the balance paid. ' +
      '6) bond_v2_settle on the deal to claim and close it. ' +
      '7) wallet_status and report the final buyer USDC balance (expected: 2.5 less than at the start of ' +
      'this scene — the price — and the seller 2.5 more). ' +
      'End with a short summary of the buyer USDC before and after.',
  );
} finally {
  await mcpClient.close();
}
