# Changelog

## 1.0.0 (31 December 2026)

### Added
- Queue for many files and folders, with progress, cancel, retry and save all
- Auto, Local only and AI-enhanced modes
- History with search and filter, settings page, light theme, automatic saving
- `.doc`, `.ppt`, `.rtf` and `.odt` through Microsoft Office or LibreOffice; `.tar`, `.gz`, `.bz2`, `.xz`, TIFF and more
- Reading of scanned pages inside otherwise normal PDFs; long PDFs are sent to AI in batches
- Detection of incorrectly stored Bangla and Indic text in PDFs
- Connection test, model choice, retries, and readable messages for key, quota, network and model problems
- Windows installer that includes Python
- Automated tests, architecture and testing documentation, license file

### Changed
- The API key is encrypted by the operating system. A key saved by the earlier version is moved automatically
- AI models are chosen from the provider's current list instead of fixed names
- JSON, XML and similar files become code blocks
- Pictures inside documents become a visible note, a description by AI, or stay embedded, depending on settings
- `README.txt` is now `README.md`

### Fixed
- Production build, drag and drop, and every conversion with an API key
- Damaged Bangla text in large results
- Broken spreadsheet tables: `|` in cells, `NaN` for blanks, `2.0` instead of `2`
- Damaged files reported as converted, scanned PDFs showing nothing, and archive entries vanishing without notice
- Python processes left running after closing the app

### Security
- The page can no longer be replaced by a website, or ask for files that were not chosen
- Sandbox, content security policy, checked IPC senders and Electron fuses
- API keys in environment variables are no longer used without asking
- Dependencies updated: 29 known vulnerabilities reduced to none
