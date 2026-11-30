#!/usr/bin/env python3
"""Privacy and safety checks for app/index.html (run by CI).

Fails if the app loads anything from the network: the reader must work fully
offline and no exam data may ever leave the user's device.
"""
import pathlib
import re
import sys

HTML = pathlib.Path(__file__).resolve().parent.parent / "app" / "index.html"
html = HTML.read_text(encoding="utf-8")

problems = []
patterns = {
    "external <script src>": r"<script[^>]+src=[\"']https?://",
    "external <link href>": r"<link[^>]+href=[\"']https?://",
    "external <img src>": r"<img[^>]+src=[\"']https?://",
    "CSS @import from the network": r"@import\s+(url\()?[\"']?https?://",
    "Google Fonts": r"fonts\.(googleapis|gstatic)\.com",
}
for label, pattern in patterns.items():
    if re.search(pattern, html, re.I):
        problems.append(label)

if problems:
    print("app/index.html loads external resources:", ", ".join(problems))
    sys.exit(1)
print("No external resource loads found in app/index.html.")
