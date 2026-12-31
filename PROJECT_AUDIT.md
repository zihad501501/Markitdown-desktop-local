# Project audit

Audited at commit `722cb2e` on 31 December 2026. "Reproduced" means the fault was triggered on Windows 11
before any change was made; "By reading" means it was found in the source or in a library's source.

Status is **Fixed** or **Open**. Tests are listed in [TESTING.md](TESTING.md).

## Critical

| # | Problem | Root cause | Evidence | Solution | Status |
|---|---|---|---|---|---|
| C1 | `npm run build` fails, so no production build is possible | Types imported as values while `verbatimModuleSyntax` is on | Reproduced (4 × TS1484) | Type-only imports | Fixed |
| C2 | Every conversion with an API key fails | `google-genai` and `openai` missing from `requirements.txt` | Reproduced | Declare them | Fixed |
| C3 | Drag and drop does nothing | `File.path` was removed in Electron 32; the app uses 43 | By reading | `webUtils.getPathForFile` in the preload | Fixed |
| C4 | A web page can read local files | A link in the preview navigates the app window, and the page that loads gets the preload API, which converts any path it is given | By reading | Block navigation, open links in the browser, and never accept paths from the page | Fixed |
| C5 | Bangla and other non-English text is corrupted in larger files | Each stdout chunk was decoded separately, cutting characters in half | Reproduced (18 damaged characters in one file) | Results are written to a UTF-8 file, not piped | Fixed |
| C6 | There is no installable application | electron-builder has no configuration and the Python backend is not bundled | By reading | PyInstaller backend + NSIS installer | Fixed |

## High

| # | Problem | Root cause | Evidence | Solution | Status |
|---|---|---|---|---|---|
| H1 | AI models are retired | `gpt-4o` shuts down 14 Jan 2027; the `gemini-2.5-*` fallbacks shut down 1 Dec 2026 | Provider documentation | Choose from the live model list; current fallbacks | Fixed |
| H2 | The wrong Gemini model can be picked | Names sorted as text, so `-lite`, `-tts` and `-image` variants can win | By reading | Parse the version and exclude variants | Fixed |
| H3 | Gemini failures are hidden | Any error, including a bad key, silently falls back to a non-AI conversion | By reading | Classify errors and report them | Fixed |
| H4 | Files can be uploaded without the user knowing | A system-wide `OPENAI_API_KEY` was used even with the key field empty | By reading | The key is only taken from the app's settings | Fixed |
| H5 | API key stored as plain text, though the screen says "securely" | `localStorage` | By reading | Encrypted with the OS (DPAPI) through `safeStorage`; old key migrated | Fixed |
| H6 | Spreadsheet tables are damaged | A `\|` in a cell is not escaped, blanks become `NaN`, `2` becomes `2.0` | Reproduced | Own spreadsheet renderer | Fixed |
| H7 | A scanned PDF appears to do nothing | Empty output was treated as success and shown as a blank | By reading | Detect pages without text; use AI or explain | Fixed |
| H8 | Files inside a ZIP vanish without notice | MarkItDown skips entries it cannot convert | By reading | Own archive handling that lists what was skipped | Fixed |
| H9 | Damaged files are reported as converted | A broken PDF falls back to the plain-text converter | Reproduced | Validate content before converting | Fixed |
| H10 | 29 known vulnerabilities in dependencies (3 critical, 16 high) | Outdated lock file | Reproduced (`npm audit`) | Update, and override old versions required by build tools | Fixed |
| H11 | Long AI output may be cut off silently | `finish_reason` never checked; whole PDF sent in one request | By reading | Send PDFs in page batches and warn on truncation | Fixed |

## Medium

| # | Problem | Root cause | Evidence | Solution | Status |
|---|---|---|---|---|---|
| M1 | Python keeps running after the window closes; no cancel | Child process never tracked | By reading | Kill the process tree on cancel and on quit | Fixed |
| M2 | A result can appear under the wrong file | File can be changed during a conversion | By reading | Results belong to a queue item | Fixed |
| M3 | Errors start with "Error invoking remote method…" | Rejected IPC promises | By reading | Structured errors | Fixed |
| M4 | GIF, BMP (and WEBP with OpenAI) are offered but fail | MarkItDown's image converter only takes PNG/JPEG | By reading | Convert to PNG first | Fixed |
| M5 | Videos fail with AI | File used before Gemini finishes processing it | By reading | Wait for the `ACTIVE` state | Fixed |
| M6 | Names in Bangla may fail to upload | The SDK puts the file name in an ASCII-only header | By reading | Upload a stream rather than a path | Fixed |
| M7 | Custom instructions ignored with an OpenAI key | Never passed on | By reading | One prompt builder for both providers | Fixed |
| M8 | Audio is sent to Google even without a key | MarkItDown uses Google's web speech service | By reading | Blocked in Local mode; disclosed otherwise | Fixed |
| M9 | `.doc` and `.ppt` are not supported | Not supported by MarkItDown | By reading | Convert through Microsoft Office or LibreOffice when installed | Fixed |
| M10 | macOS/Linux cannot find the virtual environment | Only the Windows path is checked | By reading | Check both layouts | Fixed |
| M11 | The launcher window closes on errors | `npm` called without `call` | By reading | Fix the script and check prerequisites | Fixed |
| M12 | `npm run dev` leaves Vite running, and the next start may attach to it | `concurrently` without `--kill-others` | By reading | Stop both together; fixed port | Fixed |
| M13 | README tells users to install packages that cannot read PDF or Office files | `pip install markitdown` without `[all]` | By reading | Use `requirements.txt` | Fixed |

## Low

| # | Problem | Solution | Status |
|---|---|---|---|
| L1 | One file at a time; no queue, history or settings | Implement | Fixed |
| L2 | Screen says "Gemini 1.5" while the code uses other models | Show the real model | Fixed |
| L3 | No feedback after Copy; clipboard errors unhandled | Notifications | Fixed |
| L4 | Drop area flickers while dragging | Ignore moves between child elements | Fixed |
| L5 | Remote images in a document load in the preview and can track the reader | Do not load them; content security policy | Fixed |
| L6 | `LICENSE` file missing although the README refers to it | Add the MIT text | Fixed |
| L7 | `python/venv` not ignored on Python older than 3.13 | `.gitignore` | Fixed |
| L8 | `test_models.py` uses an attribute that no longer exists | Correct it | Fixed |

## Found while fixing

| # | Severity | Problem | Solution | Status |
|---|---|---|---|---|
| F1 | High | Bangla from PDFs was misspelled by MarkItDown's PDF reader | PDFium for Indic text; pages stored incorrectly go to AI or get a warning | Fixed |
| F2 | Medium | A hidden Word stayed open after reading old files (introduced and fixed during this work) | Correct quit call; the step is never interrupted | Fixed |
| F3 | High | A briefly locked `settings.json` was replaced by defaults, and an unreadable `history.json` led to all stored results being deleted (introduced and fixed during this work) | Retry, then stop with a message; never clean up without a valid history | Fixed |
| F4 | Medium | A file stayed "running" when the history could not be written (introduced and fixed during this work) | Report the result with a warning | Fixed |
| F5 | Low | Leftover template files are unused: `src/App.css`, `src/assets/*`, `public/icons.svg`, `public/favicon.svg`, `python/test_image_mock.py`. `screenshots/1.jpg` to `3.png` show the old interface | Left in place; safe to delete | Open |

## Remaining

- **C6:** the installer is not code-signed, because that needs a paid certificate.
- AI conversions were tested against a stand-in server, not with a real key.
