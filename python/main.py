"""Backend process for MarkItDown Desktop.

Reads one JSON request from standard input and writes JSON lines to standard output:
progress messages, then exactly one "result" or "error". The converted Markdown goes to the
file named in the request, so its size and characters never depend on a pipe. The API key
arrives on standard input because arguments and environment variables are visible to others.
"""

import json
import os
import sys
import traceback


def main() -> int:
    # Libraries sometimes print. Keep the protocol on its own handle and send prints to stderr.
    protocol = os.fdopen(os.dup(sys.stdout.fileno()), "w", encoding="utf-8", newline="\n")
    os.dup2(sys.stderr.fileno(), sys.stdout.fileno())
    sys.stderr.reconfigure(encoding="utf-8", errors="backslashreplace")

    def send(kind: str, **values):
        protocol.write(json.dumps({"type": kind, **values}, ensure_ascii=True) + "\n")
        protocol.flush()

    def progress(message: str, done: int | None = None, total: int | None = None, uninterruptible: bool = False):
        send("progress", message=message, done=done, total=total, uninterruptible=uninterruptible)

    try:
        from backend.errors import AppError
    except ModuleNotFoundError as err:
        send("error", code="SETUP", message=f"The backend is incomplete: {err}")
        return 1

    try:
        request = json.loads(sys.stdin.buffer.read().decode("utf-8"))
        from backend import ai, convert

        key = (request.get("apiKey") or "").strip()
        mode = request.get("mode", "auto")
        client = None
        if key and mode != "local":
            client = ai.AIClient(key, request.get("model") or "flash", request.get("instructions") or "", progress)

        if request["action"] == "check-key":
            if client is None:
                raise AppError("NO_KEY", "Enter an API key first.")
            send("result", **client.check())
            return 0

        if mode == "ai" and client is None:
            raise AppError("NO_KEY", "AI-enhanced mode needs an API key. Add one in Settings, or choose Auto.")
        progress("Starting")
        job = convert.Job(
            work_dir=request["workDir"], mode=mode, keep_images=bool(request.get("keepImages")),
            client=client, progress=progress,
        )
        markdown = convert.tidy(convert.convert_file(job, request["path"]))
        for warning in client.warnings if client else []:
            job.warn(warning)
        with open(request["output"], "wb") as handle:
            handle.write(markdown.encode("utf-8", "replace"))
        engine = "mixed" if job.used_ai and job.used_local else "ai" if job.used_ai else "local"
        send(
            "result", chars=len(markdown), warnings=job.warnings, engine=engine,
            model=client._model if client and job.used_ai else None,
        )
        return 0
    except AppError as err:
        traceback.print_exc()
        send("error", code=err.code, message=err.message)
    except ModuleNotFoundError as err:
        send("error", code="SETUP", message=f"Python package “{err.name}” is missing. Run: pip install -r python/requirements.txt")
    except MemoryError:
        send("error", code="TOO_LARGE", message="There is not enough free memory to convert this file.")
    except PermissionError:
        traceback.print_exc()
        send("error", code="LOCKED", message="The file cannot be read. Close it in other programs, then retry.")
    except Exception as err:
        traceback.print_exc()
        send("error", code="UNEXPECTED", message=f"Something went wrong: {type(err).__name__}: {err}"[:400])
    return 1


if __name__ == "__main__":
    sys.exit(main())
