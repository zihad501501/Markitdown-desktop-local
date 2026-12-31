"""Chooses how to convert each file and puts the Markdown together."""

import base64
import bz2
import gzip
import io
import itertools
import lzma
import mimetypes
import os
import re
import shutil
import tarfile
import tempfile
import unicodedata
import zipfile
import zlib
from dataclasses import dataclass, field

from . import ai, checks, legacy, tables
from .errors import AppError

PDF_TEXT_BATCH = 25
PDF_AI_BATCH = 8
PDF_IMAGE_BATCH = 4
MAX_DESCRIBED_IMAGES = 50
MAX_EDIT_CHARS = 300_000
MAX_ARCHIVE_FILES = 500
MAX_ARCHIVE_BYTES = 1024**3
MAX_ARCHIVE_DEPTH = 2
CODE_FENCES = {"json", "xml", "yaml", "yml", "toml", "ini", "log", "py", "js", "ts", "css", "sql", "sh", "ps1", "bat"}

_DATA_IMAGE = re.compile(r'!\[([^\]]*)\]\((data:([^;,)\s]*)[^,)\s]*,([^)\s]*))(?:\s+"[^"]*")?\)')

_INDIC = re.compile(r"[\u0900-\u0DFF]+")
# Vowel signs of Devanagari and Bangla. One at the start of a word, or two together, cannot be real spelling.
_SIGN = "[\u093E-\u094C\u09BE-\u09CC\u09D7]"
_BROKEN_SPELLING = re.compile(f"(?<![\u0900-\u0DFF]){_SIGN}|{_SIGN}{{2}}|[\u0900-\u0DFF][\x00\ufffd]|[\x00\ufffd][\u0900-\u0DFF]")


def _ignore(*_args, **_kwargs):
    return None


@dataclass
class Job:
    work_dir: str
    mode: str = "auto"  # local: never online; auto: AI only where needed; ai: AI for everything it can read
    keep_images: bool = False
    client: ai.AIClient | None = None
    progress: object = _ignore
    warnings: list[str] = field(default_factory=list)
    used_ai: bool = False
    used_local: bool = False
    _markitdown: object = None

    def warn(self, message: str | None):
        if message and message not in self.warnings:
            self.warnings.append(message)

    def ask(self, prompt: str, parts: list, **options) -> str:
        self.used_ai = True
        return self.client.generate(prompt, parts, **options)

    @property
    def markitdown(self):
        if self._markitdown is None:
            from markitdown import MarkItDown

            self._markitdown = MarkItDown()
        return self._markitdown


def no_ai_error(job: Job, what: str) -> AppError:
    if job.mode == "local":
        return AppError("NEEDS_AI", f"{what} needs AI, which is off in Local only mode. Switch to Auto and add an API key.")
    return AppError("NEEDS_AI", f"{what} needs AI. Add a Gemini or OpenAI API key in Settings.")


def _library_convert(job: Job, source, kind: str, charset: str | None = None) -> str:
    """Run MarkItDown on a path or stream, with its errors made readable."""
    from markitdown import FileConversionException, MissingDependencyException, StreamInfo, UnsupportedFormatException

    info = StreamInfo(extension=f".{kind}", charset=charset)
    job.used_local = True
    try:
        if isinstance(source, str):
            with open(source, "rb") as stream:
                return job.markitdown.convert_stream(stream, stream_info=info, keep_data_uris=True).text_content or ""
        return job.markitdown.convert_stream(source, stream_info=info, keep_data_uris=True).text_content or ""
    except MissingDependencyException as err:
        raise AppError("SETUP", "A component is missing. Run: pip install -r python/requirements.txt") from err
    except UnsupportedFormatException as err:
        raise AppError("UNSUPPORTED", f"This .{kind} file is not supported.") from err
    except FileConversionException as err:
        causes = [a.exc_info[1] for a in err.attempts or [] if a.exc_info]
        detail = f": {causes[-1]}" if causes and str(causes[-1]) else ""
        raise AppError("CORRUPT", f"This file could not be read. It may be damaged{detail}"[:400]) from err


