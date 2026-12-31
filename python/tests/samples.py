"""Creates small test files, so that no binary documents need to be stored in the repository."""

import hashlib
import io
import os
import struct
import wave
import zipfile

BANGLA = "বাংলা লেখা পরীক্ষা"
_W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"


def png(size=(40, 20), text: str = "") -> bytes:
    from PIL import Image, ImageDraw

    image = Image.new("RGB", size, "white")
    ImageDraw.Draw(image).text((4, 4), text, fill="black")
    out = io.BytesIO()
    image.save(out, "PNG")
    return out.getvalue()


def docx(path: str, picture: bool = False):
    def p(text, style="", extra=""):
        style = f'<w:pStyle w:val="{style}"/>' if style else ""
        return f"<w:p><w:pPr>{style}{extra}</w:pPr><w:r><w:t>{text}</w:t></w:r></w:p>"

    item = '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>'
    cell = "<w:tc><w:p><w:r><w:t>{}</w:t></w:r></w:p></w:tc>".format
    drawing = (
        '<w:p><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">'
        '<wp:docPr id="1" name="p" descr="Company logo"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">'
        '<a:graphicData><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:blipFill>'
        '<a:blip r:embed="rId3"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>'
    )
    body = (
        p("Main title", "Heading1") + p("Second level", "Heading2") + p(BANGLA)
        + p("first", extra=item) + p("second", extra=item)
        + '<w:p><w:hyperlink r:id="rId1"><w:r><w:t>Example site</w:t></w:r></w:hyperlink></w:p>'
        + "<w:tbl><w:tr>" + cell("Name") + cell("Qty") + "</w:tr><w:tr>" + cell("Apple") + cell("3") + "</w:tr></w:tbl>"
        + (drawing if picture else "")
    )
    styles = "".join(
        f'<w:style w:type="paragraph" w:styleId="Heading{n}"><w:name w:val="heading {n}"/></w:style>' for n in (1, 2)
    )
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml",
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            '<Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>'
            '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
            '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
            '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/></Types>')
        rels = '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">{}</Relationships>'.format
        z.writestr("_rels/.rels", rels(f'<Relationship Id="rId1" Type="{_REL}/officeDocument" Target="word/document.xml"/>'))
        z.writestr("word/_rels/document.xml.rels", rels(
            f'<Relationship Id="rId1" Type="{_REL}/hyperlink" Target="https://example.com/" TargetMode="External"/>'
            f'<Relationship Id="rId2" Type="{_REL}/numbering" Target="numbering.xml"/>'
            f'<Relationship Id="rId3" Type="{_REL}/image" Target="media/p.png"/>'
            f'<Relationship Id="rId4" Type="{_REL}/styles" Target="styles.xml"/>'))
        z.writestr("word/document.xml", f"<w:document {_W}><w:body>{body}</w:body></w:document>")
        z.writestr("word/styles.xml", f"<w:styles {_W}>{styles}</w:styles>")
        z.writestr("word/numbering.xml",
            f'<w:numbering {_W}><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl></w:abstractNum>'
            '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>')
        z.writestr("word/media/p.png", png())


def pptx(path: str):
    from pptx import Presentation

    deck = Presentation()
    slide = deck.slides.add_slide(deck.slide_layouts[1])
    slide.shapes.title.text = "Slide title"
    slide.placeholders[1].text = BANGLA
    slide.shapes.add_picture(io.BytesIO(png()), 0, 0)
    deck.save(path)


def xlsx(path: str):
    import datetime

    from openpyxl import Workbook

    book = Workbook()
    sheet = book.active
    sheet.title = "Stock"
    sheet.append(["Name", None, "Qty", "Share", "Date"])
    sheet.append(["A|B", None, 2, 0.25, datetime.datetime(2026, 1, 31)])
    sheet.append([BANGLA, "two\nlines", None, 1.5, "=1+1"])
    sheet["D2"].number_format = "0%"
    sheet["A2"].hyperlink = "https://example.com/"
    book.create_sheet("Blank")
    book.save(path)


