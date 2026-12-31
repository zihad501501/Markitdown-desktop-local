"""Markdown tables from spreadsheets and delimited text."""

import csv
import datetime
import io
import os

from .errors import AppError

LARGE_WORKBOOK_BYTES = 20 * 1024**2


def escape_cell(value: str) -> str:
    text = value.replace("\r\n", "\n").replace("\r", "\n").strip()
    return text.replace("|", "\\|").replace("\n", "<br>")


def render(rows: list[list[str]]) -> str:
    """Render rows as a table. Empty rows and empty outer columns are left out."""
    rows = [row for row in rows if any(cell.strip() for cell in row)]
    if not rows:
        return ""
    width = max(len(row) for row in rows)
    rows = [row + [""] * (width - len(row)) for row in rows]
    used = [i for i in range(width) if any(row[i].strip() for row in rows)]
    lines = ["| " + " | ".join(escape_cell(c) for c in row[used[0] : used[-1] + 1]) + " |" for row in rows]
    lines.insert(1, "|" + " --- |" * (used[-1] - used[0] + 1))
    return "\n".join(lines)


def format_value(value, number_format: str = "") -> str:
    if value is None:
        return ""
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    if isinstance(value, datetime.datetime):
        return value.strftime("%Y-%m-%d") if value.time() == datetime.time() else value.isoformat(" ", "seconds")
    if isinstance(value, (datetime.date, datetime.time)):
        return value.isoformat()
    if isinstance(value, (int, float)):
        if number_format.rstrip().endswith("%"):
            return f"{value * 100:.10g}%"
        if isinstance(value, float):
            return str(int(value)) if value.is_integer() and abs(value) < 1e15 else f"{value:.15g}"
    return str(value)


def from_delimited(text: str, kind: str) -> str:
    delimiter = "\t"
    if kind != "tsv":
        try:
            delimiter = csv.Sniffer().sniff(text[:20000], delimiters=",;\t|").delimiter
        except csv.Error:
            delimiter = ","
    csv.field_size_limit(2**31 - 1)
    return render(list(csv.reader(io.StringIO(text, newline=""), delimiter=delimiter)))


def _sheet(name: str, hidden: bool, rows: list[list[str]]) -> str:
    title = f"## {name}" + (" (hidden sheet)" if hidden else "")
    return f"{title}\n\n{render(rows) or '*This sheet is empty.*'}"


def from_xlsx(path: str) -> tuple[str, list[str]]:
    import openpyxl

    warnings: list[str] = []
    large = os.path.getsize(path) > LARGE_WORKBOOK_BYTES
    # Opened as a stream because openpyxl refuses paths with unexpected extensions.
    with open(path, "rb") as stream, open(path, "rb") as formula_stream:
        try:
            values = openpyxl.load_workbook(stream, data_only=True, read_only=large)
            formulas = None if large else openpyxl.load_workbook(formula_stream)
        except Exception as err:
            raise AppError("CORRUPT", f"This workbook could not be opened: {err}") from err
        uncalculated = pictures = 0
        parts = []
        for sheet in values.worksheets:
            formula_sheet = formulas[sheet.title] if formulas else None
            rows = []
            for row in sheet.iter_rows():
                cells = []
                for cell in row:
                    text = format_value(cell.value, getattr(cell, "number_format", "") or "")
                    if formula_sheet is not None:
                        if cell.value is None:
                            formula = formula_sheet[cell.coordinate].value
                            if isinstance(formula, str) and formula.startswith("="):
                                text = formula
                                uncalculated += 1
                        link = getattr(cell, "hyperlink", None)
                        if text and link and link.target:
                            text = f"[{text}]({link.target})"
                    cells.append(text)
                rows.append(cells)
            if not large:
                pictures += len(sheet._images) + len(sheet._charts)
            parts.append(_sheet(sheet.title, sheet.sheet_state != "visible", rows))
        values.close()
    if uncalculated:
        warnings.append(f"{uncalculated} formula cell(s) had no saved result, so the formula is shown instead.")
    if pictures:
        warnings.append(f"{pictures} chart(s) or picture(s) in the workbook were not converted.")
    if large:
        warnings.append("This is a large workbook, so hyperlinks were not kept.")
    return "\n\n".join(parts), warnings


def from_xls(path: str) -> tuple[str, list[str]]:
    import xlrd

    try:
        with open(path, "rb") as stream:
            book = xlrd.open_workbook(file_contents=stream.read(), logfile=open(os.devnull, "w"))
    except xlrd.XLRDError as err:
        if "encrypted" in str(err).lower():
            raise AppError("PASSWORD", "This workbook is password-protected. Remove the password, then try again.") from err
        raise AppError("CORRUPT", f"This workbook could not be opened: {err}") from err

    def cell_text(cell) -> str:
        if cell.ctype == xlrd.XL_CELL_DATE:
            try:
                return format_value(xlrd.xldate_as_datetime(cell.value, book.datemode))
            except (ValueError, OverflowError, xlrd.XLDateError):
                return format_value(cell.value)
        if cell.ctype == xlrd.XL_CELL_BOOLEAN:
            return format_value(bool(cell.value))
        if cell.ctype == xlrd.XL_CELL_ERROR:
            return xlrd.error_text_from_code.get(cell.value, "#ERROR")
        return format_value(cell.value)

    parts = [
        _sheet(sheet.name, sheet.visibility != 0, [[cell_text(c) for c in sheet.row(i)] for i in range(sheet.nrows)])
        for sheet in book.sheets()
    ]
    return "\n\n".join(parts), []
