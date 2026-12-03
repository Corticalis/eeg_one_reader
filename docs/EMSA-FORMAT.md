# EMSA exam format (`.PLG` + `.HOR` + `.LBK`)

Notes on the files written by EMSA Equipamentos Médicos EEG software (version 4.6.0.12
in the sample exam). The reader opens the signal from the `.PLG`, the segment times
from the `.HOR` and the marks from the `.LBK`. These notes were derived by inspecting
one exam and cross-checking with the EMSA reader in
[BioSig](https://biosig.sourceforge.net/) (`biosig4c++/biosig.c`); no vendor software
was decompiled or disassembled.

An exam is a set of files with the same base name: `.PLG` (signal), `.HOR`, `.LBK`,
and `.OBS`, `.PPM`, `.PSL` (empty in the sample exam, not read).

## `.PLG` header (1024 bytes)

Strings are Pascal-style: one length byte, then Latin-1 text.

| Offset | Field |
|---|---|
| 0 | Signature `PBJ` |
| 3 | Number of channels (byte), including the status channel |
| 4 | Exam number (uint32) |
| 8 | Sequence number (byte) |
| 9 | Sampling rate in Hz (uint16) |
| 11 | Patient name (Pascal string) |
| 169 | Birth date `yyyymmdd` (Pascal string) |
| 203 | Sex (`M`/`F`) |
| 204 | Handedness (`D` right, `E` left) |
| 205 | Exam date `yyyymmdd` (Pascal string) |
| 214 | Exam creation time `hh:mm:ss` (Pascal string) |
| 309 | Manufacturer (Pascal string) |

## Channel headers (512 bytes each, starting at 1024)

| Offset | Field |
|---|---|
| 0 | Channel index |
| 1 | Type: `E` EEG, `F` photic/status channel |
| 8 | Unit exponent (int16, −6 = µV) |
| 10 | Label (Pascal string), e.g. `Fp1`, `A1`, `FOTO` |
| 40 | Type name (Pascal string), e.g. `EEG` |

Other fields (for example the values 1000 and 8000 at offsets 22 and 24) are not
understood yet and not used.

## Signal

Samples start at `1024 + 512 × channels` as little-endian int16, **multiplexed**:
sample 1 of every channel, then sample 2 of every channel, and so on. (BioSig reads
the data in blocks of `fs/10` samples per channel; on the sample exam that gives a
noisy trace, while the multiplexed layout gives smooth EEG with lag-1 autocorrelation
0.95 against 0.56.) The sample exam has 23 channels at 200 Hz: the 10-20 electrodes
plus Oz, A1, A2 and `FOTO`.

### Scale and polarity

The reader uses **0.1 µV per unit**, the factor BioSig uses for this format. It has
not yet been checked against a printout from the EMSA software. Stored values are
drawn as they are (negative up): eye blinks show the expected downward deflection in
`Fp1-F7` and `Fp2-F8`.

### Status channel (`FOTO`)

The channel of type `F` holds a recording-mode code, and −32764 for the 15 ms of each
flash during photic stimulation. Codes seen in the sample exam, with the reader's
names:

| Code | Name | Evidence |
|---|---|---|
| 0 | (none) | first segment, before the protocol starts |
| 1 | Olhos abertos | alternates with 8; less occipital alpha |
| 8 | Olhos fechados | alternates with 1; more occipital alpha |
| 4 | Fotoestimulação | flashes present; matches the `.LBK` photic marks |
| 2 | Hiperpneia | about 4 minutes, right after photic stimulation |
| 3 | Pós-hiperpneia | about 100 s, right after code 2 |
| 9 | shown as "Modo 9" | last 20 minutes, meaning unknown |

The names for 1, 8, 2 and 3 are inferred and should be confirmed against the EMSA
software. The reader adds an event at each code change and turns the flashes into a
`Foto` marker trace.

## `.HOR`

Text, one line per recorded segment: `ssssss|hhmmss`, the second within the `.PLG`
where the segment starts and its wall-clock time. Recording pauses fall between
segments. The reader builds the clock from these lines and adds a "Pausa N s" event
when the wall-clock gap exceeds the signal gap by more than 1.5 s. Times that go back
by more than a minute are taken to be after midnight.

## `.LBK`

Marks, 69 bytes each: start time (Pascal string `hh:mm:ss`), end time (same), text
(length byte 40 and 40 characters, space padded) and 10 bytes not used. In the sample
exam the marks are the photic frequencies (`Freq. Foto: 05,0 Hz` and so on). Times are
wall-clock and are placed in the `.HOR` segment that contains them. On the sample exam
the first photic mark lands 0.27 s before the first recorded flash.

## Known gaps

- Scale not yet confirmed against the vendor printout.
- Meaning of status code 9 and of the unread channel-header fields.
- `.OBS`, `.PPM` and `.PSL` were empty in the sample exam.
