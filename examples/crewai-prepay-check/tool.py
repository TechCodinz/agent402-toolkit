"""CrewAI custom tool: pre-pay check of an x402 endpoint.

Runs ``npx -y @agent402-dev/pay-server check <url> --json`` and returns the
checker's JSON to the agent. One request to the endpoint, no payment header,
nothing signed, nothing paid, no key read.

Safety rules enforced here, before the checker ever runs:
- Only https URLs are accepted, with one narrow exception: plain http to a
  loopback address (127.0.0.1 / ::1 / localhost) is allowed so the bundled
  local demo server can be checked. Loopback traffic never leaves the
  machine, so no payment data crosses an insecure network. Every other
  non-https URL is refused outright.
"""

import json
import shutil
import subprocess
from urllib.parse import urlparse

from crewai.tools import BaseTool
from pydantic import BaseModel, Field


class PrePayCheckInput(BaseModel):
    """Input schema for the pre-pay check tool."""

    url: str = Field(..., description="The https URL of the x402 endpoint to check.")


class X402PrePayCheckTool(BaseTool):
    name: str = "x402_pre_pay_check"
    description: str = (
        "Check an x402 payment endpoint BEFORE paying for it. "
        "Input is the endpoint URL (https only). "
        "Returns the pay-server check JSON with fields `fixes`, `findings`, "
        "and the accepted prices. The check makes ONE unpaid request and "
        "pays nothing. Do NOT pay when `fixes` is greater than 0."
    )
    args_schema: type[BaseModel] = PrePayCheckInput

    def _run(self, url: str) -> str:
        parsed = urlparse(url)
        host = (parsed.hostname or "").lower()
        is_loopback = host in ("127.0.0.1", "::1", "localhost")
        if parsed.scheme == "http" and is_loopback:
            pass  # local demo server only; loopback never leaves the machine
        elif parsed.scheme != "https" or not parsed.netloc:
            return json.dumps(
                {
                    "error": "refused: only https URLs are accepted",
                    "url": url,
                    "fixes": None,
                    "findings": [],
                }
            )
        npx = shutil.which("npx")
        if npx is None:
            return json.dumps(
                {"error": "npx not found; Node 18+ is required", "url": url}
            )
        proc = subprocess.run(
            [npx, "-y", "@agent402-dev/pay-server", "check", url, "--json"],
            capture_output=True,
            text=True,
            timeout=120,
        )
        try:
            result = json.loads(proc.stdout)
        except json.JSONDecodeError:
            return json.dumps(
                {
                    "error": "checker output was not JSON",
                    "url": url,
                    "stdout": proc.stdout[:500],
                    "stderr": proc.stderr[:500],
                }
            )
        result.setdefault("url", url)
        return json.dumps(result)