def _rc4(key: bytes, data: bytes) -> bytes:
    box, j, out = list(range(256)), 0, bytearray()
    for i in range(256):
        j = (j + box[i] + key[i % len(key)]) % 256
        box[i], box[j] = box[j], box[i]
    i = j = 0
    for byte in data:
        i = (i + 1) % 256
        j = (j + box[i]) % 256
        box[i], box[j] = box[j], box[i]
        out.append(byte ^ box[(box[i] + box[j]) % 256])
    return bytes(out)


def pdf(path: str, pages: list[str], password: str = ""):
    """A text PDF, optionally locked with the standard 40-bit scheme."""
    pad = bytes.fromhex("28BF4E5E4E758A4164004E56FFFA01082E2E00B6D0683E802F0CA9FE6453697A")
    objects = [b"<</Type/Catalog/Pages 2 0 R>>",
               f"<</Type/Pages/Count {len(pages)}/Kids[{' '.join(f'{4 + 2 * i} 0 R' for i in range(len(pages)))}]>>".encode(),
               b"<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>"]
    for i, text in enumerate(pages):
        objects.append(f"<</Type/Page/Parent 2 0 R/MediaBox[0 0 400 300]/Resources<</Font<</F1 3 0 R>>>>/Contents {5 + 2 * i} 0 R>>".encode())
        stream = f"BT /F1 14 Tf 40 200 Td ({text}) Tj ET".encode()
        objects.append(b"<</Length %d>>stream\n%s\nendstream" % (len(stream), stream))
    trailer = b""
    if password:
        padded = (password.encode() + pad)[:32]
        owner = _rc4(hashlib.md5(padded).digest()[:5], padded)
        ident = b"0123456789abcdef"
        key = hashlib.md5(padded + owner + struct.pack("<i", -4) + ident).digest()[:5]
        objects.append(b"<</Filter/Standard/V 1/R 2/P -4/O<%s>/U<%s>>>" % (owner.hex().encode(), _rc4(key, pad).hex().encode()))
        trailer = b"/Encrypt %d 0 R/ID[<%s><%s>]" % (len(objects), ident.hex().encode(), ident.hex().encode())
    out, offsets = bytearray(b"%PDF-1.4\n"), []
    for number, body in enumerate(objects, 1):
        offsets.append(len(out))
        out += b"%d 0 obj\n%s\nendobj\n" % (number, body)
    start = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objects) + 1)
    out += b"".join(b"%010d 00000 n \n" % offset for offset in offsets)
    out += b"trailer<</Size %d/Root 1 0 R%s>>\nstartxref\n%d\n%%%%EOF" % (len(objects) + 1, trailer, start)
    with open(path, "wb") as handle:
        handle.write(out)


def scanned_pdf(path: str, pages: int = 1):
    from PIL import Image

    images = [Image.open(io.BytesIO(png((300, 200), f"scan {i}"))) for i in range(pages)]
    images[0].save(path, "PDF", save_all=True, append_images=images[1:])


def mixed_pdf(path: str, folder: str):
    """Page 1 has text, page 2 is a scan, page 3 has text."""
    import pypdfium2 as pdfium

    text, scan = os.path.join(folder, "t.pdf"), os.path.join(folder, "s.pdf")
    pdf(text, ["First page has text", "Third page has text"])
    scanned_pdf(scan)
    result, a, b = pdfium.PdfDocument.new(), pdfium.PdfDocument(text), pdfium.PdfDocument(scan)
    result.import_pages(a, [0])
    result.import_pages(b, [0])
    result.import_pages(a, [1])
    result.save(path)
    for document in (result, a, b):
        document.close()


def wav(path: str):
    with wave.open(path, "wb") as out:
        out.setparams((1, 2, 8000, 0, "NONE", ""))
        out.writeframes(b"\x00\x00" * 8000)


def write(path: str, data):
    if isinstance(data, str):
        data = data.encode("utf-8")
    with open(path, "wb") as handle:
        handle.write(data)
