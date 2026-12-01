# Natus NeuroWorks / XLTEK format notes

NeuroWorks (Natus, formerly XLTEK) stores each study as a folder of files that
share one base name. The reader uses these:

| File | Content | Needed |
|---|---|---|
| `.erd`, `_001.erd`, ... | Raw signal, one file per recording segment | yes |
| `.etc`, `_001.etc`, ... | Table of contents for each `.erd` (shows pauses) | recommended |
| `.stc` | Segment list (order and first sample stamp of each `.erd`) | recommended |
| `.snc` | Sample stamp to wall-clock time | recommended |
| `.ent` | Notes, plus the channel names (montage records) | recommended |
| `.eeg` | Patient and study information (birth date, sex) | optional |

Other files (`.epo`, `.nwtp`, `.vtc`, `.avi`, `.ent.old`) are ignored. The user
selects the whole folder; without `.ent` the channels are named `Ch1`, `Ch2`, ...

These notes come from inspecting a real study, cross-checked against the open
description of the format in the [Wonambi](https://github.com/wonambi-python/wonambi)
project (`wonambi/ioeeg/ktlx.py`, GPL-3.0), which was used only as a reference for
the per-headbox scale constants. No vendor software was decompiled or disassembled.

## Generic header (all files)

Every file starts with the same 352-byte header (little-endian):

| Offset | Size | Field |
|---|---|---|
| 0 | 16 | File type GUID. `90..93 07 0b ca 95 d7 d0 11 af 32 00 a0 24 5b 54 a5` for `.eeg`, `.erd`, `.etc`, `.ent` (first byte `0x90`, `0x91`, `0x92`, `0x93`) |
| 16 | 2 | File schema (`.erd`: 8 or 9 are supported) |
| 18 | 2 | Base schema (1) |
| 20 | 4 | Creation time, Unix seconds (UTC) |
| 32 | 80 | Patient last name |
| 112 | 80 | Patient first name |
| 192 | 80 | Patient middle name |
| 272 | 80 | Patient ID |

## `.erd` header (schema 8 and 9)

| Offset | Size | Field |
|---|---|---|
| 352 | 8 | Sampling rate (double) |
| 360 | 4 | Number of channels `n` |
| 364 | 4 | Delta bits |
| 368 | 4 × 1024 | Physical channel numbers |
| 4464 | 4 × 4 | Headbox type (first value is used) |
| 4480 | 4 × 4 | Headbox serial numbers |
| 4496 | 40 | Headbox software version |
| 4536 | 10 + 10 | DSP hardware and software versions |
| 4556 | 4 | Discard bits |
| 4560 | 2 × 1024 | Shorted flag per channel (1 = channel switched off, not stored) |
| 6608 | 2 × 1024 | Frequency factor per channel (32767 = full rate) |
| 8656 | | First sample |

## Samples

Samples are delta-compressed. Each sample has:

1. An event byte (`0x00`, or `0x01` when an external trigger such as a photic
   stimulator fired).
2. A delta mask of `ceil(n / 8)` bytes with one bit per channel (bit 0 of byte 0
   is channel 0). A set bit means a 16-bit delta, a clear bit an 8-bit delta.
   Unused bits are set.
3. One signed delta per **non-shorted** channel, in channel order. Shorted
   channels keep their mask bit but have no delta.
4. One signed 32-bit absolute value for each 16-bit delta equal to `-1`, in
   channel order. The first sample of a file stores every channel this way.

Each channel's value is the previous value plus the delta, or the absolute
value when one is given. Studies where some channels use a different
frequency factor add a byte after the event byte; the reader rejects those for
now with a clear message.

## Scale and polarity

Microvolts per unit, before discard bits, depend on the headbox type. For EEG
inputs it is `8711 / (2^21 - 0.5)`; DC inputs use `10800000 / 65536 / 64` and the
oximetry/pulse inputs `1 / 64` (see `nxFactor` in `app/index.html` for the
per-headbox channel ranges). The result is multiplied by `2^discardbits`.
For the tested study (headbox 14, discard bits 6) that is 0.2658 µV per unit.

This was checked against a PDF page printed by NeuroWorks (15 µV/mm, Double
Banana, 18 bipolar channels): fitting the printed traces to the decoded signal
gives 0.263 µV per unit across the 6–20 Hz passband, within about 1% of the
constant above.

NeuroWorks draws negative up and prints a positive raw deflection upward, so
the raw value has the opposite sign of the voltage. The reader stores
`-raw × factor`, which also matches the polarity of NeuroWorks' own EDF export.

Note: NeuroWorks' EDF export of the same study declares a physical range of
±10800 µV for 16-bit EEG channels, so its amplitudes are about 24% larger
(10800/8711) than the decoded `.erd` and the NeuroWorks printout.

## Electrode pairs

The EOG (`LOC`, `ROC`) and ECG (`ECGL`, `ECGR`) electrodes are recorded against
the common reference and carry a large mains component that only cancels in the
pair. Like the NeuroWorks montages, the reader shows them as `LOC-ROC` and
`ECG` (`ECGL − ECGR`).

## Time and segments

Each sample has a sample stamp. `.stc` lists the segments (after its own
56-byte header, 272-byte records: 256-byte name, first stamp, last stamp, first
sample number, sample count). `.etc` holds 16-byte records after the generic
header (file offset, sample stamp, sample number, sample count, reserved); a
change in `stamp − sample number` marks a pause, shown as a `Pausa N s` event.

`.snc` holds 12-byte records after the generic header: a sample stamp and a
Windows FILETIME (UTC, 100 ns since 1601). The clock of any sample comes from
the nearest earlier sync point plus the elapsed samples. Without `.snc` the
reader falls back to the creation time in the header and says so.

## Notes (`.ent`)

After the generic header, each note is a short binary prefix followed by a
NeuroWorks "key tree" text such as
`(.(."Comment", ""), (."Data", (...)), (."Stamp", 261), (."Text", "Start Recording"), ...)`.
Keys are sorted, so the note's own `Stamp` and `Text` are the last ones in the
record. Montage and gain/filter changes are skipped; start and stop of the
recording are translated. The first montage record also carries the full list
of channel names (`ChanNames`), used to label the channels.

## Patient file (`.eeg`)

Also a key tree. `BirthDate` is an OLE date (days since 1899-12-30) and `Gender`
a text such as `Male` or `Female`. Note that BW/Neurovirtual exams also use the
`.eeg` extension; when a folder has `.erd` files the reader treats it as a
NeuroWorks study.

## Not supported yet

- `.erd` schema 7 and older.
- Studies with channels at different sampling rates.
- Video (`.avi`, `.vtc`) and sleep staging (`.epo`).
