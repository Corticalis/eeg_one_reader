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

# Refuse placeholders and typos before anything is created.
if [ -n "${CERT_ARN:-}" ] && ! printf '%s' "$CERT_ARN" | grep -Eq '^arn:aws:acm:us-east-1:[0-9]{12}:certificate/[0-9a-f-]{36}$'; then
  echo "CERT_ARN must be the ARN of an ACM certificate in us-east-1 (arn:aws:acm:us-east-1:<account>:certificate/<id>)." >&2; exit 1
fi
if [ -n "${HOSTED_ZONE_ID:-}" ] && ! printf '%s' "$HOSTED_ZONE_ID" | grep -Eq '^Z[A-Z0-9]{8,32}$'; then
  echo "HOSTED_ZONE_ID must be a Route 53 hosted zone id (Z followed by letters and digits)." >&2; exit 1
fi
if [ -n "${HOSTED_ZONE_ID:-}" ]; then
  zn=$(aws route53 get-hosted-zone --id "$HOSTED_ZONE_ID" --query HostedZone.Name --output text 2>/dev/null || echo MISSING)
  [ "$zn" = "leitoreeg.app." ] || { echo "Hosted zone $HOSTED_ZONE_ID is not the leitoreeg.app zone ($zn). Find it with:" >&2
    echo "  aws route53 list-hosted-zones-by-name --dns-name leitoreeg.app --query 'HostedZones[0].Id' --output text" >&2; exit 1; }
fi
if [ -n "${CERT_ARN:-}" ]; then
  st=$(aws acm describe-certificate --region us-east-1 --certificate-arn "$CERT_ARN" --query Certificate.Status --output text 2>/dev/null || echo MISSING)
  [ "$st" = ISSUED ] || { echo "The certificate is $st; wait until ACM shows it as Issued." >&2; exit 1; }
fi

STATUS=$(aws cloudformation describe-stacks --stack-name "$STACK" --query 'Stacks[0].StackStatus' --output text 2>/dev/null || echo NONE)
case "$STATUS" in
  ROLLBACK_COMPLETE|ROLLBACK_FAILED|DELETE_FAILED)
    echo "Stack $STACK is in $STATUS after a failed first deploy. Delete it and the retained access-records table, then run again:" >&2
    echo "  aws cloudformation delete-stack --stack-name $STACK && aws cloudformation wait stack-delete-complete --stack-name $STACK" >&2
    echo "  aws dynamodb update-table --table-name leitoreeg-casos-registros --no-deletion-protection-enabled && aws dynamodb delete-table --table-name leitoreeg-casos-registros" >&2
    exit 1;;
  *_IN_PROGRESS) echo "Stack $STACK is $STATUS; wait for it to finish." >&2; exit 1;;
esac
if [ "$STATUS" = NONE ] && aws dynamodb describe-table --table-name leitoreeg-casos-registros >/dev/null 2>&1; then
  echo "Table leitoreeg-casos-registros already exists without the stack (left by a failed deploy). If it is empty, delete it:" >&2
  echo "  aws dynamodb update-table --table-name leitoreeg-casos-registros --no-deletion-protection-enabled && aws dynamodb delete-table --table-name leitoreeg-casos-registros" >&2
  exit 1
fi

if [ "$STATUS" != NONE ]; then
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
