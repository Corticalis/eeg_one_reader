# Nihon Kohden `.EEG` format notes

Nihon Kohden acquisition systems (EEG-1100/1200/2100 series, Neurofax, with
amplifiers such as the JE-921A) keep each study as a set of files that share
one 8-character name, for example `AB12CD3X.EEG`. The user opens the exam
folder (or selects the files together). The reader uses four of them:

| File | Content | Used |
|---|---|---|
| `.EEG` | Signal and data block headers | yes |
| `.21E` | Electrode code table (text) | yes, for channel names |
| `.LOG` | Event log (text events with times) | yes, as annotations |
| `.PNT` | Patient and study fields | yes, name, sex and birth date |
| `.CMT`, `.CN2`, `.BFT`, `.11D`, `.EVT`, `.reg`, `DskUUID.vol` | Comments, sensor setup, display montages, trigger table, a dump of the acquisition PC's settings, disk id | no |

These notes come from one real study (EEG-1100C V01.00 software, JE-921A
amplifier, 43 inputs at 200 Hz, 21 minutes, no video) and from the public
descriptions of the format in MNE-Python (`mne/io/nihon`, BSD-3) and
EDFbrowser's converter. No vendor software was decompiled or disassembled, and
no code was copied; the reader is a fresh implementation. All integers are
little-endian.

## `.EEG`

| Offset | Size | Field |
|---|---|---|
| 0 | 16 | Version, e.g. `EEG-1100C V01.00` (also `EEG-1100A/B`, `EEG-1200A`, `EEG-2100`, `DAE-2100D`, `QI-403A`) |
| 0x40 | 14 | Study start `YYYYMMDDhhmmss` |
| 0x81 | 16 | Control block name |
| 0x91 | 1 | Number of control blocks |
| 0x92 + 20·i | 4 | Address of control block *i* |
| 0x3EE | 4 | Address of the extended block chain (0 on single-layout files) |
| 0x17FE | 1 | Always 1 (waveform block marker); used to recognize the file |

Control block at address *c*: byte *c* + 17 is the number of data blocks, and
the uint32 at *c* + 18 + 20·*j* is the address of data block *j*.

Data block at address *d*:

| Offset | Size | Field |
|---|---|---|
| d + 0x14 | 6 | Block start, BCD: yy mm dd hh mm ss |
| d + 0x1A | 2 | Sample rate in the low 14 bits (the top bits are flags) |
| d + 0x1C | 4 | Block duration in tenths of a second |
| d + 0x26 | 1 | Number of channels *n* |
| d + 0x27 | 10 · *n* | One record per channel; its first byte is the electrode code in `.21E` |
| d + 0x27 + 10·*n* | | Samples |

Samples are uint16, multiplexed: one frame per time point with *n* + 1 values
(the extra last value is a marks channel, not shown). Value - 32768 is the
signed sample. Each data block is one continuous stretch of recording; when
there are several, the gap between one block's end and the next block's BCD
start is shown as a `Pausa` annotation.

High-density systems (EEG-1200A) also fill the extended chain at 0x3EE. It
has the same structure with 64-bit addresses and 24-byte entries; its data
block holds the sample rate (uint32) at +0x28, the duration (uint32) at +0x2C,
the channel count (uint16) at +0x44 and 10-byte channel records with uint16
codes from +0x48. The reader follows this layout as MNE-Python documents it,
but it has **not been checked against a real EEG-1200A file**.

### Scale and polarity

EEG electrodes span ±3200 µV over the 16-bit range: **0.0977 µV per unit**
(6399.902 / 65535). DC inputs (codes 42–73) span ±12002.9 mV. These are the
calibrations that MNE-Python and EDFbrowser use, and they are **confirmed**
against an EDF of the sample exported by the Nihon Kohden software: its
digital samples are identical to the `.EEG` samples for every channel, and its
physical range maps them at the same 0.0977 µV per unit with the same sign.
So the reader shows the same values and polarity as that EDF. The export also
labels the channels `Fp1-Ref`, `F3-Ref`…, consistent with the recording
reference below.

## Recording reference

The amplifier records each electrode against the system reference named in
the `.21E` (`SystemReference=C3,C4`, the mean of C3 and C4). In the sample, C3
and C4 are mirror images (r = -0.98). Bipolar derivations and derivations to
A1/A2 are exact differences, so this does not affect any montage the reader
offers. Showing the stored channels as they are (the reader's raw montage)
shows them against that system reference.

## `.21E` (electrode names)

INI-style text. Lines `code=name` in `[ELECTRODE]` and `[REFERENCE]` map the
code in each channel record to a name. When the file is missing, the reader
uses the standard code table (0 Fp1, 1 Fp2, 2 F3 … 22 A1, 23 A2, 26–36 X1–X11,
42–73 DC01–DC32 …) and warns.

The sample stores 43 channels. The reader drops:

- reference channels (`[REFERENCE]`, e.g. `$A1`, `$A2`), which do not hold a
  signal;
- the ground electrode `E`, and polygraphic, DC and bipolar inputs that still
  carry their default name (`X1`…, `PG1`, `PG2`, `DC03`…, `BN1`…): labs rename
  the inputs they use (`ECG`, `SpO2`…). In the sample all of these were
  unconnected and showed only 2 µV of amplifier noise;
- renamed inputs that are flat (the app already hides flat auxiliary
  channels).

EEG electrodes are always kept, including T1 and T2.

## `.LOG` (events)

Same 16-byte version header. Byte 0x91 is the number of log blocks; the uint32
at 0x92 + 20·*i* is the address of block *i*; byte +0x12 of a block is its
event count and the events follow from +0x14, 45 bytes each:

| Offset | Size | Field |
|---|---|---|
| 0 | 20 | Text, NUL-padded |
| 20 | 6 | Elapsed time `hhmmss` |
| 26 | 14 | Wall clock `(yymmddhhmmss)` |

A second set of blocks (at index *i* + 22, present when there are at most 21
log blocks) holds the sub-second part of each event, in the same order: six
digits of microseconds at byte 24 of each 45-byte record. In the sample these
give exactly the event times of the EDF exported by the Nihon Kohden software
(for example 203.32 s and 950.06 s). Events are placed by
their wall-clock time inside the data block that contains it; the elapsed time
is a fallback. Common texts are translated: `PHOTO 3Hz` → `Foto 3 Hz`,
`EYES OPEN`/`EYES CLOSED` → `Olhos abertos`/`Olhos fechados`, `HV START`/`HV END`
→ `HV início`/`HV fim`, `REC START …` → `Início da gravação`, `IMP CHECK ON/OFF`
→ `Impedância (início/fim)`. Other texts are shown as recorded. Photic
stimulation appears only as these events; the stimulator signal is not stored
in the sample.

## `.PNT` (patient)

Same version header. Fields are label/value pairs at fixed places:

| Value offset | Size | Label | Content |
|---|---|---|---|
| 0x604 | 12 | `ID` | Patient ID |
| 0x62E | 22 | `Name` | Name (the software truncates it to 20 characters) |
| 0x64A | 8 | `Sex` | `Male` / `Female` |
| 0x660 | 12 | `Date of Birth` | `YYYY/MM/DD` |
| 0x672 | 6 | `Age` | e.g. `07M03` (years, months) |

Further fields hold physician, referring department, height, weight, clinical
history, medication and a free comment. The reader uses only name, sex and
birth date (it checks that the label sits right before each value) and does
not read the ID or the clinical fields.
