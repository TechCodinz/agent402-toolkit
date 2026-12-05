# CrewAI pre-pay check of an x402 endpoint

A CrewAI agent that checks an [x402](https://www.x402.org/) payment endpoint
**before** paying for it. The agent runs the
`@agent402-dev/pay-server` checker once and reports the price and how many
fixes the endpoint needs. Its standing rule is: **do not pay when
`fixes > 0`**.

**Nothing is paid by this example.** The check makes one unpaid request to
the endpoint; no payment header is sent, nothing is signed, and no wallet,
key, RPC endpoint, or paid API key is needed to run the check itself. The
only key you need is an LLM key for CrewAI itself.

## Install

Requires Python 3.10+ and Node 18+ (for `npx`).

```bash
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

Set an LLM key for CrewAI (pick one):

```bash
export OPENAI_API_KEY="..."        # OpenAI (default model)
# or
export GEMINI_API_KEY="..."        # Google Gemini (model gemini/gemini-2.5-flash)
```

## Run

Check a live x402 endpoint (default is the Xynaptic crypto-price API):

```bash
python main.py https://api.xynaptic.io/v1/crypto-price
```

The agent prints the price the endpoint asks for, the `fixes` count, and a
clear pay / do-not-pay recommendation. For the default endpoint you should
see a price of 0.02 USDC and `fixes: 0`.

## Try the "will not pay" path

A tiny local server answers a deliberately broken 402 (no usable payment
details), so you can see the agent refuse to pay without spending anything:

```bash
python broken_server.py &
python main.py http://127.0.0.1:8765/broken
```

The agent reports `fixes: 1` and says it will not pay.

## What the tool returns

`tool.py` defines `X402PrePayCheckTool`, a CrewAI custom tool. It runs:

```bash
npx -y @agent402-dev/pay-server check <url> --json
```

and returns the checker's JSON to the agent, including:

- `fixes` — how many things the endpoint must fix (0 = clean)
- `findings` — one entry per check (`ok`, `note`, or `fix`), including the
  accepted prices (network, token, amount)
- `signedOrPaid` — always `false` here; the check never signs or pays

## Safety rules

- **Non-https URLs are refused before any check runs** — the tool never
  starts the checker for them. The one exception is plain `http` to a
  loopback address (`127.0.0.1` / `::1` / `localhost`), allowed only so the
  bundled local demo server can be checked; loopback traffic never leaves
  your machine.
- **One request, no payment.** The check sends a single unpaid request.
  No payment header is attached, nothing is signed, and no wallet or key
  is read.

## Files

- `main.py` — the CrewAI agent and its "do not pay when `fixes > 0`"
  instructions. Without an LLM key it runs the check tool directly and
  prints the JSON, so the check itself is still verifiable.
- `tool.py` — the `X402PrePayCheckTool` custom tool.
- `broken_server.py` — ~20-line local server answering a broken 402.
- `requirements.txt` — pinned dependencies.