def _finish_images(job: Job, markdown: str) -> str:
    """Embedded pictures are kept, described by AI, or replaced by a visible note."""
    if job.keep_images:
        return markdown
    describe = job.mode == "ai" and job.client is not None
    total = len(_DATA_IMAGE.findall(markdown)) if describe else 0
    described = dropped = 0

    def replace(match: re.Match) -> str:
        nonlocal described, dropped
        alt = match[1].strip().replace("\n", " ")
        if describe and described < MAX_DESCRIBED_IMAGES:
            try:
                picture = to_png(base64.b64decode(match[4]))
            except (AppError, ValueError):
                picture = None
            if picture:
                described += 1
                job.progress(f"Reading picture {described} of {total}", described - 1, total)
                text = job.ask(ai.IMAGE_PROMPT, [(picture, "image/png")], use_instructions=False)
                return f"*[Image: {' '.join(text.split())}]*"
        dropped += 1
        return f"*[Image: {alt}]*" if alt else "*[Image]*"

    markdown = _DATA_IMAGE.sub(replace, markdown)
    if dropped:
        job.warn(f"{dropped} picture(s) were replaced by a note. Turn on “Keep pictures” in Settings to embed them.")
    return markdown


def to_png(data: bytes) -> bytes:
    from PIL import Image, ImageOps, UnidentifiedImageError

    try:
        with Image.open(io.BytesIO(data)) as image:
            image = ImageOps.exif_transpose(image)
            if image.mode not in ("RGB", "L"):
                rgba = image.convert("RGBA")
                image = Image.new("RGB", rgba.size, "white")
                image.paste(rgba, mask=rgba.getchannel("A"))
            image.thumbnail((4096, 4096))
            out = io.BytesIO()
            image.save(out, "PNG")
            return out.getvalue()
    except (UnidentifiedImageError, OSError, SyntaxError, ValueError, Image.DecompressionBombError) as err:
        raise AppError("CORRUPT", "This image is damaged or incomplete and cannot be opened.") from err


def _image(job: Job, path: str) -> str:
    with open(path, "rb") as handle:
        picture = to_png(handle.read())
    if job.client is None:
        raise no_ai_error(job, "Reading text in images")
    job.progress("Reading the image with AI")
    return job.ask(ai.OCR_PROMPT, [(picture, "image/png")])


def _spelling(text: str) -> str:
    """Judge the Bangla or other Indic text of a PDF page: "none", "good" or "broken"."""
    text = unicodedata.normalize("NFC", text)
    words = _INDIC.findall(text)
    if sum(map(len, words)) < 5:
        return "none"
    return "broken" if len(_BROKEN_SPELLING.findall(text)) > 0.02 * len(words) else "good"


def _page_ranges(pages: list[int]) -> str:
    runs = []
    for _, group in itertools.groupby(enumerate(pages), lambda pair: pair[1] - pair[0]):
        run = [page + 1 for _, page in group]
        runs.append(str(run[0]) if len(run) == 1 else f"{run[0]}–{run[-1]}")
    return ", ".join(runs)


