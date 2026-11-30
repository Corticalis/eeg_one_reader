#!/usr/bin/env python3
"""Write the deployed version (commit date and short hash) into app/index.html.

Run at deploy time only (Amplify build, CI package). The version text sits in
plain HTML between <!--ver--> markers, outside any <script> or <style>, so the
CSP hashes in customHttp.yml do not change.

Commit: first argument, else $AWS_COMMIT_ID (Amplify), $GITHUB_SHA (Actions),
or `git rev-parse HEAD`.
"""
import datetime
import html
import os
import pathlib
import re
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
HTML = ROOT / "app" / "index.html"
REPO = "https://github.com/Corticalis/eeg_one_reader/commit/"


def git(*args):
    try:
        return subprocess.check_output(["git", *args], cwd=ROOT, text=True, stderr=subprocess.DEVNULL).strip()
    except (OSError, subprocess.CalledProcessError):
        return ""


commit = (sys.argv[1] if len(sys.argv) > 1 else "") or os.environ.get("AWS_COMMIT_ID") or os.environ.get("GITHUB_SHA") or git("rev-parse", "HEAD")
if not re.fullmatch(r"[0-9a-f]{7,40}", commit or ""):
    sys.exit(f"stamp-version: no valid commit hash found (got {commit!r})")

date = git("show", "-s", "--format=%cs", commit) or datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d")
d = date.split("-")
label = f"{d[2]}/{d[1]}/{d[0]} · {commit[:7]}"
stamp = f'<a href="{REPO}{commit}" target="_blank" rel="noopener noreferrer">{html.escape(label)}</a>'

text = HTML.read_text(encoding="utf-8")
new, n = re.subn(r"<!--ver-->.*?<!--/ver-->", f"<!--ver-->{stamp}<!--/ver-->", text, flags=re.S)
if n != 1:
    sys.exit(f"stamp-version: expected one <!--ver--> marker in {HTML}, found {n}")
HTML.write_text(new, encoding="utf-8")
print(f"Stamped version {label}")
