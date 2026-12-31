# MarkItDown Desktop

Converts documents, spreadsheets, images, recordings and archives to clean Markdown on your own computer.
AI is optional: add a Google Gemini or OpenAI key to read images and scanned pages.

![Converting files](screenshots/convert.png)

![A converted spreadsheet](screenshots/result.png)

## Features

- Convert one file, many files or whole folders, by drag and drop or with the file dialog
- Progress, cancel, retry, preview, copy, save, save all, and automatic saving to a folder
- Searchable history of the last 200 results
- Tables, headings, lists and links are kept where the format stores them
- Bangla and other Unicode text, in file names too
- Clear messages for damaged, locked, empty, mislabelled and password-protected files
- Light and dark theme

## Three modes

| Mode | What it does | Internet |
|---|---|---|
| **Auto** (default) | Converts on this computer. Uses AI only for images, scanned pages, recordings, and PDF pages whose Bangla or Indic text is stored incorrectly | Only for those |
| **Local only** | Never goes online. Images, scans and recordings are refused with an explanation | Never |
| **AI-enhanced** | PDFs, images, recordings and pictures inside documents are read by AI. Your instructions are applied to every document | Yes, needs a key |

## Supported formats

| Group | Types | Notes |
|---|---|---|
| Documents | PDF, DOCX, PPTX, EPUB, MSG, TXT, MD | Scanned PDFs need AI |
| Older documents | DOC, PPT, RTF, ODT | Need Microsoft Office or LibreOffice on the computer |
| Spreadsheets | XLSX, XLSM, XLS, CSV, TSV | Each sheet becomes a table |
| Images | PNG, JPG, WEBP, GIF, BMP, TIFF | Need AI. Only the first frame of an animation is read |
| Web and data | HTML, XML, JSON, IPYNB, YAML | |
| Audio and video | MP3, WAV, M4A, FLAC, OGG, AAC, MP4, MOV, WEBM | Best with a Gemini key, see below |
| Archives | ZIP, TAR, TGZ, GZ, BZ2, XZ | Each file inside is converted. Skipped files are listed |

Without a Gemini key, WAV, FLAC, MP3, M4A and MP4 are transcribed by Google's free speech service: English only, and all
but WAV and FLAC need [FFmpeg](https://ffmpeg.org).

## Install

Download the installer from the [latest release](https://github.com/zihad501501/Markitdown-desktop-local/releases/latest) and run it on 64-bit Windows 10 or 11. Python is not needed. The installer is not
code-signed, so Windows SmartScreen may warn about an unknown publisher.

You can also build the installer yourself with the steps below.

## AI setup

1. Create a key at [aistudio.google.com/apikey](https://aistudio.google.com/apikey) (Gemini) or at OpenAI. Keys that start with `sk-` are treated as OpenAI keys.
2. Paste it under **Settings → API key**. The app checks it and shows which model it will use.
3. Optionally choose another model. "Newest" follows the provider's own model list, so retired models are not a problem.

Your provider may charge for use.

## Privacy

- In Local only mode nothing leaves the computer. In the other modes, content goes only to the provider in the table above.
- The key is encrypted with your Windows account and is never shown again, logged, or passed on a command line. Keys in environment variables are ignored.
- Files over 14 MB are uploaded to Google for processing and deleted straight afterwards.
- Pictures from the web in a document are not loaded in the preview, because that would reveal that you opened it.
- There is no tracking.

## Development setup

You need Node.js 22.12 or newer and Python 3.10 or newer.

```powershell
git clone https://github.com/zihad501501/Markitdown-desktop-local.git
cd Markitdown-desktop-local
npm install
python -m venv python\venv
python\venv\Scripts\python -m pip install -r python\requirements.txt
npm run dev
```

After that, `Start_MarkItDown.cmd` starts the app with a double-click. On macOS and Linux use `python/venv/bin/python`.

| Command | Purpose |
|---|---|
| `npm run dev` | Start with live reload |
| `npm start` | Build the interface and start the app |
| `npm test` | Python and Node tests |
| `npm run test:app` | Drive the real app through a full session |
| `npm run lint` | Lint |
| `npm run dist` | Build the Windows installer in `release/` |

`npm run dist` also needs `python\venv\Scripts\python -m pip install -r python\requirements-build.txt` once.

See [ARCHITECTURE.md](ARCHITECTURE.md), [TESTING.md](TESTING.md), [CHANGELOG.md](CHANGELOG.md) and [PROJECT_AUDIT.md](PROJECT_AUDIT.md).

## Troubleshooting

| Message or problem | What to do |
|---|---|
| "The conversion engine was not found" | Development: create the virtual environment above. Installed app: reinstall |
| "Python package … is missing" | Run the `pip install` command above |
| "…rejected the API key" | Paste the key again in Settings, and check that it is active |
| "…is limiting requests" | Wait a minute and retry. The app already retried several times |
| Bangla words from a PDF are misspelled | The PDF stores the wrong letters. Add a key and use Auto or AI-enhanced, or convert the original Word file |
| "Port 5173 is already in use" | Close the other development server |

Settings, history and results are in `%APPDATA%\markitdown-app`.

## Known limitations

- Without AI, PDFs lose heading levels and links, because PDF files do not store them in a usable way.
- Charts and pictures in spreadsheets are not converted. The app tells you when there are any.
- AI can misread text. Check important documents.
- Files over 2 GB, and archives that unpack to more than 1 GB, are refused.
- The installer is Windows-only. The source is written to run on macOS and Linux too, but that is untested.

## License

MIT, see [LICENSE](LICENSE). Built on [Microsoft MarkItDown](https://github.com/microsoft/markitdown), Electron, React, Vite and Tailwind CSS.

Made by Zihad.