def _pdf(job: Job, path: str) -> str:
    import pypdfium2 as pdfium

    try:
        document = pdfium.PdfDocument(path)
    except pdfium.PdfiumError as err:
        if "password" in str(err).lower():
            raise AppError("PASSWORD", "This PDF is password-protected. Save a copy without the password, then convert that.") from err
        raise AppError("CORRUPT", "This PDF is damaged or incomplete and cannot be opened.") from err
    try:
        count = len(document)
        if not count:
            raise AppError("CORRUPT", "This PDF has no pages.")
        scanned: set[int] = set()
        indic: dict[int, str] = {}  # pages MarkItDown would misspell, with better text
        broken: set[int] = set()
        for index in range(count):
            if index % 20 == 0:
                job.progress("Checking pages", index, count)
            page = document[index]
            text_page = page.get_textpage()
            text = text_page.get_text_range().replace("\r\n", "\n")
            letters = len("".join(text.split()))
            spelling = _spelling(text)
            if spelling != "none":
                indic[index] = text
            if spelling == "broken":
                broken.add(index)
            if letters < 10 and next(page.get_objects(max_depth=3), None) is not None:
                has_picture = any(o.type == pdfium.raw.FPDF_PAGEOBJ_IMAGE for o in page.get_objects(max_depth=3))
                if has_picture or letters == 0:
                    scanned.add(index)
            text_page.close()
            page.close()

        if job.mode == "ai":
            by_ai = set(range(count))
        elif job.client is not None:
            by_ai = scanned | broken
        else:
            by_ai = set()
            if len(scanned) == count:
                raise no_ai_error(job, "This PDF is scanned, so it holds pictures instead of text. Reading it")
            if scanned:
                job.warn(f"Page(s) {_page_ranges(sorted(scanned))} are scanned and were left out. Reading them needs AI.")
            if broken:
                job.warn(
                    f"Page(s) {_page_ranges(sorted(broken))}: this PDF stores its Bangla or Indic letters incorrectly, "
                    "so words are misspelled. AI can read the pages as pictures instead."
                )

        def extract(pages: list[int]) -> bytes:
            part = pdfium.PdfDocument.new()
            part.import_pages(document, pages)
            out = io.BytesIO()
            part.save(out)
            part.close()
            return out.getvalue()

        def render(index: int) -> tuple[bytes, str]:
            page = document[index]
            scale = min(2.0, 2400 / max(page.get_size()))
            out = io.BytesIO()
            page.render(scale=scale).to_pil().convert("RGB").save(out, "PNG")
            page.close()
            return out.getvalue(), "image/png"

        parts = []
        for (with_ai, is_indic), group in itertools.groupby(range(count), lambda i: (i in by_ai, i not in by_ai and i in indic)):
            pages = list(group)
            if is_indic:
                job.used_local = True
                parts.extend(indic[i] for i in pages)
                continue
            # A PDF carries its faulty letters along; a picture of the page does not.
            as_pdf = with_ai and job.client.handles_media and not broken.intersection(pages)
            size = (PDF_AI_BATCH if as_pdf else PDF_IMAGE_BATCH) if with_ai else PDF_TEXT_BATCH
            for start in range(0, len(pages), size):
                batch = pages[start : start + size]
                how = " with AI" if with_ai else ""
                job.progress(f"Reading page(s) {_page_ranges(batch)} of {count}{how}", batch[0], count)
                if with_ai:
                    content = [(extract(batch), "application/pdf")] if as_pdf else [render(i) for i in batch]
                    parts.append(job.ask(ai.OCR_PROMPT, content))
                elif len(batch) == count:
                    parts.append(_library_convert(job, path, "pdf"))
                else:
                    parts.append(_library_convert(job, io.BytesIO(extract(batch)), "pdf"))
        return "\n\n".join(part.strip() for part in parts if part.strip())
    finally:
        document.close()


def _media(job: Job, path: str, kind: str) -> str:
    if job.mode == "local":
        raise AppError("NEEDS_INTERNET", "Transcribing recordings needs the internet. Switch from Local only to Auto.")
    if job.client is not None and job.client.handles_media:
        mime = {"m4a": "audio/mp4", "mp3": "audio/mpeg"}.get(kind) or mimetypes.guess_type(f"a.{kind}")[0]
        job.progress("Transcribing with AI")
        with open(path, "rb") as handle:
            return job.ask(ai.MEDIA_PROMPT, [(handle.read(), mime)])
    if kind not in {"wav", "mp3", "m4a", "mp4", "flac"}:
        raise AppError("NEEDS_AI", f"Transcribing .{kind} files needs a Gemini API key. Add one in Settings.")
    if kind != "wav" and kind != "flac" and not shutil.which("ffmpeg"):
        raise AppError("NEEDS_AI", f"Transcribing .{kind} files needs a Gemini API key, or FFmpeg installed on this computer.")
    return _web_speech(job, path, kind)


