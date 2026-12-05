"""A tiny local server that answers a broken 402.

Run it, then point the example at it:

    python broken_server.py &
    python main.py http://127.0.0.1:8765/broken

The 402 it returns is deliberately malformed (no usable `accepts` entry),
so the pre-pay check reports fixes > 0 and the agent says it will not pay.
Nothing here spends money: the server never asks for a real payment.
"""

from http.server import BaseHTTPRequestHandler, HTTPServer

PORT = 8765


class Broken402Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        body = b'{"error": "payment required, but this 402 is broken"}'
        self.send_response(402)
        # Deliberately wrong: a plain-text body and no PAYMENT-REQUIRED
        # header / accepts list, so the checker must flag fixes.
        self.send_header("Content-Type", "text/plain")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):  # keep the demo output clean
        pass


if __name__ == "__main__":
    print(f"Broken 402 server listening on http://127.0.0.1:{PORT}/broken")
    HTTPServer(("127.0.0.1", PORT), Broken402Handler).serve_forever()
