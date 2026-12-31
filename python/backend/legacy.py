"""Turns .doc, .ppt, .rtf and .odt into modern files using an installed office suite."""

import os
import shutil
import subprocess
import sys

from .errors import AppError

TIMEOUT_SECONDS = 150

# File names travel in environment variables, so they are never parsed as code.
# Macros are disabled (AutomationSecurity = 3) and documents are opened read-only.
_WORD = r"""
$ErrorActionPreference = 'Stop'
$app = New-Object -ComObject Word.Application
try {
  $app.Visible = $false; $app.DisplayAlerts = 0; $app.AutomationSecurity = 3
  $doc = $app.Documents.Open($env:MD_SOURCE, $false, $true, $false, 'no-password')
  $doc.SaveAs2($env:MD_TARGET, 16)
  $doc.Close($false)
} finally { $app.Quit() }
"""
# PowerPoint shares one process with the user's own windows: quit only if nothing else is open.
_POWERPOINT = r"""
$ErrorActionPreference = 'Stop'
$app = New-Object -ComObject PowerPoint.Application
$security = $app.AutomationSecurity
try {
  $app.AutomationSecurity = 3
  $deck = $app.Presentations.Open($env:MD_SOURCE, -1, 0, 0)
  $deck.SaveAs($env:MD_TARGET, 24)
  $deck.Close()
} finally {
  $app.AutomationSecurity = $security
  if ($app.Presentations.Count -eq 0) { $app.Quit() }
}
"""


def _office_installed(program: str) -> bool:
    if sys.platform != "win32":
        return False
    import winreg

    try:
        winreg.CloseKey(winreg.OpenKey(winreg.HKEY_CLASSES_ROOT, program + r"\CLSID"))
        return True
    except OSError:
        return False


def _libreoffice() -> str | None:
    candidates = [
        shutil.which("soffice"),
        os.path.join(os.environ.get("ProgramFiles", ""), "LibreOffice", "program", "soffice.exe"),
        "/Applications/LibreOffice.app/Contents/MacOS/soffice",
    ]
    return next((c for c in candidates if c and os.path.isfile(c)), None)


def modernise(path: str, kind: str, work_dir: str) -> tuple[str, str]:
    """Return (new path, new type)."""
    target_kind = "pptx" if kind == "ppt" else "docx"
    # A plain copy avoids problems with long or unusual names and with locked originals.
    source = os.path.join(work_dir, f"source.{kind}")
    target = os.path.join(work_dir, f"converted.{target_kind}")
    shutil.copyfile(path, source)
    program = "PowerPoint.Application" if kind == "ppt" else "Word.Application"
    flags = subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0

    if _office_installed(program):
        command = [
            "powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
            _POWERPOINT if kind == "ppt" else _WORD,
        ]
        env = {**os.environ, "MD_SOURCE": os.path.abspath(source), "MD_TARGET": os.path.abspath(target)}
        suite = "Microsoft Office"
    elif office := _libreoffice():
        profile = "file:///" + os.path.abspath(os.path.join(work_dir, "profile")).replace("\\", "/").lstrip("/")
        command = [
            office, f"-env:UserInstallation={profile}", "--headless",
            "--convert-to", target_kind, "--outdir", work_dir, source,
        ]
        env = dict(os.environ)
        target = os.path.join(work_dir, f"source.{target_kind}")
        suite = "LibreOffice"
    else:
        raise AppError(
            "NEEDS_OFFICE",
            f"Reading .{kind} files needs Microsoft Office or LibreOffice on this computer. "
            f"Install one of them, or save the file as .{target_kind} and convert that.",
        )
    try:
        done = subprocess.run(
            command, env=env, capture_output=True, timeout=TIMEOUT_SECONDS, creationflags=flags, stdin=subprocess.DEVNULL
        )
    except subprocess.TimeoutExpired as err:
        raise AppError("TIMEOUT", f"{suite} took too long to open this file.") from err
    if not os.path.isfile(target):
        print(done.stderr.decode("utf-8", "replace"), file=sys.stderr)
        raise AppError(
            "CORRUPT", f"{suite} could not open this .{kind} file. It may be damaged or password-protected."
        )
    return target, target_kind
