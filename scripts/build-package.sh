#!/bin/sh
# Build the AWS Amplify manual-deploy package in dist/:
#   dist/leitoreeg-amplify.zip  (index.html, 404.html, robots.txt, favicon.ico)
#   dist/customHttp.yml         (security headers to paste into the Amplify console)
set -e
cd "$(dirname "$0")/.."
python3 scripts/update-csp-hashes.py --check
python3 scripts/check-app.py
rm -rf dist && mkdir -p dist
# Stamp the version into the packaged copy, then restore the working tree
cp app/index.html dist/.orig.html
python3 scripts/stamp-version.py
cp app/index.html dist/index.html
mv dist/.orig.html app/index.html
cp customHttp.yml dist/customHttp.yml
cp app/404.html app/robots.txt app/favicon.ico dist/
(cd dist && zip -X -9 -q leitoreeg-amplify.zip index.html 404.html robots.txt favicon.ico && rm index.html 404.html robots.txt favicon.ico)
echo "Package ready: dist/leitoreeg-amplify.zip and dist/customHttp.yml"
