# Embed mode (Corticalis)

Corticalis, the reporting platform that supports this reader, can open an exam
in the reader for its physicians. The physician stays on a Corticalis page
(`https://corticalis.com.br/reader/<id>`), which frames the reader and hands it
the exam file. People who open `leitoreeg.app` directly see the reader exactly
as before.

## Rules

- Only `https://corticalis.com.br` may frame the reader. This is enforced by the
  browser through the `frame-ancestors` directive in `customHttp.yml`; every
  other site gets a blocked frame.
- The reader still makes **no network request** (`connect-src 'none'`). The exam
  arrives as bytes from the parent page, and the reader sends back only a status.
- Embed mode starts only when the page is framed **and** the address has
  `?embed=1`. The Corticalis page uses `https://leitoreeg.app/?embed=1`.
- In embed mode the supporter screen and the **Limpar dados** button are hidden.
  The first-run notice and the "Material de estudo · não é laudo" footer stay.

## Protocol (version 1)

All messages are plain objects with `type` and `v: 1`. Anything else is ignored.
Received values are never treated as HTML, URLs or code.

| Message | Direction | Rules |
| --- | --- | --- |
| `{type:'leitor:hello', v:1}` | reader → parent (`window.postMessage`) | Sent once, with `targetOrigin` `https://corticalis.com.br`. |
| `{type:'corticalis:port', v:1}` + one `MessagePort` | parent → reader | Accepted once, only if `event.origin` is `https://corticalis.com.br`, `event.source` is `window.parent` and exactly one port is attached. |
| `{type:'open', v:1, name, size, bytes}` | parent → reader (port) | Once. `name` is `exame.zip` or `exame.rar`; `bytes` is a transferred `ArrayBuffer`. |
| `{type:'status', v:1, state, code?}` | reader → parent (port) | `state` is `opening`, `opened` or `error`. No exam data, file names or patient fields. |

Error codes: `unsupported_format`, `archive_corrupt`, `limit_exceeded`,
`no_exam_found`, `parse_failed`, `out_of_memory`.

The archive goes through the same path as an archive chosen with **Abrir exame**:
decompression with libarchive (WebAssembly), limits (10,000 entries, 4 GiB
unpacked, ratio 200, base names only), then the regular loader. An archive
inside the archive is also opened, one level down and with the same limits,
when no exam file sits next to it.

The guards live in the core script (`embedPortOk`, `embedOpenMsg`) and are covered
by `tests/archive.test.js`.

## Updating libarchive

The WebAssembly module and its JavaScript glue come from the npm package
`libarchive.js` and are embedded by `scripts/vendor-libarchive.py`, which checks
the version and sha256 of the input files. To update: download the new package
(`npm pack libarchive.js@<version>`), review its changes, update `VERSION` and the
hashes in the script, run it, run `python3 scripts/update-csp-hashes.py`, and test
real ZIP and RAR exams before opening the pull request.
