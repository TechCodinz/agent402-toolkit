"""Pre-pay check of an x402 endpoint in a CrewAI agent.

Usage:
    python main.py https://api.xynaptic.io/v1/crypto-price

The agent runs the x402 pre-pay check tool once and reports the price and
the number of fixes needed. It does NOT pay anything: the check makes one
unpaid request and no payment header is ever sent.

The agent's standing instruction is: do not pay when `fixes > 0`.

LLM: the agent uses whatever model CrewAI is configured for. Set one of the
usual provider keys before running, e.g. ``OPENAI_API_KEY`` (OpenAI) or
``GEMINI_API_KEY`` (Google Gemini, model ``gemini/gemini-2.5-flash``).
If no LLM key is set, the script falls back to running the check tool
directly and printing its JSON, so the check itself can still be verified
without an LLM.
"""

import json
import os
import sys

from tool import X402PrePayCheckTool

LIVE_ENDPOINT = "https://api.xynaptic.io/v1/crypto-price"


def _select_llm():
    """Pick the LLM for the agent, or None for CrewAI's default.

    A Gemini key on its own (no OpenAI key) selects
    ``gemini/gemini-2.5-flash``; otherwise CrewAI's default (OpenAI)
    applies. Returning None leaves the Agent's default untouched.
    """
    if os.environ.get("GEMINI_API_KEY") and not os.environ.get("OPENAI_API_KEY"):
        from crewai import LLM

        return LLM(model="gemini/gemini-2.5-flash")
    return None


def build_checker_agent():
    """Build the x402 pre-pay check agent."""
    from crewai import Agent

    kwargs = {}
    llm = _select_llm()
    if llm is not None:
        kwargs["llm"] = llm
    return Agent(
        role="x402 payment checker",
        goal=(
            "Check an x402 endpoint before any payment is made and report "
            "whether it is safe to pay for it."
        ),
        backstory=(
            "You verify x402 payment endpoints. You never pay for anything "
            "yourself; you only run the pre-pay check and report what it "
            "found. Your rule is absolute: do not pay when fixes > 0."
        ),
        tools=[X402PrePayCheckTool()],
        verbose=True,
        **kwargs,
    )


def run_with_agent(url: str) -> str:
    """Run the check through a CrewAI agent and return its answer."""
    from crewai import Crew, Task

    checker = build_checker_agent()
    task = Task(
        description=(
            f"Run the x402 pre-pay check on {url}. Report the price the "
            "endpoint asks for, the value of `fixes`, and whether it is "
            "safe to pay. If `fixes` is greater than 0, say clearly that "
            "you will NOT pay."
        ),
        expected_output=(
            "The endpoint price, the fixes count, and a clear pay / do-not-pay "
            "recommendation."
        ),
        agent=checker,
    )
    crew = Crew(agents=[checker], tasks=[task])
    return str(crew.kickoff())


def run_tool_only(url: str) -> str:
    """Run the check tool directly (no LLM) and print its JSON."""
    return X402PrePayCheckTool().run(url)


def main() -> int:
    url = sys.argv[1] if len(sys.argv) > 1 else LIVE_ENDPOINT
    if os.environ.get("OPENAI_API_KEY") or os.environ.get("GEMINI_API_KEY"):
        print(run_with_agent(url))
    else:
        print(
            "No LLM key found (OPENAI_API_KEY or GEMINI_API_KEY unset); "
            "running the check tool directly.",
            file=sys.stderr,
        )
        print(run_tool_only(url))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
