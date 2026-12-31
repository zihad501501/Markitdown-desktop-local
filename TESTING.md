# Testing

```powershell
npm run build      # type check and production build
npm run lint
npm test           # Python and Node tests
npm run test:app   # the real app
```

Test files are generated, so there are no binary samples in the repository. No test needs an API key: a local server
stands in for Gemini and OpenAI.

| Suite | Covers |
|---|---|
| `python/tests/test_local.py` | Every local format, Bangla, encodings, damaged/locked/mislabelled files, archives, size limits |
| `python/tests/test_ai.py` | What is sent and what is not, batching, retries, quota, bad key, offline, cut-off answers, model choice |
| `python/tests/test_process.py` | The backend as a separate process; that the key never appears in its output |
| `tests/unit.test.cjs` | Queue, cancelling, settings, key storage, history, file names |
| `tests/app.mjs` | The running app: security, key migration, drag and drop, batch, results, preview, saving, retry, cancel, closing, restart |

To test a packaged app and backend:

```powershell
node tests/app.mjs "release\win-unpacked\MarkItDown Desktop.exe"
$env:MARKITDOWN_BACKEND = "$PWD\python\dist\markitdown-backend\markitdown-backend.exe"; python\venv\Scripts\python python\tests\test_process.py
```

The app test uses its own profile folder and never touches your settings. When testing from source it also replaces the
system dialogs, clipboard and browser (`tests/stubs.cjs`); a packaged app cannot load those, so that one check is skipped.

## Results for 1.0.0

Run on Windows 11 Pro, Node 25.9, Python 3.14.4, on 31 December 2026.

| Check | Result |
|---|---|
| Type check, production build, lint | Pass |
| `npm audit` | 0 vulnerabilities |
| Python tests | 46 of 46 pass |
| Node tests | 10 of 10 pass |
| App test, from source | 12 of 12 checks pass |
| App test, packaged app | 11 of 11 checks pass |
| Backend tests, packaged backend | 4 of 4 pass |

Checked by hand on the same day:

- Installer: silent install, the app test on the installed copy with no Python on the PATH, silent uninstall
- `.doc`, `.ppt`, `.xls`, a password-protected `.docx` and a Bangla PDF made with Microsoft Office
- 200 MB of Bangla text: 7 s, 489 MB peak memory. 50,000-row workbook: 12 s, 441 MB. 1,000-page PDF: 10 s, 178 MB
- Speech without a key, WAV and MP3, with Google's real service
- The real Gemini and OpenAI servers with invalid keys: the error is reported correctly
- `npm run dev`: closing the window also stops the development server

One earlier run of the packaged app test stopped because a result was not in the output folder. It did not happen again
in the 9 complete runs and 8 repeated batches that followed, and the cause was not proven. The likely one is the test: it
took the list leaving the screen as the end of the work, and now asks the app instead.

## Not tested

- Successful conversions with the real Gemini and OpenAI services, including the quality of Bangla OCR (no key available)
- LibreOffice, macOS, Linux, Windows 10
- Clicking through the installer's own pages
