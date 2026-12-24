# Security policy

Leitor EEG processes sensitive health data on the user's device. Please report
any suspected vulnerability or privacy issue **privately**:

- Preferred: GitHub's **Report a vulnerability** button in this repository's
  Security tab (private vulnerability reporting).
- Or email contato@corticalis.com.br.

Do not open a public issue for security problems, and never include real
patient data in a report.

Key protections:

- No backend and no network access: the CSP sets `connect-src 'none'`.
- Only the exact inline scripts and styles of the current release can run
  (hash-based CSP).
- The app cannot be embedded in other sites: `frame-ancestors` allows only
  https://corticalis.com.br, which frames it to open exams for its physicians
  (see [docs/EMBED.md](docs/EMBED.md)). The exam arrives over a
  `MessageChannel` accepted only from that origin; nothing goes back except a
  status code.
- Archives (.zip, .rar, .7z) are read by libarchive compiled to WebAssembly,
  pinned by version and sha256 (`scripts/vendor-libarchive.py`). The CSP adds
  `'wasm-unsafe-eval'` for it, which allows compiling WebAssembly but not
  JavaScript `eval`. Extraction has limits on entry count, unpacked size and
  compression ratio, and keeps only base names. The same limits apply to the
  `.exp` and `.nspack` exam formats, which are zips read by the app's own code.
- No exam data is persisted. Annotations live in memory only, and the
  **Clear data** button removes the app's stored preferences.
- The AWS Amplify app has no IAM service role, so the build cannot reach other
  AWS resources, and pull request previews are disabled.
