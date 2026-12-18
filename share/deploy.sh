#!/bin/sh
# Deploy or update the case-link service (docs/SHARING.md) in sa-east-1.
# Run it in AWS CloudShell (or any shell with the AWS CLI v2 and zip), from a clone of this repository:
#   CERT_ARN=arn:aws:acm:us-east-1:...:certificate/... HOSTED_ZONE_ID=Z0123... sh share/deploy.sh
# CERT_ARN: ACM certificate for casos.leitoreeg.app, requested in us-east-1 (needed only on the first run).
# HOSTED_ZONE_ID: Route 53 zone of leitoreeg.app (optional; without it, create the DNS record by hand).
# It creates only resources named leitoreeg-casos-*, tagged projeto=leitoreeg; it changes nothing else.
set -eu
cd "$(dirname "$0")/.."
REGION=sa-east-1
STACK=leitoreeg-casos
export AWS_REGION="$REGION" AWS_DEFAULT_REGION="$REGION"

python3 scripts/update-csp-hashes.py --check

if aws cloudformation describe-stacks --stack-name "$STACK" >/dev/null 2>&1; then
  OVERRIDES=""
  [ -n "${CERT_ARN:-}" ] && OVERRIDES="$OVERRIDES CertificateArn=$CERT_ARN"
  [ -n "${HOSTED_ZONE_ID:-}" ] && OVERRIDES="$OVERRIDES HostedZoneId=$HOSTED_ZONE_ID"
  # shellcheck disable=SC2086
  aws cloudformation deploy --stack-name "$STACK" --template-file share/cloudformation.yaml \
    --capabilities CAPABILITY_IAM --tags projeto=leitoreeg --no-fail-on-empty-changeset \
    ${OVERRIDES:+--parameter-overrides $OVERRIDES}
else
  : "${CERT_ARN:?set CERT_ARN to the us-east-1 ACM certificate ARN for casos.leitoreeg.app}"
  SALT=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')
  aws cloudformation deploy --stack-name "$STACK" --template-file share/cloudformation.yaml \
    --capabilities CAPABILITY_IAM --tags projeto=leitoreeg \
    --parameter-overrides CertificateArn="$CERT_ARN" HostedZoneId="${HOSTED_ZONE_ID:-}" Salt="$SALT"
fi

out() { aws cloudformation describe-stacks --stack-name "$STACK" --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text; }
BUCKET=$(out Bucket); FUNC=$(out UploadFunction); URL=$(out UploadUrl); DIST=$(out DistributionId)

TMP=$(mktemp -d)
(cd share/lambda && zip -X -q "$TMP/lambda.zip" index.mjs)
aws lambda update-function-code --function-name "$FUNC" --zip-file "fileb://$TMP/lambda.zip" >/dev/null
aws lambda wait function-updated --function-name "$FUNC"

# The upload URL goes in a <meta> tag, so the page's script (and its CSP hash) stays the same.
sed "s#<meta name=\"upload-url\" content=\"\">#<meta name=\"upload-url\" content=\"$URL\">#" share/site/enviar.html > "$TMP/enviar.html"
grep -q "content=\"$URL\"" "$TMP/enviar.html"
for page in enviar baixar; do
  src="$TMP/$page.html"; [ -f "$src" ] || src="share/site/$page.html"
  aws s3 cp "$src" "s3://$BUCKET/site/$page.html" --content-type 'text/html; charset=utf-8' --cache-control no-cache >/dev/null
done
aws cloudfront create-invalidation --distribution-id "$DIST" --paths /enviar /baixar >/dev/null
rm -rf "$TMP"
echo "Done. Bucket: $BUCKET  Upload URL: $URL  CloudFront: $(out DistributionDomain)"
