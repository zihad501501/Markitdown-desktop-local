"""Packs the backend, Python and all libraries into python/dist/markitdown-backend."""

import os

import PyInstaller.__main__

HERE = os.path.dirname(os.path.abspath(__file__))

PyInstaller.__main__.run([
    os.path.join(HERE, "main.py"),
    "--name=markitdown-backend",
    "--onedir",
    "--console",
    "--noconfirm",
    "--log-level=WARN",
    f"--paths={HERE}",
    f"--distpath={os.path.join(HERE, 'dist')}",
    f"--workpath={os.path.join(HERE, 'build')}",
    f"--specpath={os.path.join(HERE, 'build')}",
    # Loaded by name or read as data at run time, so PyInstaller cannot see them.
    "--collect-submodules=backend",
    "--collect-all=markitdown",
    "--collect-all=magika",
    "--collect-all=pypdfium2",
    "--collect-all=pypdfium2_raw",
    "--collect-data=pdfminer",
    "--collect-data=mammoth",
    "--collect-data=speech_recognition",
    "--collect-data=pptx",
    "--exclude-module=tkinter",
    "--exclude-module=PyInstaller",
])
