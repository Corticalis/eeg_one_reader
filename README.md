# Leitor EEG

A free EEG reader that runs entirely in the browser, published at
[leitoreeg.app](https://leitoreeg.app) with support from
[Corticalis](https://corticalis.com.br).

The whole app is a single static HTML file. Exams are opened and processed
locally: there is no sign-up and the reader makes no network request, so no
exam or patient data leaves the user's device. The only exception is a case the
user chooses to share by link: it is anonymized and encrypted on the device
first, and the key never reaches a server ([docs/SHARING.md](docs/SHARING.md)).

## What it does

- Opens EEG exams from Neuromap/Neurotec (`.EX0`…`.EXn` or the `.exp` export), BW/Neurovirtual (`.eeg`),
  iCelera (`.DAT`), Natus NeuroWorks/XLTEK (exam folder with `.erd`), EMSA
  (`.PLG` with `.HOR` and `.LBK`), Meditron (`.mdt`), Neurosoft (`.nspack`),
  Nihon Kohden (`.EEG` with `.21E`, `.LOG` and `.PNT`) and EDF,
  plus a built-in synthetic example. Any of these can also come inside a `.zip`,
  `.rar` or `.7z`, decompressed in the browser (libarchive in WebAssembly).
- Lets the user hide a noisy channel by clicking its name (switching montage
  and back restores it) and choose which grid lines to show.
- Displays the tracing with keyboard shortcuts, annotations (kept in memory
  only) and a qEEG view for visualization.
- Records selected screens and exports them as a PDF that physicians can take
  to Corticalis to write their report.
- An **Anonymize** switch (key `N`) hides patient name, file name, birth date
  and exam date on screen and in the PDF.
- **Export anonymized** writes an EDF without patient data, or a single HTML
  "case" file that opens the tracing directly (also on phones) in a
  view-only mode, for teaching and case discussion. An optional excerpt
  (from minute / to minute) keeps files small.
- **Case links**: an anonymized case can also be shared as a link that opens
  with one tap on any phone. It is encrypted on the device and only the
  encrypted bytes are kept, for 7 days; the key stays in the link
  ([docs/SHARING.md](docs/SHARING.md)).
- A first-run notice and a fixed footer state that this is a study tool that
  does not generate reports.
- A **Clear data** button removes everything stored by the app.
- Corticalis can frame it to open an exam for its physicians
  ([docs/EMBED.md](docs/EMBED.md)); no other site can.

## What it deliberately does not do

- It does **not** generate medical reports (laudos) or diagnostic conclusions.
  This keeps the app out of the medical-device (SaMD/ANVISA) scope; users who
  need reports are pointed to Corticalis.
- It does not send, upload or store exams anywhere, except an anonymized case
  the user explicitly shares by link, and then only encrypted, for 7 days.

See [docs/PRINCIPLES.md](docs/PRINCIPLES.md) for the full product and privacy
rules every change must follow.

## Repository layout

| Path | Contents |
| --- | --- |
| `app/index.html` | The app (single file, source of truth) |
| `app/404.html`, `app/robots.txt`, `app/favicon.ico` | Small static files served next to the app (not-found page, crawler rules, icon) |
| `customHttp.yml` | Security headers, including the hash-based CSP |
| `amplify.yml` | Build settings for a Git-connected AWS Amplify app |
| `scripts/update-csp-hashes.py` | Recomputes CSP hashes after changing the app |
| `scripts/check-app.py` | Fails if the app loads anything from the network |
| `scripts/vendor-libarchive.py`, `scripts/libarchive-api.js` | Embed the pinned libarchive WebAssembly module in the app |
| `scripts/build-package.sh` | Builds the manual-deploy package in `dist/` |
| `assets/marketing/` | Corticalis pieces embedded in the app (original files) |
| `assets/brand/` | Corticalis logo, palette notes and embedded brand font |
| `share/` | Case-link service: CloudFormation stack, upload function, CloudFront Function, transport pages, `deploy.sh` |
| `tests/` | Parser and protocol tests (`node --test tests/`); `tests/e2e/` has the browser test for case links |
| `docs/` | Deployment guide, product principles, embed protocol, case links |

## Running locally

Open `app/index.html` in a browser. Nothing else is needed.

## Making changes

All changes go through Git: create a branch and open a pull request. The
repository owner reviews and merges it manually after CI passes. Never edit the deployed files directly. See
[CONTRIBUTING.md](CONTRIBUTING.md).

## Deployment

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## License

The source code is licensed under the
[GNU Affero General Public License v3.0](LICENSE). You may use, study, change
and share it; if you publish a modified version, including as a website, you
must make its source code available under the same license.

The Corticalis name, logos and marketing pieces are **not** covered by that
license. See [TRADEMARKS.md](TRADEMARKS.md). Third-party components (jsPDF,
DM Sans) keep their own licenses.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) and the
[code of conduct](CODE_OF_CONDUCT.md). Never share patient data in issues or
pull requests.
