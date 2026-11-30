# iCelera `.DAT` format notes

The iCelera EEG (WA Tecnologia, Brazil) stores each exam as a `.DAT` file plus a
Microsoft Access `.mdb` file with the same base name. The reader currently opens the
`.DAT` file only. These notes were derived by inspecting exam files; no vendor
software was decompiled or disassembled.

## `.DAT` layout

All header fields are fixed-width, space-padded Latin-1 text. Offsets are in bytes.

| Offset | Width | Field |
|---|---|---|
| 0 | 50 | Signature and version, e.g. `WA TECNOLOGIA - 1.0` |
| 50 | 100 | Patient name |
| 150 | 6 | Patient code |
| 156 | 3 | Age (years) |
| 159 | 2 | Age (months) |
| 161 | 1 | Sex (`M`/`F`) |
| 162 | 5 | Height |
| 167 | 5 | Weight |
| 172 | 10 + 8 | Header date `dd/mm/yyyy` and time `hh:mm:ss` |
| 192 | 50 | Model (e.g. `CEL_EEG`) |
| 242 | 50 | Device (e.g. `iCelera 120`) |
| 292 | 92 | Photic channel code and other fields |
| 384 | 1 | Adult flag |
| 385 | 10 | Birth date `dd/mm/yyyy` |
| 395 | 8 | Number of 1-second records |
| 411 | 47 × N | Channel records (see below) |

Each channel record is 47 bytes: code (4), reference (4, `-1` = referential),
samples per record (4), label (16), channel type code (4), type name (15, e.g. `EEG`,
`FOTO_ESTIM`). The header ends one byte before the last channel record would
(`411 + 47 × N − 1`), which matches the `PosInicio` value stored in the `.mdb`.

Signal data follows the header as little-endian signed 16-bit integers, in
1-second records. Each record holds all samples of channel 1, then all samples of
channel 2, and so on. With 512 samples per record the sampling rate is 512 Hz.

## Scale and polarity

The file does not store a calibration factor. Fitting the traces of a vendor printout
(page with a 75 µV calibration bar) against the raw samples of the same page gave
**0.055 µV per unit** across 18 bipolar channels (correlation above 0.97 on every
channel). The vendor draws positive stored values upward; the reader draws negative
up, so samples are multiplied by −0.055 to look the same as in the vendor software.

## Known gaps

- The header time can be earlier than the first recorded page. In the sample exam the
  `.mdb` (`tbl_Paginas.Horario`) puts page 1 at 39 seconds after the header time, so
  clock times shown by the reader may be offset by that amount.
- Recording states (eyes open/closed, photic stimulation with frequency,
  hyperventilation) are stored per second in the `.mdb` (`tbl_Paginas.CodAtribGrav`,
  `tbl_CadAtribGrav`, `FreqFoto`) and are not read yet.
