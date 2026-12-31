# Architecture

```
React page (src/)  ──preload API──>  Electron main process (electron/)  ──JSON over stdin/stdout──>  Python (python/)
 no file or network access            files, settings, queue, windows                                one process per file
```

## Page: `src/`

`useApp.ts` holds all state and every call to `window.electronAPI`. Components only display it. The page knows files by
id. It never sends a path, and never receives the API key.

## Main process: `electron/`

| File | Responsibility |
|---|---|
| `main.cjs` | Window, security rules, IPC handlers, what happens when a job finishes |
| `preload.cjs` | The only functions the page can call |
| `files.cjs` | Registry of files the user picked or dropped; saving without overwriting |
| `jobs.cjs` | Starts the backend, runs up to three jobs at once, cancels process trees |
| `store.cjs` | Settings, encrypted key, history and results, written atomically |

Data lives in `%APPDATA%\markitdown-app`: `settings.json`, `history.json`, `api-key.bin`, `results/<id>.md`, and
`conversion-temp/<id>/`, which is removed after each job and at every start.

## Backend: `python/`

| File | Responsibility |
|---|---|
| `main.py` | Protocol: one JSON request in, progress lines and one result or error out |
| `backend/checks.py` | Real file type from content; damaged, locked and password-protected files |
| `backend/convert.py` | Chooses the method per file or PDF page; archives; pictures; speech |
| `backend/tables.py` | Spreadsheets and CSV |
| `backend/legacy.py` | Old Office formats through an installed office program |
| `backend/ai.py` | Gemini and OpenAI: model choice, retries, limits, error messages |

Request fields: `action` (`convert` or `check-key`), `path`, `output`, `workDir`, `mode`, `model`, `instructions`,
`keepImages`, `apiKey`.

## Decisions

- **One process per file.** A crash or a huge file affects only that job, cancelling is reliable, and memory is always returned. The cost is about a second of start-up per file.
- **Results go through a file, not a pipe**, so size and character encoding cannot damage them.
- **The key goes through stdin.** Other programs can read arguments and environment variables.
- **Own spreadsheet tables.** MarkItDown's lose data: unescaped `|`, `NaN`, changed numbers.
- **PDF pages are judged one by one:** normal text by MarkItDown, Indic text by PDFium (which spells it correctly more often), scanned or misspelled pages by AI.
- **Opening an old Office file is never interrupted.** Cancel waits for that step, because killing it would leave Word running invisibly.

## Packaging

`python/build.py` uses PyInstaller to make `python/dist/markitdown-backend`. electron-builder (configured in
`package.json`) places it in `resources/backend` and creates the installer.