def _web_speech(job: Job, path: str, kind: str) -> str:
    """Google's free speech service: English only, sent in short pieces."""
    import speech_recognition as sr

    if kind in {"wav", "flac"}:
        source = path
    else:
        from pydub import AudioSegment

        source = os.path.join(job.work_dir, "audio.wav")
        try:
            AudioSegment.from_file(path).set_channels(1).set_frame_rate(16000).export(source, format="wav")
        except Exception as err:
            raise AppError("CORRUPT", "This recording is damaged or has no sound track.") from err
    recognizer = sr.Recognizer()
    pieces = []
    try:
        with sr.AudioFile(source) as audio:
            total = max(1, int(audio.DURATION // 50) + 1)
            for index in range(total):
                job.progress("Transcribing with Google's speech service", index, total)
                clip = recognizer.record(audio, duration=50)
                if not clip.frame_data:
                    break
                try:
                    pieces.append(recognizer.recognize_google(clip, language="en-US"))
                except sr.UnknownValueError:
                    pieces.append("[inaudible]")
    except sr.RequestError as err:
        raise AppError("OFFLINE", "Google's speech service could not be reached or refused the request. Try again, or add a Gemini API key.") from err
    except (ValueError, EOFError, OSError, AssertionError) as err:
        raise AppError("CORRUPT", "This recording is damaged and cannot be opened.") from err
    if all(piece == "[inaudible]" for piece in pieces):
        raise AppError("NO_TEXT", "No English speech was recognised. A Gemini API key gives better results and supports Bangla.")
    job.used_ai = True
    job.warn("Transcribed as English by Google's free speech service. Add a Gemini API key for other languages and better accuracy.")
    return "\n\n".join(pieces)


def _text(job: Job, path: str, kind: str) -> str:
    encoding = checks.text_encoding(path)
    if encoding is None:
        raise AppError("UNSUPPORTED", f"This .{kind} file does not contain readable text.")
    if kind in {"html", "xml", "ipynb"}:
        markdown = _library_convert(job, path, kind, "utf-8" if encoding == "utf-8-sig" else encoding)
        if kind != "xml" or not markdown.lstrip("\ufeff \r\n").startswith("<"):
            return markdown
    job.used_local = True
    with open(path, encoding=encoding, errors="replace") as handle:
        text = handle.read()
    if "\ufffd" in text:
        job.warn("Some characters could not be decoded and are shown as \ufffd.")
    if kind in checks.TABLES:
        return tables.from_delimited(text, kind)
    if kind in CODE_FENCES:
        fence = "`" * max(3, max((len(run) for run in re.findall(r"`+", text)), default=0) + 1)
        return f"{fence}{kind}\n{text.rstrip()}\n{fence}"
    return text


def _archive_entries(path: str, kind: str):
    """Yield (name, open function) for each file. An open function of None means encrypted."""
    if kind == "zip":
        with zipfile.ZipFile(path) as archive:
            for item in archive.infolist():
                if not item.is_dir():
                    yield item.filename, None if item.flag_bits & 1 else (lambda item=item: archive.open(item))
        return
    if tarfile.is_tarfile(path):
        with tarfile.open(path) as archive:
            for member in archive:
                if member.isfile():
                    yield member.name, lambda member=member: archive.extractfile(member)
        return
    opener = {"gz": gzip.open, "bz2": bz2.open, "xz": lzma.open}.get(kind)
    if opener is None:
        raise AppError("CORRUPT", "This archive is damaged and cannot be opened.")
    yield os.path.splitext(os.path.basename(path))[0], lambda: opener(path, "rb")


def _archive(job: Job, path: str, kind: str, depth: int) -> str:
    if depth >= MAX_ARCHIVE_DEPTH:
        raise AppError("UNSUPPORTED", "Archives nested this deeply are not opened.")
    parts, skipped, unpacked = [], [], 0
    folder = tempfile.mkdtemp(dir=job.work_dir)
    try:
        for index, (name, opener) in enumerate(_archive_entries(path, kind)):
            base = os.path.basename(name.replace("\\", "/"))
            if not base or base.startswith("._") or base in {".DS_Store", "Thumbs.db"} or "__MACOSX/" in name:
                continue
            if index >= MAX_ARCHIVE_FILES:
                skipped.append(("Remaining files", f"only the first {MAX_ARCHIVE_FILES} files are read"))
                break
            job.progress(f"Reading {base}")
            # Entries are stored under a number, so their names can never point outside the folder.
            target = os.path.join(folder, f"{index}.{re.sub(r'[^A-Za-z0-9]', '', checks.extension(base))[:10]}")
            try:
                if opener is None:
                    raise AppError("PASSWORD", "password-protected")
                with opener() as source, open(target, "wb") as out:
                    while chunk := source.read(1 << 20):
                        unpacked += len(chunk)
                        if unpacked > MAX_ARCHIVE_BYTES:
                            raise AppError("TOO_LARGE", "This archive unpacks to more than 1 GB, so it was not converted.")
                        out.write(chunk)
                parts.append(f"## File: {name}\n\n{convert_file(job, target, depth + 1).strip()}")
            except AppError as err:
                if err.code in {"TOO_LARGE", "BAD_KEY", "QUOTA", "OFFLINE"}:
                    raise
                skipped.append((name, err.message))
            finally:
                if os.path.exists(target):
                    os.remove(target)
    except (zipfile.BadZipFile, tarfile.TarError, EOFError, zlib.error, lzma.LZMAError, OSError, NotImplementedError) as err:
        raise AppError("CORRUPT", f"This archive is damaged or uses an unsupported format: {err}") from err
    if not parts:
        reason = f" First problem: {skipped[0][0]}: {skipped[0][1]}" if skipped else ""
        raise AppError("NO_TEXT", f"Nothing in this archive could be converted.{reason}")
    if skipped:
        job.warn(f"{len(skipped)} file(s) in the archive were not converted. They are listed at the end.")
        parts.append("## Files not converted\n\n" + "\n".join(f"- {name}: {reason}" for name, reason in skipped))
    return "\n\n".join(parts)


def convert_file(job: Job, path: str, depth: int = 0) -> str:
    kind, warning = checks.identify(path)
    job.warn(warning)
    if kind in checks.ARCHIVES:
        return _archive(job, path, kind, depth)
    if kind in checks.IMAGES:
        return _image(job, path)
    if kind in checks.AUDIO | checks.VIDEO:
        return _media(job, path, kind)
    if kind == "pdf":
        markdown = _pdf(job, path)
    else:
        if kind in checks.NEEDS_OFFICE:
            # Killing this step half-way would leave a hidden Word running.
            job.progress(f"Opening the .{kind} file with your office program", uninterruptible=True)
            folder = tempfile.mkdtemp(dir=job.work_dir)
            path, kind = legacy.modernise(path, kind, folder)
            job.progress("Converting")
        if kind in {"xlsx", "xls"}:
            job.used_local = True
            markdown, notes = (tables.from_xlsx if kind == "xlsx" else tables.from_xls)(path)
            for note in notes:
                job.warn(note)
        elif kind in {"docx", "pptx", "epub", "msg"}:
            markdown = _library_convert(job, path, kind)
        else:
            markdown = _text(job, path, kind)
        markdown = _finish_images(job, markdown)
        if job.mode == "ai" and job.client is not None and job.client.instructions:
            if len(markdown) > MAX_EDIT_CHARS:
                job.warn("This document is too long for your AI instructions, so they were not applied.")
            else:
                job.progress("Applying your instructions with AI")
                markdown = job.ask(ai.EDIT_PROMPT, [f"---\n{markdown}"])
    if not markdown.strip():
        raise AppError("NO_TEXT", "No text was found in this file.")
    return markdown


def tidy(markdown: str) -> str:
    """Consistent line endings, no invisible leading mark, at most two blank lines in a row."""
    markdown = markdown.lstrip("\ufeff").replace("\r\n", "\n").replace("\r", "\n").replace("\x00", "")
    return re.sub(r"\n{4,}", "\n\n\n", markdown).strip("\n") + "\n"
