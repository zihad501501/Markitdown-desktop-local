"""Writes one file of every kind for the app test: python make_samples.py <folder>"""

import os
import sys
import zipfile

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from tests import samples  # noqa: E402

folder = sys.argv[1]
os.makedirs(os.path.join(folder, "big"), exist_ok=True)


def at(name):
    return os.path.join(folder, name)


samples.docx(at("report.docx"), picture=True)
samples.write(at("report.csv"), "a,b\n1,2\n")
samples.xlsx(at("stock.xlsx"))
samples.pptx(at("slides.pptx"))
samples.pdf(at("text.pdf"), [f"Page {i}" for i in range(1, 6)])
samples.mixed_pdf(at("mixed.pdf"), os.path.join(folder, "big"))
samples.write(at("বাংলা ফাইল.txt"), (samples.BANGLA + "\n") * 20000)
samples.write(at("page.html"), '<h1>Web page</h1><p><a href="https://example.com/">A link</a></p><img src="https://example.com/track.png" alt="remote">')
samples.write(at("data.json"), '{"a": 1}')
samples.write(at("photo.png"), samples.png((200, 80), "Hello"))
samples.wav(at("sound.wav"))
with zipfile.ZipFile(at("bundle.zip"), "w") as archive:
    archive.write(at("report.csv"), "inner/report.csv")
    archive.writestr("bad.pdf", "nope")
samples.write(at("damaged.pdf"), b"%PDF-1.4 nothing here")
samples.pdf(at("locked.pdf"), ["secret"], password="pw")
samples.write(at("empty.txt"), b"")
samples.pdf(at(os.path.join("big", "huge.pdf")), [f"Page number {i} of a very long document" for i in range(4000)])
