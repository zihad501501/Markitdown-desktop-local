"""AI behaviour against a local fake of the Gemini and OpenAI services."""

import base64
import os
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from backend import ai, convert  # noqa: E402
from backend.errors import AppError  # noqa: E402
from tests import samples  # noqa: E402
from tests.fake_ai import MODELS, FakeAI, answer, failure  # noqa: E402

GEMINI_KEY, OPENAI_KEY = "AIzaTest", "sk-test"


class AICase(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.dir = folder.name
        self.waits = []
        patcher = mock.patch("backend.ai.time.sleep", self.waits.append)
        patcher.start()
        self.addCleanup(patcher.stop)

    def path(self, name):
        return os.path.join(self.dir, name)

    def client(self, fake, key=GEMINI_KEY, model="flash", instructions=""):
        with mock.patch.dict(os.environ, GOOGLE_GEMINI_BASE_URL=fake.url, OPENAI_BASE_URL=fake.url + "/openai/v1"):
            return ai.AIClient(key, model, instructions)

    def convert(self, fake, name, mode="auto", **options):
        client = self.client(fake, **options)
        self.job = convert.Job(work_dir=self.dir, mode=mode, client=client)
        self.job.warnings = client.warnings
        return convert.convert_file(self.job, self.path(name))

    def assertFails(self, code, call, *args, **options):
        with self.assertRaises(AppError) as caught:
            call(*args, **options)
        self.assertEqual(caught.exception.code, code, caught.exception.message)


class Conversions(AICase):
    def test_images_of_every_type_become_png(self):
        from PIL import Image

        for kind in ("png", "jpg", "webp", "gif", "bmp"):
            Image.new("RGB", (30, 30), "red").save(self.path(f"a.{kind}"))
            for key in (GEMINI_KEY, OPENAI_KEY):
                with FakeAI() as fake:
                    self.assertEqual(self.convert(fake, f"a.{kind}", key=key), "AI TEXT")
                    self.assertIn("image/png", str(fake.requests[0]["body"]))

    def test_auto_sends_only_scanned_pages(self):
        import pypdfium2 as pdfium

        samples.mixed_pdf(self.path("m.pdf"), self.dir)
        with FakeAI() as fake:
            text = self.convert(fake, "m.pdf")
            self.assertEqual(len(fake.requests), 1)
            part = fake.requests[0]["body"]["contents"][0]["parts"][0]["inlineData"]
        sent = pdfium.PdfDocument(base64.urlsafe_b64decode(part["data"] + "=="))
        self.assertEqual(len(sent), 1)
        sent.close()
        self.assertLess(text.index("First page"), text.index("AI TEXT"))
        self.assertLess(text.index("AI TEXT"), text.index("Third page"))

    def test_misspelled_pages_are_sent_as_pictures(self):
        # The letters stored in such a page are wrong, so the AI must see the page and not its text.
        samples.pdf(self.path("b.pdf"), ["fine page", "broken page"])
        for key in (GEMINI_KEY, OPENAI_KEY):
            with FakeAI() as fake, mock.patch("backend.convert._spelling", lambda t: "broken" if "broken" in t else "none"):
                text = self.convert(fake, "b.pdf", key=key)
                self.assertEqual(len(fake.requests), 1)
                self.assertIn("image/png", str(fake.requests[0]["body"]))
                self.assertNotIn("application/pdf", str(fake.requests[0]["body"]))
                self.assertLess(text.index("fine page"), text.index("AI TEXT"))
                self.assertNotIn("broken page", text)

    def test_auto_keeps_ordinary_documents_local(self):
        samples.docx(self.path("a.docx"), picture=True)
        samples.pdf(self.path("a.pdf"), ["Plain text page"])
        with FakeAI() as fake:
            self.convert(fake, "a.docx")
            self.convert(fake, "a.pdf")
            self.assertEqual(fake.requests, [])

    def test_ai_mode_batches_long_pdf(self):
        samples.scanned_pdf(self.path("s.pdf"), pages=10)
        with FakeAI(answer("one"), answer("two")) as fake:
            self.assertEqual(self.convert(fake, "s.pdf", mode="ai"), "one\n\ntwo")
        with FakeAI() as fake:
            self.convert(fake, "s.pdf", mode="ai", key=OPENAI_KEY)
            self.assertEqual(len(fake.requests), 3)

    def test_ai_mode_describes_pictures_and_applies_instructions(self):
        samples.docx(self.path("a.docx"), picture=True)
        with FakeAI(answer("A red logo"), answer("EDITED")) as fake:
            self.assertEqual(self.convert(fake, "a.docx", mode="ai", instructions="Only tables"), "EDITED")
            self.assertIn("*[Image: A red logo]*", str(fake.requests[1]["body"]))
            self.assertIn("Only tables", str(fake.requests[1]["body"]))

    def test_audio_goes_to_gemini(self):
        samples.wav(self.path("a.wav"))
        with FakeAI() as fake:
            self.assertEqual(self.convert(fake, "a.wav"), "AI TEXT")
            self.assertIn("audio/", str(fake.requests[0]["body"]))


class Failures(AICase):
    def test_retries_then_succeeds(self):
        with FakeAI(failure(503), failure(429, delay="7s"), answer("ok")) as fake:
            self.assertEqual(self.client(fake).generate("p", []), "ok")
        self.assertEqual(self.waits[1], 7)

    def test_gives_up(self):
        with FakeAI(failure(503)) as fake:
            self.assertFails("BUSY", self.client(fake).generate, "p", [])
            self.assertEqual(len(fake.requests), ai.ATTEMPTS)

    def test_readable_errors(self):
        for reply, code in (
            (failure(400, "API_KEY_INVALID", "API key not valid."), "BAD_KEY"), (failure(403), "BAD_KEY"),
            (failure(404), "MODEL"), (failure(429, message="Quota exceeded PerDay", delay="4000s"), "QUOTA"),
            (failure(400, message="bad input"), "AI_FAILED"), (answer("", "SAFETY"), "BLOCKED"),
        ):
            for key in (GEMINI_KEY, OPENAI_KEY):
                if code == "BLOCKED" and key == OPENAI_KEY:
                    continue
                with FakeAI(reply) as fake, self.subTest(code=code, key=key):
                    self.assertFails(code, self.client(fake, key=key).generate, "p", [])

    def test_offline_and_timeout(self):
        with FakeAI() as fake:
            client = self.client(fake, model="gemini-3.8-flash")
        self.assertFails("OFFLINE", client.generate, "p", [])
        self.assertEqual(ai.explain(TimeoutError("x"), "gemini").code, "TIMEOUT")

    def test_truncated_answer_is_reported(self):
        for key in (GEMINI_KEY, OPENAI_KEY):
            with FakeAI(answer("part", "MAX_TOKENS")) as fake:
                client = self.client(fake, key=key)
                self.assertEqual(client.generate("p", []), "part")
                self.assertIn("missing", client.warnings[0])

    def test_key_with_stray_characters(self):
        for key in ("AIza ab", "AIzaক"):
            self.assertFails("BAD_KEY", ai.AIClient, key)


class Models(AICase):
    def test_model_choice(self):
        self.assertEqual(ai.pick_gemini_model(MODELS, "flash"), "gemini-3.8-flash")
        self.assertEqual(ai.pick_gemini_model(["models/gemini-3.9-flash", "gemini-3.10-flash"], "flash"), "gemini-3.10-flash")
        self.assertEqual(ai.pick_gemini_model(MODELS, "pro"), "gemini-3.1-pro-preview")
        self.assertIsNone(ai.pick_gemini_model(["gemini-3-flash-lite"], "flash"))

    def test_check_key(self):
        with FakeAI() as fake:
            found = self.client(fake).check()
            self.assertEqual((found["provider"], found["model"]), ("gemini", "gemini-3.8-flash"))
            self.assertNotIn("gemini-9-flash-image", found["models"])
            self.assertEqual(self.client(fake, key=OPENAI_KEY).check()["models"], ["gpt-6-luna"])
        with FakeAI(models_reply=failure(400, "API_KEY_INVALID", "API key not valid")) as fake:
            self.assertFails("BAD_KEY", self.client(fake).check)

    def test_strip_fence(self):
        self.assertEqual(ai.strip_fence("```markdown\n# A\n```"), "# A")
        two = "```js\na\n```\ntext\n```js\nb\n```"
        self.assertEqual(ai.strip_fence(two), two)


if __name__ == "__main__":
    unittest.main()
