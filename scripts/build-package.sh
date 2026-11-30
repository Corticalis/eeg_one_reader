#!/bin/sh
# Build the AWS Amplify manual-deploy package in dist/:
#   dist/leitoreeg-amplify.zip  (contains only index.html)
#   dist/customHttp.yml         (security headers to paste into the Amplify console)
set -e
cd "$(dirname "$0")/.."
python3 scripts/update-csp-hashes.py --check
python3 scripts/check-app.py
rm -rf dist && mkdir -p dist
cp app/index.html dist/index.html
cp customHttp.yml dist/customHttp.yml
(cd dist && zip -X -9 -q leitoreeg-amplify.zip index.html && rm index.html)
echo "Package ready: dist/leitoreeg-amplify.zip and dist/customHttp.yml"
