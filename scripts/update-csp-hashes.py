#!/usr/bin/env python3
"""Recompute the sha256 hashes of the inline <script>/<style> blocks in
app/index.html and write them into script-src / style-src in customHttp.yml.

It also keeps share/cloudformation.yaml in step with the case-link transport
pages (share/site/*.html: script-src of the casos.leitoreeg.app CSP) and with
the CloudFront Function source (share/edge/viewer-request.js).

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
SHARE_PAGES = sorted((ROOT / "share" / "site").glob("*.html"))
SHARE_TEMPLATE = ROOT / "share" / "cloudformation.yaml"
SHARE_FUNCTION = ROOT / "share" / "edge" / "viewer-request.js"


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


def render_share(tpl: str) -> str:
    scripts, styles = [], []
    for page in SHARE_PAGES:
        h = inline_hashes(page.read_text(encoding="utf-8"))
        scripts += h["script"]
        styles += h["style"]
    if styles:
        raise SystemExit("share/site pages must not use inline <style> (their CSP is style-src 'none').")
    tpl = re.sub(r"script-src 'sha256-[^;]*;", lambda m: "script-src " + " ".join(sorted(set(scripts))) + ";", tpl, count=1)
    code = SHARE_FUNCTION.read_text(encoding="utf-8").rstrip("\n")
    block = "".join("        " + line + "\n" if line else "\n" for line in code.split("\n"))
    tpl = re.sub(r"(?m)^(      FunctionCode: \|\n)(?:        .*\n|\n)*?(?=\n  \w)", lambda m: m.group(1) + block, tpl, count=1)
    return tpl


def main() -> int:
    hashes = inline_hashes(HTML.read_text(encoding="utf-8"))
    current = HEADERS.read_text(encoding="utf-8")
    updated = render(current, hashes)
    tpl = SHARE_TEMPLATE.read_text(encoding="utf-8")
    tpl_new = render_share(tpl)
    if "--check" in sys.argv:
        if updated != current or tpl_new != tpl:
            print("customHttp.yml or share/cloudformation.yaml is out of date with the pages.")
            print("Run: python3 scripts/update-csp-hashes.py and commit the result.")
            return 1
        print("CSP hashes in customHttp.yml match app/index.html.")
        print("CSP hashes and CloudFront Function in share/cloudformation.yaml match share/.")
        return 0
    HEADERS.write_text(updated, encoding="utf-8")
    SHARE_TEMPLATE.write_text(tpl_new, encoding="utf-8")
    print("script-src:", *hashes["script"])
    print("style-src:", *hashes["style"])
    return 0


if __name__ == "__main__":
    sys.exit(main())
