"""A local stand-in for the Gemini and OpenAI web services."""

import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

MODELS = ["gemini-3.6-flash", "gemini-3.8-flash", "gemini-3.8-flash-lite", "gemini-3.9-flash-preview-tts",
          "gemini-3.1-pro-preview", "gemini-9-flash-image"]


def answer(text: str, finish: str = "STOP"):
    return 200, {"candidates": [{"content": {"role": "model", "parts": [{"text": text}]}, "finishReason": finish}]}


def failure(status: int, reason: str = "", message: str = "failed", delay: str = ""):
    details = [{"reason": reason}] if reason else []
    if delay:
        details.append({"@type": "type.googleapis.com/google.rpc.RetryInfo", "retryDelay": delay})
    return status, {"error": {"code": status, "message": message, "status": "ERROR", "details": details}}


class FakeAI:
    """`script` holds the replies for generate calls, in order. The last one repeats."""

    def __init__(self, *script, models_reply=None):
        self.script = list(script) or [answer("AI TEXT")]
        self.models_reply = models_reply
        self.requests: list[dict] = []
        fake = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def reply(self, status, body, headers=()):
                data = json.dumps(body).encode()
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                for name, value in headers:
                    self.send_header(name, value)
                self.end_headers()
                self.wfile.write(data)

            def do_GET(self):
                if fake.models_reply:
                    return self.reply(*fake.models_reply)
                if self.path.startswith("/openai/"):
                    return self.reply(200, {"object": "list", "data": [
                        {"id": m, "object": "model", "created": 0, "owned_by": "x"} for m in ("gpt-6-luna", "whisper-1")]})
                self.reply(200, {"models": [{"name": f"models/{m}", "supportedGenerationMethods": ["generateContent"]} for m in MODELS]})

            def do_POST(self):
                body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
                fake.requests.append({"path": self.path, "body": json.loads(body) if body[:1] == b"{" else body})
                status, reply = fake.script.pop(0) if len(fake.script) > 1 else fake.script[0]
                if self.path.startswith("/openai/") and status == 200:
                    candidate = reply["candidates"][0]
                    reply = {"id": "1", "object": "chat.completion", "created": 0, "model": "m", "choices": [{
                        "index": 0, "finish_reason": {"STOP": "stop", "MAX_TOKENS": "length"}[candidate["finishReason"]],
                        "message": {"role": "assistant", "content": candidate["content"]["parts"][0]["text"]}}]}
                self.reply(status, reply)

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.server.server_port}"

    def __enter__(self):
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        return self

    def __exit__(self, *_):
        self.server.shutdown()
        self.server.server_close()
