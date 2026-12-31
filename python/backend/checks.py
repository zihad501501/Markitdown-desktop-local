"""Works out what a file really is, and rejects damaged or locked files early."""

import codecs
import os
import zipfile

from .errors import AppError

MAX_FILE_BYTES = 2 * 1024**3

IMAGES = {"png", "jpg", "jpeg", "webp", "gif", "bmp", "tif", "tiff"}
AUDIO = {"wav", "mp3", "m4a", "flac", "ogg", "aac"}
VIDEO = {"mp4", "mov", "webm"}
ARCHIVES = {"zip", "tar", "tgz", "gz", "bz2", "xz"}
NEEDS_OFFICE = {"doc", "ppt", "rtf", "odt"}
TABLES = {"csv", "tsv"}
SPREADSHEETS = {"xlsx", "xlsm", "xls"}
# Formats whose content must carry a recognisable signature.
SIGNED = IMAGES | ARCHIVES - {"tar"} | {
    "pdf", "docx", "pptx", "xlsx", "xlsm", "xls", "doc", "ppt", "odt", "epub", "msg", "rtf",
}
ALIASES = {"jpeg": "jpg", "tiff": "tif", "xlsm": "xlsx", "tgz": "gz", "htm": "html"}

_MAGIC = [
    (b"\x89PNG\r\n\x1a\n", "png"),
    (b"\xff\xd8\xff", "jpg"),
    (b"GIF8", "gif"),
    (b"BM", "bmp"),
    (b"II*\x00", "tif"),
    (b"MM\x00*", "tif"),
    (b"{\\rtf", "rtf"),
    (b"\x1f\x8b", "gz"),
    (b"BZh", "bz2"),
    (b"\xfd7zXZ\x00", "xz"),
]


def extension(path: str) -> str:
    return os.path.splitext(path)[1].lower().lstrip(".")


def canonical(kind: str) -> str:
    return ALIASES.get(kind, kind)


def _zip_kind(path: str) -> str:
    try:
        with zipfile.ZipFile(path) as archive:
            names = set(archive.namelist())
            if "mimetype" in names:
                mimetype = archive.read("mimetype").strip()
                if mimetype == b"application/epub+zip":
                    return "epub"
                if mimetype == b"application/vnd.oasis.opendocument.text":
                    return "odt"
    except (zipfile.BadZipFile, EOFError, RuntimeError, NotImplementedError) as err:
        raise AppError("CORRUPT", "This file is damaged or incomplete and cannot be opened.") from err
    if "word/document.xml" in names:
        return "docx"
    if "ppt/presentation.xml" in names:
        return "pptx"
    if "xl/workbook.xml" in names:
        return "xlsx"
    return "zip"


def _ole_kind(path: str) -> str | None:
    import olefile

    try:
        with olefile.OleFileIO(path) as ole:
            if ole.exists("EncryptedPackage"):
                raise AppError(
                    "PASSWORD",
                    "This Office file is password-protected. Remove the password in Office, then try again.",
                )
            for stream, kind in (
                ("WordDocument", "doc"),
                ("PowerPoint Document", "ppt"),
                ("Workbook", "xls"),
                ("Book", "xls"),
                ("__properties_version1.0", "msg"),
            ):
                if ole.exists(stream):
                    return kind
    except OSError as err:
        raise AppError("CORRUPT", "This file is damaged or incomplete and cannot be opened.") from err
    return None


def signature(path: str) -> str | None:
    """The file type according to its content, or None when it has no known signature."""
    with open(path, "rb") as handle:
        head = handle.read(1024)
    if b"%PDF-" in head:
        return "pdf"
    if head.startswith(b"PK"):
        return _zip_kind(path)
    if head.startswith(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"):
        return _ole_kind(path)
    if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return "webp"
    for magic, kind in _MAGIC:
        if head.startswith(magic):
            # "BM" is also how ordinary text can begin.
            if kind == "bmp" and head[6:10] != b"\x00\x00\x00\x00":
                continue
            return kind
    return None


def _is_utf8(path: str) -> bool:
    decoder = codecs.getincrementaldecoder("utf-8")()
    try:
        with open(path, "rb") as handle:
            while chunk := handle.read(1 << 20):
                if b"\x00" in chunk:
                    return False
                decoder.decode(chunk)
        decoder.decode(b"", final=True)
        return True
    except UnicodeDecodeError:
        return False


def text_encoding(path: str) -> str | None:
    """The encoding of a text file, or None when the content is not text."""
    with open(path, "rb") as handle:
        head = handle.read(1 << 16)
    if head.startswith((codecs.BOM_UTF16_LE, codecs.BOM_UTF16_BE)):
        return "utf-16"
    if _is_utf8(path):
        return "utf-8-sig"
    if b"\x00" in head:
        return None
    from charset_normalizer import from_bytes

    best = from_bytes(head).best()
    return best.encoding if best else None


def identify(path: str) -> tuple[str, str | None]:
    """Return (type, warning). Raises AppError when the file cannot be used."""
    try:
        size = os.path.getsize(path)
        if not os.path.isfile(path):
            raise AppError("NOT_A_FILE", "This is not a regular file.")
        if size == 0:
            raise AppError("EMPTY", "This file is empty (0 bytes).")
        if size > MAX_FILE_BYTES:
            raise AppError("TOO_LARGE", f"This file is {size / 1024**3:.1f} GB. The limit is 2 GB.")
        actual = signature(path)
    except FileNotFoundError as err:
        raise AppError("MISSING", "This file no longer exists. It may have been moved or deleted.") from err
    except PermissionError as err:
        raise AppError(
            "LOCKED", "This file cannot be read. Close it in other programs and check that you have access to it."
        ) from err

    named = extension(path)
    if actual:
        known = named in SIGNED | TABLES | AUDIO | VIDEO | {"txt", "md", "html", "htm", "json", "xml"}
        if known and canonical(named) != actual:
            return actual, (
                f"The file is named .{named} but contains {actual.upper()} data, so it was read as {actual.upper()}."
            )
        return actual, None

    if named in SIGNED:
        if text_encoding(path):
            with open(path, "rb") as handle:
                looks_like_html = handle.read(512).lstrip().lower().startswith((b"<html", b"<!doctype", b"<table", b"<meta"))
            if looks_like_html:
                return "html", f"The file is named .{named} but contains a web page, so it was read as HTML."
        raise AppError("CORRUPT", f"This is not a valid .{named} file. It is damaged, or it has the wrong extension.")
    if named in AUDIO | VIDEO | {"tar"}:
        return named, None
    if text_encoding(path) is None:
        raise AppError("UNSUPPORTED", f"Files of type .{named} are not supported." if named else "This type of file is not supported.")
    return canonical(named) or "txt", None
