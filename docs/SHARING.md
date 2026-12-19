# Case links (sharing an anonymized case by link)

An anonymized case is shared as a link,
`https://leitoreeg.app/#caso=<id>.<key>`, that opens with one tap on any phone
or computer and expires after 7 days. It replaced the self-contained HTML
"case" file, which phones refused above about 10 MB and which WhatsApp on the
iPhone showed in a preview that does not run the reader. The anonymize dialog
now offers only two outputs: **Gerar link para visualização** and **Exportar
EDF anônimo**.

The case is **encrypted on the sender's device**. Only the encrypted bytes are
stored, at `https://casos.leitoreeg.app`; the key travels in the link after the
`#`, which browsers never send to any server. Nobody who runs the service can
read a case.

## Rules

- Only anonymized cases can be shared: the link is made from the same export
  as **Exportar EDF anônimo** (no name, birth date or registration data; exam
  date and events left out by default). There is no way to share an identified
  exam by link.
- The reader itself still makes **no network request** (`connect-src 'none'`).
  All network access lives in two small transport pages on
  `https://casos.leitoreeg.app`, framed by the reader (`frame-src`), which see
  only the case id and the encrypted bytes, never the key.
- A case expires after **7 days**: the link stops working at the end of the
  last valid day (UTC), and S3 deletes the file two days later.
- At most **40 MiB** per case (encrypted). The dialog offers an excerpt
  (from minute / to minute) for longer exams.
- The button is available in embed mode (inside Corticalis) as well.
- **Access records (Marco Civil da Internet, art. 15)**: each accepted upload
  is recorded with the case id, the sender's IP address, the time (UTC) and
  the size, and kept for **6 months** (183 days), separately from the content.
  The dialog tells the sender. Downloads are not recorded. Lambda function URLs
  do not expose the client's source port, so it is not recorded.

## Flow

1. The sender opens **Exportar anônimo**, optionally picks an excerpt, and
   clicks **Gerar link para visualização**.
2. The reader builds the anonymized EDF, compresses it (delta + gzip, as the
   former HTML export did) and computes the size of the sealed file.
3. The reader frames `https://casos.leitoreeg.app/enviar` out of sight and asks
   it to `reserve` that size. The page calls the upload function, which checks
   quotas and returns a new case id and a one-time pre-signed S3 POST for
   exactly that many bytes.
4. The reader encrypts the case under a fresh key with the id as additional
   data and hands the sealed bytes to the page, which posts them to S3.
5. The reader shows the link, the expiry date, **Copiar link** and (on phones)
   **Compartilhar**.
6. The recipient taps the link. `leitoreeg.app` removes the fragment from the
   address bar, frames `https://casos.leitoreeg.app/baixar`, receives the sealed
   bytes, decrypts them and opens the case in the view-only "case" mode, with
   the case opening notice.

## Sealed format

| Part | Size | Contents |
| --- | --- | --- |
| Magic | 4 bytes | `LEC1` |
| IV | 12 bytes | random |
| Ciphertext + tag | n + 16 bytes | AES-256-GCM, additional data `LEC1|<id>` |

Plaintext: 4-byte big-endian length, a JSON header
`{"v":1,"name":"ANON-XXXXXX.edf","fmt":"dz1","gz":true}`, then the compressed
EDF. The key is 32 random bytes (base64url, 43 characters), new for every case.
The id is `YYYYMMDD-` (last valid day, UTC) plus 128 random bits (22
base64url characters), chosen by the upload function.

## Transport protocol (version 1)

Both transport pages say hello to the parent with targetOrigin
`https://leitoreeg.app` and accept a `MessagePort` only from that origin and
from `window.parent`. The reader accepts the hello only from
`https://casos.leitoreeg.app` and from the frame it created. Every message has
`type` and `v: 1`; anything else is ignored.

| Message | Direction | Notes |
| --- | --- | --- |
| `{type:'casos:hello', v:1, page}` | page → reader (window) | `page` is `enviar` or `baixar` |
| `{type:'leitor:port', v:1}` + 1 port | reader → page (window) | accepted once |
| `{type:'reserve', v:1, size}` | reader → enviar | once |
| `{type:'reserved', v:1, id}` | enviar → reader | |
| `{type:'upload', v:1, bytes}` | reader → enviar | `bytes` is a transferred `ArrayBuffer` of exactly `size` bytes |
| `{type:'get', v:1, id}` | reader → baixar | once |
| `{type:'data', v:1, bytes}` | baixar → reader | sealed file |
| `{type:'progress', v:1, p}` / `{type:'done', v:1}` | page → reader | `p` from 0 to 1 |
| `{type:'error', v:1, code}` | page → reader | `too_large`, `quota`, `busy`, `expired`, `not_found`, `network`, `bad_request`, `server` |

## Infrastructure (`share/`)

Everything is in one CloudFormation stack, `leitoreeg-casos`, in sa-east-1
(São Paulo), tagged `projeto=leitoreeg`. It creates only new resources named
`leitoreeg-casos-*` and changes nothing that exists.

