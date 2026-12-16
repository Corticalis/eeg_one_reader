# Meditron `.mdt` format notes

The Meditron EEG software exports a whole study as a single `.mdt` file. The
user selects that one file. These notes come from inspecting one real study
(24 channels, 256 Hz, about 16 minutes) and checking it against PDF printouts
from the Meditron software. No vendor software was decompiled or disassembled.

## Container

The `.mdt` is a simple archive of the files the acquisition software keeps
per study. All integers are little-endian.

| Offset | Size | Field |
|---|---|---|
| 0 | 22 | ASCII `MEDITRONEXPORTFILEV100` (the reader checks the `MEDITRONEXPORTFILE` prefix) |
| 64 | text | Study code, NUL-padded (not used) |
| 320 | 8 | Number of entries (uint64) |
| 328 | 264 × n | Directory: file extension (256 bytes, NUL-padded, e.g. `.eeg`), then size (uint64) |

The file contents follow the directory back to back, in directory order.

| Entry | Content | Used |
|---|---|---|
| `.datest` | Patient and study XML (ISO-8859-1, Spanish tag names) | yes |
| `.eeg` | Signal | yes |
| `.inx` | One record per page: recording state and wall-clock time | yes |
| `.mon` | Montages XML: channel number, label, sample rate, display filters | yes |
| `.tmi` | `MemoryCam 2.0 Time Information`: video segments | no |
| `.aa`, `.cpapcal`, `.oxi`, `.pes`, `.bpos`, `.ph`, `.CalpH`, `.cal`, `.tcan`, `.thard` | Polysomnography settings and calibrations | no |

## `.datest` (patient)

An XML document with `anio`, `mes`, `dia` (study date), `codigo`,
`apellido`, `nombres`, `sexo` (`M`/`F`), `edad` (age in years), `ncanales`,
`doctor`, `rg`, `cpf`, `peso`, `altura` and insurance fields. This is the only
place with patient identification. The reader uses the name (shown as
`apellido, nombres`, as the Meditron printout does), sex, age and date. It does
not read the document numbers (`rg`, `cpf`).

`ncanales` (21 in the sample) counts the EEG channels the operator configured,
not the channels stored in `.eeg` (24 in the sample).

## `.eeg` (signal)

Signed 16-bit samples in pages of 2 seconds. Each page holds all samples of
channel 1, then all of channel 2, and so on:

```
page p, channel c, sample i  ->  byte offset ((p * channels + c) * fs * 2 + i) * 2
```

The channel count is the `.eeg` size divided by (pages × fs × 2 s × 2 bytes),
with the page count from `.inx`. In the sample, channel numbers map to labels
as in `.mon`: 1–22 are Fp1, Fp2, F7, F3, Fz, F4, F8, T3, C3, Cz, C4, T4, T5,
P3, Pz, P4, T6, O1, Oz, O2, A1, A2; 23 is Fpz and 24 is `FOTO` (photic
stimulator). All are referential (`referencechannel` 0).

Samples clip at -1024 and 1023, so the converter is 11 bits.

### Scale

**0.85 µV per unit**, drawn inverted (see below). Measured against printouts
of the same study made by the Meditron software at 10, 25 and 100 µV
sensitivity (15 pages, 16 bipolar channels). The PDF traces are vector paths
that plot every 4th sample. A free linear filter fitted from the file to each
plotted trace gives a gain of 0.84–0.88 µV/unit between 3 and 12 Hz, the same
at all three sensitivities, with r ≈ 0.97. A value of 1 µV/unit would make
the reader about 15% larger than the Meditron printout.

### Polarity

The Meditron printout draws larger stored values higher on the page. The
reader draws negative up (EEG convention), so it multiplies by -0.85 to show
the same picture as the Meditron software. This matches what the reader does
for iCelera.

## `.inx` (pages)

| Offset | Size | Field |
|---|---|---|
| 0 | 2 | Number of pages (uint16) |
| 2 | 2 | Unknown (`0x2064` in the sample) |
| 4 + 166 × k | 166 | Page k |

Inside each page record: bytes 2–27 hold the recording state as text
(`olhos fechados`, `olhos abertos`, `hiperventilado` in the sample), and bytes
28–59 hold the wall-clock time `hh:mm:ss`. The rest is zero in the sample.

Consecutive pages are 2 s apart. A larger jump is a pause in the recording;
the reader adds a "Pausa N s" event and keeps the clock right after it. The
jumps match the segments in `.tmi` and the page times printed in the Meditron
PDF (page numbers in the PDF start at 1). The reader shows a state change as
an event.

## Signal repair

Seen in a second study (December 2026), recorded with strong mains interference. The reader repairs the signal while opening the
file, and only when the file shows each pattern:

- **Repeated last sample.** In every page and every channel, the last sample equals the one before it. A model fit across the page
  boundary shows that the time axis is intact (512 samples per 2 s page) and that the last value was held, not inserted. The reader
  rebuilds that sample by interpolation. With strong interference the held value made a spike every 2 s.
- **Modulated mains interference.** The 60 Hz interference was amplitude-modulated at 6.000 Hz of the sample clock (the spacing stays
  6.000 Hz while the mains frequency drifts between 59.93 and 60.09 Hz). This puts lines at 60 ± 6k Hz, from about 6 Hz up to 126 Hz,
  up to 90 µV at 66 Hz. A 60 Hz notch removes only the center line, so the trace was unreadable at 0.53–70 Hz. The reader finds the
  mains frequency and the modulation spacing in the middle 32 s of the study, then fits and subtracts the lines fm + k·d in 4 s windows,
  with fm tracked per window. With a synthetic test (real low-noise channels plus the interference taken from noisy channels), the
  EEG band power is unchanged (ratio 1.00 in 1–4, 7–13, 14–16 and 20–22 Hz) and the leftover error is about 1 µV RMS.
- Short spikes 6 times per second at fixed positions in the page remain. They are in the printout of the Meditron software too, so
  they are kept. A 35–40 Hz high-cut filter makes them smaller, as in that printout (the study's `.mon` shows 0.1–40 Hz and notch 60).

The Meditron printout of that study was made at 100 µV per channel with a 40 Hz high-cut filter, which is why it looked readable
in the vendor software.

## Open questions

- How photic stimulation is stored. The `FOTO` channel is flat (-2) in the
  only sample; a study with photic stimulation is needed.
- Whether other studies use pages other than 2 s or another sample rate. The
  reader takes the sample rate from `.mon` and tries 2, 1, 4 and 10 s pages
  until the sizes match.
