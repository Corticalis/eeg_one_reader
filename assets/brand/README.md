# Corticalis brand assets

Source: Corticalis visual identity guide ("Corticalis - Branding", 2025).

| File | Use |
| --- | --- |
| `corticalis-signature.svg` | Preferred signature (symbol + wordmark), extracted as vectors from the guide. In the app it is inlined in the supporter screen with a white wordmark on navy. |
| `corticalis-symbol.svg` | Symbol only. |
| `dm-sans-latin-wght-normal.woff2` | DM Sans variable font, Latin subset (SIL Open Font License 1.1, see `DMSans-OFL.txt`). Embedded in `app/index.html` as a `data:` URL, which is why the CSP allows `font-src 'self' data:`. |

## Palette

| Token | Hex | Used for |
| --- | --- | --- |
| `--navy` | `#243551` | Header, text, supporter screen |
| `--slate` | `#4a6080` | Accent (toggles, focus), "Abrir exame" button |
| `--gold` | `#b2a480` | Header rule, title highlight, Anonymize switch |
| `--cream` | `#efe8dc` | Backgrounds (lightened to `#f6f2eb`) |
| `--graphite` / `--grey` | `#414447` / `#606873` | Secondary text |
| `--coral` | `#ff6b6b` | Progress bar on the supporter screen |

The trace area (paper, grid, traces, red markers, blue measurements) keeps its
clinical colors on purpose, and "Exportar telas" / "Gerar PDF" keep their
green-teal color by the owner's earlier choice.

## Typography

The app uses **DM Sans** for the whole interface (owner's choice, 2026-11-30).
The brand guide's typefaces (Luxora Grotesk, a commercial font, and Bellota
Text) are not used. Monospaced data (timestamps, channel labels) keeps the
system monospace font.

## Favicon

`favicon.svg` is an original design for this project: a gold (#b2a480) EEG
trace inside a navy (#243551) circle. It is simple enough to stay legible at
16 px and reads on both light and dark browser tabs.

Embedded in `app/index.html` as a `data:` URL, which is why the CSP allows `font-src 'self' data:`. |

## Palette

| Token | Hex | Used for |
| --- | --- | --- |
| `--navy` | `#243551` | Header, text, supporter screen |
| `--slate` | `#4a6080` | Accent (toggles, focus), "Abrir exame" button |
| `--gold` | `#b2a480` | Header rule, title highlight, Anonymize switch |
| `--cream` | `#efe8dc` | Backgrounds (lightened to `#f6f2eb`) |
| `--graphite` / `--grey` | `#414447` / `#606873` | Secondary text |
| `--coral` | `#ff6b6b` | Progress bar on the supporter screen |

The trace area (paper, grid, traces, red markers, blue measurements) keeps its
clinical colors on purpose, and "Exportar telas" / "Gerar PDF" keep their
green-teal color by the owner's earlier choice.

## Typography

The app uses **DM Sans** for the whole interface (owner's choice, 2026-11-30).
The brand guide's typefaces (Luxora Grotesk, a commercial font, and Bellota
Text) are not used. Monospaced data (timestamps, channel labels) keeps the
system monospace font.

## Favicon

`favicon.svg` is an original design for this project: a solid head in profile
with two electrodes (gold dots) and EEG traces. It is simple enough to stay
legible at 16 px and has no background box. Navy head with cream traces in
light mode; colors invert (cream head, navy traces) when the browser is in dark
mode, via `prefers-color-scheme` inside the SVG.

Embedded in `app/index.html` as `data:` URIs:

- `<link rel="icon" type="image/png" sizes="32x32">`: PNG fallback for browsers
  without SVG favicon support
- `<link rel="icon" type="image/svg+xml">`: the SVG above
- `<link rel="apple-touch-icon">`: 180x180 PNG, icon on white (iOS needs an
  opaque square and adds its own rounded mask)

All load under the existing CSP (`img-src data:`). If you change `favicon.svg`,
regenerate the PNGs and re-embed all three in the `<head>`.

Do not use stock icons (Adobe Stock, Flaticon, etc.) here without a license
that allows it.
