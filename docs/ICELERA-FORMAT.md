# iCelera `.DAT` format notes

The iCelera EEG (WA Tecnologia, Brazil) stores each exam as a `.DAT` file plus a
Microsoft Access `.mdb` file with the same base name. The reader takes the signal
from the `.DAT` and the page times and recording modes from the `.mdb`. These notes were derived by inspecting exam files; no vendor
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

Some recordings (seen with the signature `WA TECNOLOGIA - 1.O`, letter O) carry extra
bytes right after the birth date, so the record count and the channel table move
forward (in one real exam by 11 bytes: channels start at 422). The reader therefore
looks for the first valid channel record from byte 411 on, and reads the record
count from the 8 bytes that start 16 bytes before it. The data offset rule below
uses that start instead of 411; in that exam it fits the file size exactly.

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

## `.mdb` (Access 2000+, Jet 4)

The app has a small built-in Jet 4 reader (`readMDB`). It does not use the system
catalog: it finds each table by its column names on the table-definition pages and
collects its rows from the data pages that point back to that definition. Indexes,
long memo and OLE values are not read.

Tables used:

- `tbl_Paginas`: one row per 1-second page (`NumPag`, 0-based). `Horario` is the wall
  time (time of day only), `TickIni` a millisecond counter, `CodAtribGrav` the
  recording mode, `FreqFoto` the photic frequency.
- `tbl_CadAtribGrav`: names of the recording modes (eyes open, eyes closed, photic
  stimulation, hyperventilation, sleep...).
- `tbl_DadosExame`: `DuracaoPagina` (page length in seconds, 1 so far) and
  `PosInicio` (1-based offset of the signal in the `.DAT`).

How the reader uses them:

- The exam starts at the `Horario` of page 0, which can differ from the `.DAT` header
  time (39 seconds later in the sample exam).
- When `TickIni` jumps more than 1.5 s between pages, the recording was paused. The
  clock skips that time and a "Pausa N s" event is added.
- Each change of `CodAtribGrav` adds an event with the mode name, and each change to a
  non-zero `FreqFoto` adds "Foto N Hz".

On the sample exam the resulting times and events match the vendor's own event list.
Without the `.mdb`, the reader falls back to the header time and shows a notice.

## Known gaps

- `tbl_Eventos` and `tbl_Comentarios` (events and comments marked by the user in the
  vendor software) are not read yet; the sample exam had none.
