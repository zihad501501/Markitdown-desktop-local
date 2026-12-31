"""Conversions that never use the internet."""

import gzip
import os
import sys
import tarfile
import tempfile
import unittest
import zipfile

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from backend import checks, convert, legacy, tables  # noqa: E402
from backend.errors import AppError  # noqa: E402
from tests import samples  # noqa: E402


class LocalCase(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.dir = folder.name

    def path(self, name):
        return os.path.join(self.dir, name)

    def convert(self, name, **options):
        self.job = convert.Job(work_dir=self.dir, mode=options.pop("mode", "local"), **options)
        return convert.tidy(convert.convert_file(self.job, self.path(name)))

    def assertFails(self, code, name, **options):
        with self.assertRaises(AppError) as caught:
            self.convert(name, **options)
        self.assertEqual(caught.exception.code, code, caught.exception.message)
        return caught.exception.message


class Documents(LocalCase):
    def test_docx_keeps_structure(self):
        samples.docx(self.path("a.docx"))
        text = self.convert("a.docx")
        for expected in ("# Main title", "## Second level", samples.BANGLA, "1. first", "2. second",
                         "[Example site](https://example.com/)", "| Name | Qty |", "| Apple | 3 |"):
            self.assertIn(expected, text)

    def test_embedded_picture_is_noted_or_kept(self):
        samples.docx(self.path("a.docx"), picture=True)
        self.assertIn("*[Image: Company logo]*", self.convert("a.docx"))
        self.assertTrue(self.job.warnings)
        self.assertIn("](data:image/png;base64,", self.convert("a.docx", keep_images=True))

    def test_pptx(self):
        samples.pptx(self.path("a.pptx"))
        text = self.convert("a.pptx")
        self.assertIn("# Slide title", text)
        self.assertIn(samples.BANGLA, text)
        self.assertNotIn("data:image", text)

    def test_xlsx_table_is_intact(self):
        samples.xlsx(self.path("a.xlsx"))
        text = self.convert("a.xlsx")
        self.assertIn("| [A\\|B](https://example.com/) |  | 2 | 25% | 2026-01-31 |", text)
        self.assertIn(f"| {samples.BANGLA} | two<br>lines |  | 1.5 | =1+1 |", text)
        self.assertNotIn("NaN", text)
        self.assertIn("formula", " ".join(self.job.warnings))

    def test_pdf_text_and_batches(self):
        samples.pdf(self.path("a.pdf"), [f"Page number {i}" for i in range(1, 61)])
        text = self.convert("a.pdf")
        self.assertLess(text.index("Page number 1"), text.index("Page number 26"))
        self.assertIn("Page number 60", text)

    def test_epub(self):
        with zipfile.ZipFile(self.path("a.epub"), "w") as z:
            z.writestr("mimetype", "application/epub+zip")
            z.writestr("META-INF/container.xml", '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="c.opf"/></rootfiles></container>')
            z.writestr("c.opf", '<package xmlns="http://www.idpf.org/2007/opf"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Book</dc:title></metadata><manifest><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="a"/></spine></package>')
            z.writestr("a.xhtml", "<html><body><h1>Chapter</h1></body></html>")
        self.assertIn("# Chapter", self.convert("a.epub"))

    @unittest.skipUnless(legacy._office_installed("Word.Application") or legacy._libreoffice(), "no office suite")
    def test_rtf_through_office(self):
        samples.write(self.path("a.rtf"), r"{\rtf1\ansi Hello from {\b RTF}\par}")
        self.assertIn("Hello from **RTF**", self.convert("a.rtf"))


class Text(LocalCase):
    def test_bangla_text_encodings(self):
        for encoding in ("utf-8", "utf-8-sig", "utf-16"):
            samples.write(self.path("a.txt"), (samples.BANGLA + "\r\nদুই\r\n").encode(encoding))
            self.assertEqual(self.convert("a.txt"), samples.BANGLA + "\nদুই\n", encoding)

    def test_large_bangla_text_is_not_damaged(self):
        content = (samples.BANGLA + "\n") * 100_000
        samples.write(self.path("a.txt"), content)
        self.assertEqual(self.convert("a.txt"), content)

    def test_unusual_file_names(self):
        for name in ("বাংলা ফাইল.txt", "a & b (1) %PATH% 'q' #é.txt"):
            samples.write(self.path(name), "ok")
            self.assertEqual(self.convert(name), "ok\n")

    def test_csv(self):
        samples.write(self.path("a.csv"), 'নাম;note\n"a|b";"x\ny"\n')
        self.assertEqual(self.convert("a.csv"), "| নাম | note |\n| --- | --- |\n| a\\|b | x<br>y |\n")

    def test_html_and_code(self):
        samples.write(self.path("a.html"), f'<h1>{samples.BANGLA}</h1><ul><li>x</li></ul><a href="https://e.com/">l</a><script>bad()</script>')
        text = self.convert("a.html")
        self.assertIn(f"# {samples.BANGLA}", text)
        self.assertIn("[l](https://e.com/)", text)
        self.assertNotIn("bad()", text)
        samples.write(self.path("a.json"), '{"a": 1}')
        self.assertEqual(self.convert("a.json"), '```json\n{"a": 1}\n```\n')
        samples.write(self.path("a.xml"), "<a><b>1</b></a>")
        self.assertIn("```xml", self.convert("a.xml"))


class Problems(LocalCase):
    def test_unusable_files(self):
        samples.write(self.path("empty.pdf"), b"")
        samples.write(self.path("bad.pdf"), b"%PDF-1.4 garbage")
        samples.write(self.path("fake.pdf"), "just text")
        samples.write(self.path("bad.docx"), b"PK\x03\x04 broken")
        samples.write(self.path("bad.zip"), b"PK\x03\x04 broken")
        samples.write(self.path("bad.png"), b"\x89PNG\r\n\x1a\n broken")
        samples.write(self.path("a.exe"), b"MZ\x00\x01\x02\xff" * 50)
        samples.pdf(self.path("locked.pdf"), ["secret"], password="pw")
        self.assertFails("EMPTY", "empty.pdf")
        for name in ("bad.pdf", "fake.pdf", "bad.docx", "bad.zip", "bad.png"):
            self.assertFails("CORRUPT", name)
        self.assertFails("UNSUPPORTED", "a.exe")
        self.assertFails("PASSWORD", "locked.pdf")
        self.assertFails("MISSING", "gone.pdf")

    def test_truncated_documents(self):
        samples.docx(self.path("a.docx"))
        samples.xlsx(self.path("a.xlsx"))
        for name in ("a.docx", "a.xlsx"):
            with open(self.path(name), "r+b") as handle:
                handle.truncate(os.path.getsize(self.path(name)) // 2)
            self.assertFails("CORRUPT", name)

    def test_wrong_extension_is_read_by_content(self):
        samples.docx(self.path("a.pdf"))
        self.assertIn("# Main title", self.convert("a.pdf"))
        self.assertIn("contains DOCX", self.job.warnings[0])

    @unittest.skipUnless(sys.platform == "win32", "Windows file locking")
    def test_file_locked_by_another_program(self):
        import ctypes
        from ctypes import wintypes

        samples.write(self.path("a.txt"), "x")
        kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel.CreateFileW.restype = wintypes.HANDLE
        handle = kernel.CreateFileW(self.path("a.txt"), 0x80000000, 0, None, 3, 0, None)
        try:
            self.assertFails("LOCKED", "a.txt")
        finally:
            kernel.CloseHandle(wintypes.HANDLE(handle))

    def test_scanned_and_mixed_pdf_without_ai(self):
        samples.scanned_pdf(self.path("scan.pdf"))
        self.assertIn("Local only", self.assertFails("NEEDS_AI", "scan.pdf"))
        self.assertIn("API key", self.assertFails("NEEDS_AI", "scan.pdf", mode="auto"))
        samples.mixed_pdf(self.path("mixed.pdf"), self.dir)
        self.assertIn("Third page", self.convert("mixed.pdf"))
        self.assertIn("Page(s) 2 are scanned", self.job.warnings[0])

    def test_local_mode_never_sends_images_or_audio(self):
        samples.write(self.path("a.png"), samples.png())
        samples.wav(self.path("a.wav"))
        self.assertFails("NEEDS_AI", "a.png")
        self.assertFails("NEEDS_INTERNET", "a.wav")


class Archives(LocalCase):
    def test_zip_lists_what_it_skipped(self):
        samples.docx(self.path("in.docx"))
        with zipfile.ZipFile(self.path("a.zip"), "w") as z:
            z.write(self.path("in.docx"), "docs/in.docx")
            z.writestr("../../evil.txt", "contained")
            z.writestr("broken.pdf", b"nope\x00")
            z.writestr("__MACOSX/._x", b"\x00")
        text = self.convert("a.zip")
        self.assertIn("## File: docs/in.docx", text)
        self.assertIn("contained", text)
        self.assertIn("- broken.pdf: This is not a valid .pdf file", text)
        self.assertFalse(os.path.exists(os.path.join(self.dir, "..", "..", "evil.txt")))
        self.assertEqual(len(self.job.warnings), 1)

    def test_tar_and_gz(self):
        samples.write(self.path("t.txt"), "inside")
        with tarfile.open(self.path("a.tar.gz"), "w:gz") as archive:
            archive.add(self.path("t.txt"), "t.txt")
        self.assertIn("inside", self.convert("a.tar.gz"))
        samples.write(self.path("notes.txt.gz"), gzip.compress(b"alone"))
        self.assertIn("alone", self.convert("notes.txt.gz"))

    def test_unpacked_size_limit(self):
        with zipfile.ZipFile(self.path("bomb.zip"), "w", zipfile.ZIP_DEFLATED) as z:
            z.writestr("a.txt", b"0" * 5_000_000)
        limit, convert.MAX_ARCHIVE_BYTES = convert.MAX_ARCHIVE_BYTES, 1_000_000
        try:
            self.assertFails("TOO_LARGE", "bomb.zip")
        finally:
            convert.MAX_ARCHIVE_BYTES = limit


class Units(unittest.TestCase):
    def test_bangla_spelling_check(self):
        good = "আমি বাংলায় গান গাই। শিক্ষা প্রতিষ্ঠান ও কৃষি মন্ত্রণালয়ের তথ্য"
        self.assertEqual(convert._spelling(good), "good")
        self.assertEqual(convert._spelling("কো" + " ক\u09c7\u09be" * 5), "good")  # split form of one sign
        self.assertEqual(convert._spelling("বাাংলা ললখা"), "broken")
        self.assertEqual(convert._spelling("আিম বাংলায় িশ\x00া"), "broken")
        self.assertEqual(convert._spelling("English"), "none")

    def test_render_trims_empty_edges(self):
        self.assertEqual(tables.render([["", ""], ["", "a", ""], ["", "b"]]), "| a |\n| --- |\n| b |")
        self.assertEqual(tables.render([[""]]), "")

    def test_format_value(self):
        self.assertEqual([tables.format_value(v) for v in (2.0, 0.1 + 0.2, True, None, 10**20)],
                         ["2", "0.3", "TRUE", "", "1" + "0" * 20])

    def test_page_ranges(self):
        self.assertEqual(convert._page_ranges([0, 1, 2, 5]), "1–3, 6")

    def test_extension(self):
        self.assertEqual(checks.extension("a.b.PDF"), "pdf")


if __name__ == "__main__":
    unittest.main()
