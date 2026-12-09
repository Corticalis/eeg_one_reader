# Neuromap / Neurotec format notes

These notes describe how the reader opens Neuromap (Neurotec) exams. Everything here was
worked out from the bytes of real exams; no vendor code or documentation was used.

## Exam folder

Neuromap keeps each exam in `C:\NeuromapEQSA260\EXAMES` (`D:\Neuromap40i\Exames` on the 40i) as a set of files that share the
patient's name as the stem:

| File | Content |
|---|---|
| `.EX0`, `.EX1`, … `.EXn` | Signal. A short exam has only `.EX0`; a longer one is split into one file per phase (for example wake, hyperventilation, eyes open/closed, photic stimulation). Numbers can go past 9 (`.EX10`, `.EX11`, …). |
| `.evt` | Events typed during the exam (for example "TOSSE"). |
| `.fas` | Phase names and the file each phase lives in. |
| `.xml` | Patient record (name, birth date, sex, referral). |
| `.TXT` | The same patient record as plain text (not read). |
| `.fft` | Epochs picked for the Neuromap power map (optional). |

## Signal files (`.EX0` … `.EXn`)

All segment files have the same layout:

- A header (92 bytes in the samples) with the patient's name, birth date (`ddmmyyyy`) and sex.
- Then 1-second blocks of 16,400 bytes: a little-endian `float64` OLE date (wall-clock time of
  the block), 4 zero bytes, the ASCII text `001`, one byte, and 256 frames of 64 bytes.
- Each frame holds 26 little-endian `int16` values (Fp1 Fp2 F3 F4 F7 F8 C3 C4 T3 T4 P3 P4 T5 T6
  O1 O2 Fz Cz Pz Oz A1 A2 CA1 CA2 CA3 DC) followed by padding the reader does not use: frames
  are 64 bytes (32 words, blocks of 16,400 bytes) in the classic Neuromap and 112 bytes (56
  words, blocks of 28,688 bytes) in the **Neuromap 40i**, whose export lives under
  `Neuromap40i/Exames/`. The reader picks the frame width as the smallest divisor of the block
  that gives 128 to 1,024 frames per block and has signal in the channel words of nearly every
  frame; a narrower width would read the padding as frames.
- Scale: 500 / 8191 µV per count. Sampling rate: 256 Hz (from the block times).

### Checked against Neuromap's own exports

For the sample exam, Neuromap also exported an EDF and a PDF printout:

- The EDF declares the same scale (±250 µV over digital −4096…4095, that is 500 / 8191 µV per
  count), 30 signals at 256 Hz and 1,820 one-second records. The 25 channels the reader shows
  match the EDF sample by sample over the whole exam (largest difference 0.031 µV, half a count,
  from the EDF's rounding; zero lag), so the segment order and joins are the same as Neuromap's.
- Every PDF page header gives the elapsed signal time ("Página 00:16:09") next to the clock
  time of its first second. All nine distinct pages map to the same clock time in the reader,
  including pages after the pauses between segments.

The same check was repeated on a Neuromap 40i exam (112-byte frames, single `.EX0` with two
pauses inside it): its EDF matches the reader on all 25 channels sample by sample (same
half-count rounding, zero lag; the channel order and the 500 / 8191 µV scale are the same as
the classic Neuromap), and the seven distinct page times of its PDF printout match the reader's
clock, including after the pauses.

The block times are what tie the segments together. The reader sorts the segments by their
first block, concatenates the signal, and marks every gap longer than 1.5 s as a "Pausa N s"
event. In the sample, the 13 segments cover 30 min 20 s of signal spread over 39 min, with
pauses between phases and two pauses inside the last segments. The time axis shows real
clock time across those pauses.

## Events (`.evt`)

Each record is a sequence of length-prefixed Latin-1 strings and integers:
`[date dd/mm/yyyy] [time hh:mm:ss] [segment file name] uint32 seconds, uint32 (unknown),
[text] uint16 (unknown)`.

The date and time are used to place the event. In the sample, one event names `.EX1` with
334 s, but its time (08:43:47) is 334 s into `.EX0`; the clock time matches the exam, so the
reader trusts it. When the time is missing or falls outside the recorded signal, the reader
uses the seconds counted from the start of the named segment.

## Phases (`.fas`)

A uint16 count, then for each phase: `[name] [segment file name] uint16 end`, where *end* is
the second, inside that segment, where the phase ends. A phase starts where the previous phase
in the same file ended, or at the start of its file. Older single-file exams list every phase
against `.EX0` with growing end times; split exams list one phase per file.

## Export (`.exp`)

Neuromap's export tool writes one `.exp` file per exam (for example
`NRTEXAME04122026093341.exp`, the export date and time). It is a regular zip archive:

- It starts with the 4-byte `PK\x07\x08` marker, then plain local file entries.
- Entries are stored without compression and with UTF-8 names under
  `NeuromapEQSA260/EXAMES/`. The export also adds a `Readme.log` that records the source
  and destination folders and whether video or screen captures were included.
- Every offset in the central directory (and the central directory offset in the end record)
  is 1,024 bytes too high. The reader works out that constant from where the end record
  actually is (`end record position − central directory size − central directory offset`)
  and applies it to every entry, falling back to the raw offset if no entry header is found.

The reader opens the `.exp` without loading it whole: it reads the central directory and
slices out only the exam files (`.EXn`, `.evt`, `.fas`, `.xml`, `.fft`), so a video included
in the export is skipped. Deflate entries are also supported in case a later version
compresses them. Password-protected exports are refused with a message asking for a new
export without a password.
