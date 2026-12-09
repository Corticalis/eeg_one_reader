#!/usr/bin/env python3
"""Recompute the sha256 hashes of the inline <script>/<style> blocks in
app/index.html and write them into script-src / style-src in customHttp.yml.

Usage:
    python3 scripts/update-csp-hashes.py           # update customHttp.yml in place
    python3 scripts/update-csp-hashes.py --check   # exit 1 if customHttp.yml is stale (used by CI)
"""
import base64
import hashlib
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
HTML = ROOT / "app" / "index.html"
HEADERS = ROOT / "customHttp.yml"


def inline_hashes(html: str) -> dict:
    hashes = {"script": [], "style": []}
    tag_re = re.compile(r"<(script|style)\b([^>]*)>", re.I)
    lower = html.lower()
    pos = 0
    while (m := tag_re.search(html, pos)):
        tag = m.group(1).lower()
        end = lower.find("</" + tag, m.end())
        body = html[m.end():end]
        pos = end + 1
        attrs = m.group(2)
        # External scripts and JSON data blocks are not executed inline.
        if tag == "script" and ("src=" in attrs or "application/json" in attrs):
            continue
        digest = base64.b64encode(hashlib.sha256(body.encode("utf-8")).digest()).decode()
        hashes[tag].append(f"'sha256-{digest}'")
    return hashes


def render(yml: str, hashes: dict) -> str:
    # 'wasm-unsafe-eval' lets the page compile the embedded libarchive WebAssembly module
    # (ZIP/RAR/7z); it does not allow JavaScript eval().
    yml = re.sub(r"(?m)^(\s+)script-src [^;]*;", r"\1script-src 'wasm-unsafe-eval' " + " ".join(hashes["script"]) + ";", yml)
    yml = re.sub(r"(?m)^(\s+)style-src [^;]*;", r"\1style-src " + " ".join(hashes["style"]) + ";", yml)
    return yml


def main() -> int:
    hashes = inline_hashes(HTML.read_text(encoding="utf-8"))
    current = HEADERS.read_text(encoding="utf-8")
    updated = render(current, hashes)
    if "--check" in sys.argv:
        if updated != current:
            print("customHttp.yml is out of date with app/index.html.")
            print("Run: python3 scripts/update-csp-hashes.py and commit the result.")
            return 1
        print("CSP hashes in customHttp.yml match app/index.html.")
        return 0
    HEADERS.write_text(updated, encoding="utf-8")
    print("script-src:", *hashes["script"])
    print("style-src:", *hashes["style"])
    return 0


if __name__ == "__main__":
    sys.exit(main())