| Resource | Role |
| --- | --- |
| S3 bucket `leitoreeg-casos-<account>` | Sealed cases in `c/<id>` and the two pages in `site/`. Private, Block Public Access, SSE-S3, lifecycle deletes `c/` after 9 days, CORS POST only from `https://casos.leitoreeg.app` |
| CloudFront `casos.leitoreeg.app` | Serves the pages and the cases through Origin Access Control. A CloudFront Function (`share/edge/viewer-request.js`) allows only `/enviar`, `/baixar` and well-formed ids, and answers 410 after the last valid day. Cases are served as `attachment` with `nosniff` and a sandbox CSP |
| Lambda `leitoreeg-casos-upload` + function URL | Checks the `Origin`, the size and the quotas, and signs the S3 POST (`share/lambda/index.mjs`, no dependencies besides the runtime's AWS SDK) |
| DynamoDB `leitoreeg-casos-cotas` | Counters per hashed IP (salted, daily) and per day, with a 2-day TTL. No IP addresses |
| DynamoDB `leitoreeg-casos-registros` | Access records of uploads (case id, IP, time, size), deleted by TTL after 183 days. Encrypted at rest, deletion protection on, kept if the stack is deleted. Only the upload function can write; reading it is a manual, audited action in the AWS console, for court orders or abuse reports. An upload is refused if its record cannot be written |
| CloudWatch log group | Upload function logs, 7-day retention |

Quotas (environment of the upload function): 10 uploads per IP per hour, 30
per IP per day, 300 uploads or 5 GiB per day in total, 2 concurrent runs.

The transport pages' CSP is a CloudFront response headers policy:
`connect-src` allows only the page's own origin, the upload function URL and
the bucket endpoint; `frame-ancestors` allows `https://leitoreeg.app` and
`https://corticalis.com.br` (a frame inside the reader inside Corticalis is
checked against both). `scripts/update-csp-hashes.py` writes the script hashes
of `share/site/*.html` and the CloudFront Function source into
`share/cloudformation.yaml`; CI fails if they are stale.

## Deploying

The account owner does this once (CloudShell is enough):

1. In **ACM, region us-east-1**, request a public certificate for
   `casos.leitoreeg.app` with DNS validation and create the validation record
   in Route 53 (the console offers a button for it). CloudFront only accepts
   certificates from us-east-1.
2. In CloudShell, region **sa-east-1**:

   ```sh
   git clone https://github.com/Corticalis/eeg_one_reader.git && cd eeg_one_reader
   CERT_ARN=arn:aws:acm:us-east-1:...:certificate/... HOSTED_ZONE_ID=Z... sh share/deploy.sh
   ```

   `HOSTED_ZONE_ID` is the Route 53 zone of `leitoreeg.app`; with it the stack
   also creates the `casos` alias records. The script generates the IP-hash
   salt, deploys the stack, uploads the function code and the pages and
   invalidates the CloudFront cache. Run it again after any change in
   `share/`.
3. Leave the distribution on **pay-as-you-go**. The flat-rate Free plan does
   not accept the custom response headers policies this stack uses (CSP,
   `Content-Disposition`), so it is not an option; pay-as-you-go includes 1 TB
   of transfer and 10 million requests a month for free. AWS WAF is not used
   (about US$ 6 a month); the project budget alert covers runaway downloads.
4. Deploy the reader as usual (the new `customHttp.yml` adds
   `frame-src https://casos.leitoreeg.app`).

If the account's Lambda concurrency limit is 10 (new accounts), set
`ReservedConcurrency=0` in `share/cloudformation.yaml` parameters or with
`aws cloudformation deploy --parameter-overrides ReservedConcurrency=0`.

To remove everything: empty the bucket, then delete the `leitoreeg-casos`
stack. The access-records table is kept on purpose (its records must last 6
months); delete it by hand after that, turning off its deletion protection.

## Testing

- `node --test tests/` covers the sealed format, the link parser, the protocol
  guards, the CloudFront Function and the upload function (signatures and
  quotas, with a fake DynamoDB).
- `node tests/e2e/share.e2e.mjs` (needs Playwright) runs the whole flow in
  Chromium with the real CSP headers, emulating both origins, the upload
  function and S3: a computer creates a link from the demo exam excerpt, an
  emulated iPhone opens it, and damaged or unknown links show their messages.

## Costs

On CloudFront pay-as-you-go, the always-free tier (1 TB of transfer and 10
million requests a month) covers downloads many times over: 300 cases of 12 MB
opened 20 times each are about 72 GB. S3 storage in normal use is about 1 GB
(US$ 0.04); the worst case allowed by the upload quotas is about US$ 2 a month.
Uploads into S3 are free. Downloads have no per-IP limit; only someone
downloading more than 1 TB in a month would be charged (US$ 0.11/GB in South
America), which the US$ 5 budget alert on the `projeto=leitoreeg` tag would
flag.
