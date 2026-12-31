"""The backend as the app runs it: a separate process that speaks JSON."""

import json
import os
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from tests import samples  # noqa: E402
from tests.fake_ai import FakeAI, failure  # noqa: E402

# Set MARKITDOWN_BACKEND to test the packaged executable instead of the source.
BACKEND = [os.environ["MARKITDOWN_BACKEND"]] if os.environ.get("MARKITDOWN_BACKEND") else [sys.executable, os.path.join(ROOT, "main.py")]


class Process(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.dir = folder.name

    def run_backend(self, request, **env):
        done = subprocess.run(BACKEND, input=json.dumps(request).encode(), capture_output=True, env={**os.environ, **env}, timeout=90)
        messages = [json.loads(line) for line in done.stdout.decode("utf-8").splitlines()]
        self.assertEqual(sum(m["type"] in ("result", "error") for m in messages), 1, done.stderr.decode())
        self.stderr = done.stderr.decode("utf-8", "replace")
        return messages[-1]

    def request(self, name, **options):
        self.output = os.path.join(self.dir, "out.md")
        return {"action": "convert", "path": os.path.join(self.dir, name), "output": self.output, "workDir": self.dir, **options}

    def test_local_conversion_writes_utf8(self):
        samples.docx(os.path.join(self.dir, "বাংলা.docx"))
        reply = self.run_backend(self.request("বাংলা.docx", mode="local"))
        self.assertEqual((reply["type"], reply["engine"]), ("result", "local"))
        with open(self.output, encoding="utf-8") as handle:
            self.assertIn(samples.BANGLA, handle.read())

    def test_error_reply(self):
        samples.write(os.path.join(self.dir, "bad.pdf"), "nope")
        self.assertEqual(self.run_backend(self.request("bad.pdf"))["code"], "CORRUPT")
        self.assertFalse(os.path.exists(self.output))

    def test_ai_conversion_and_secret_handling(self):
        samples.write(os.path.join(self.dir, "a.png"), samples.png())
        with FakeAI() as fake:
            reply = self.run_backend(self.request("a.png", apiKey="AIzaSecretValue"), GOOGLE_GEMINI_BASE_URL=fake.url)
            self.assertEqual((reply["engine"], reply["model"]), ("ai", "gemini-3.8-flash"))
        with FakeAI(models_reply=failure(400, "API_KEY_INVALID", "API key not valid")) as fake:
            reply = self.run_backend({"action": "check-key", "apiKey": "AIzaSecretValue"}, GOOGLE_GEMINI_BASE_URL=fake.url)
        self.assertEqual(reply["code"], "BAD_KEY")
        self.assertNotIn("AIzaSecretValue", self.stderr + json.dumps(reply))

    def test_key_in_environment_is_not_used(self):
        samples.write(os.path.join(self.dir, "a.png"), samples.png())
        reply = self.run_backend(self.request("a.png"), OPENAI_API_KEY="sk-env", GEMINI_API_KEY="AIzaEnv")
        self.assertEqual(reply["code"], "NEEDS_AI")


if __name__ == "__main__":
    unittest.main()
