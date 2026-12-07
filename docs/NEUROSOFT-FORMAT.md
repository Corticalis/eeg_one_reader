# Neurosoft `.nspack` format notes

Neurosoft acquisition software (Neuron-Spectrum amplifiers, "Neurosoft EEG")
exports an exam as a single `.nspack` file. The user selects that file; the
reader also accepts the same content unzipped (a folder with `Neurosoft.DB`
and the `NSData` files).

These notes come from one real exam (software "Versão 2.0.26.1 de 22/03/2023
(64-bit)", 500 Hz, 20 minutes, no video) and from an EDF and a PDF exported
from it by the Neurosoft software. No vendor software was decompiled or
disassembled, and no third-party code was copied: the zip, SQLite and
BinaryFormatter readers are small fresh implementations based on the public
format specifications (PKWARE APPNOTE, the SQLite file format page and
Microsoft's [MS-NRBF]).

## Container

`.nspack` is a zip archive (deflate, Zip64 records, UTF-8 names):

| Entry | Content | Used |
|---|---|---|
| `Neurosoft.DB` | SQLite 3 database: patients, exams, users, sync data | yes, for patient and exam date |
| `NSData/<guid>_NeuroSoft.EEGPlugIn.EEGCheckupData.<n>` | .NET BinaryFormatter streams: recording montage, events, channel descriptors | yes |
| `NSData/<guid>_NeuroSoft.EEGPlugIn.DBStreamCurve.<id>.nscurve` | One channel's samples | yes |
| `NSData/<guid>_Checkup.0` | Exam root object (lists the other items, software version) | no |
| `NSData/<guid>_NeuroSoft.EEGPlugIn.EEGCheckupSettings.<n>` | Acquisition settings and display montages | no |
| `NSData/<guid>_Journal*.object`, `...CheckupData.<n>`, `...SynchrVideoCurvePoints.<n>`, `...PolySomnographyCheckupData.<n>` | Exam tree icons, report templates, video sync, PSG data | no |

`<guid>` is the exam's GUID. If an archive holds more than one exam the reader
opens the first and says so. Entries are inflated with the browser's own
`DecompressionStream('deflate-raw')`; nothing is downloaded.

## `EEGCheckupData`

The file is several MS-NRBF streams written back to back (each starts with a
`SerializedStreamHeader` record and ends with `MessageEnd`):

1. `NeuroSoft.EEGPlugIn.EEGCheckupData`. Its `registrationMontage` is a
   `MontageHead` whose `links.ListItems` hold one `MontageLink` per recorded
   EEG channel, with `activeElectrod.name` and `passiveElectrod.name`.
   Polygraphic inputs are links with a `polyChannel` (`name` `E1`…`E8`); a
   link in any montage of the file may carry `newName` (in the sample, `E1` is
   renamed `ECG`, the label the vendor EDF uses).
2. `NeuroSoft.Curves.CurveSet`: `ItemNames` lists the channel streams
   (`NeuroSoft.EEGPlugIn.DBStreamCurve.<id>`), and `points.ListItems` holds
   the events (below).
3. One `NeuroSoft.EEGPlugIn.DBStreamCurve` per channel: `Properties.Text`
   (label), `frequency` (Hz), `dataLength` (samples, Int64), `units`
   (1 = volts), `type` (6 = EEG, 1 = polygraphic, 8 = `PG`, absent for
   temperature and DC inputs) and `hardwareChannel`. `Properties.Inverse` is
   true for every channel in the sample (the program draws negative up, as the
   reader does).

When `SeparateItems` says `True` for an item, it is stored in its own zip
entry named `<guid>_<item>`; the reader looks there too.

## `.nscurve`

Raw float32 little-endian samples in **volts**, `dataLength` values, no
header. The reader multiplies by 10⁶ and shows µV. The sample's 31 curves are
22 EEG inputs (`FP1 F3 C3 P3 O1 F7 T3 T5 FZ PZ A1 FP2 F4 C4 P4 O2 F8 T4 T6 FPZ
CZ OZ`), `E1`–`E4`, `Temperature`, `PG`, one unnamed input and `DC1`/`DC2`.
The reader keeps EEG and polygraphic curves, and leaves out EEG curves that
span less than 5 µV over the whole exam (electrode not connected: `FPZ` and
`OZ` in the sample, which also flat-line in the vendor EDF) and polygraphic
curves that are flat (`E2`–`E4`). `Temperature`, `PG` and `DC` carry no usable
signal in the sample and are not shown.

### Scale, polarity and reference

The sample was recorded with the "Monopolar 21" montage: each left electrode
and `FZ`, `PZ` against A1, each right electrode and `CZ`, `FPZ`, `OZ` against
A2, and the curve labeled `A1` is A1 − A2. The reader turns this into one
common reference, the mean of the ears: channels against A1 get
+(A1 − A2)/2, channels against A2 get −(A1 − A2)/2, and the `A1` curve gives
the A1 (= +(A1 − A2)/2) and A2 (= −(A1 − A2)/2) channels. Every derivation of
the recording montage comes back exactly (for example Fp2 − A2), and cross-side
derivations such as Fz − Cz are correct too. When all EEG channels share one
reference the data are kept as stored; when the references differ in a way the
reader cannot bridge, it warns that derivations between them may be wrong.

This is **confirmed** against the EDF that the Neurosoft software exported from
the sample (labels `FP1-A1`, `FP2-A2`, …, `FZ-A2`, `CZ-A1`, `ECG`; filtered
0.5–70 Hz with a 50 Hz notch): after band-passing both at 3–25 Hz, every EEG
derivation matches with r ≈ 0.998, gain 0.995 and zero lag, with the same
sign, including the cross-side `FZ-A2` and `CZ-A1`. The EDF's ECG (in mV) is
the `E1` curve (r ≈ 0.99).

## Events (`CurveSet.points`)

Each point has `time` (seconds from the start of the signal), `type`
(`CurvePointType.value__`), `name`, `systemTime` (a .NET `DateTime` as raw
64-bit data: ticks of 100 ns since 0001-01-01 plus 2 kind bits; here local
time) and `stimulationFrequency`. Types seen in the sample:

| Type | Meaning | Shown as |
|---|---|---|
| 998 | Start of a functional test (`Olhos fechados`, `Fotoestimulação`) | its name |
| 999 | End of a test (`Final do teste 'X'`) | `Fim: X`, unless another test starts within 1 s |
| 4 | Stimulus train start (`Estimulador por flash ambos, 50 ms, 6 Hz`) | `Foto 6 Hz` |
| 1 | Stimulus train end (`Sem estimulação`) | not shown |
| 1009 | Impedance check | its name, unless at time 0 (before recording) |
| 15001 / 15002 | Start / stop recording | used for the clock and pauses |
| 15004–15010 | Display settings (montage, scale, speed) | not shown |
| 10001 | Each flash (no name) | not shown |
| 13001 | Each detected heartbeat (no name) | not shown |

Other named points (types below 15000) are shown with their name.

### Clock and pauses

The `systemTime` of the first `Iniciar registro` (15001) point is the wall
clock at sample 0 (09:01:20.7 in the sample; the vendor EDF says 09:01:21 and
the PDF footer 09:01). A later 15001 whose time is more than 1.5 s past the
expected one marks a pause (`Pausa N s`). Without a 15001 point the reader uses
`Exams.ExamDate` (UTC) plus `Exams.TimeZoneOffset` (ticks) from the database,
which is when the exam record was created.

## `Neurosoft.DB`

SQLite 3, UTF-8. The reader walks the table B-trees itself (with overflow
pages) and reads only:

- `Patients`: `LastName`, `FirstName`, `MiddleName` (shown in that order; the
  sample keeps the full name in `LastName`), `Sex` (1 = male, confirmed; 2 is
  taken as female), `Birthday` (`YYYY-MM-DD …`).
- `Exams`: `ExamDate`, `TimeZoneOffset`, `PatientId`.

Rows with `Trashbin` set are ignored. Other fields (phones, address, doctor,
diagnosis) are not read.

## Not covered yet

- Video-EEG exams (`AllowVideoEEG`), PSG and evoked-potential data in the same
  archive.
- `units` other than 1, and sample rates that differ between channels (those
  channels are skipped with a warning).
- Other recording montages (for example against a common `Ref` electrode)
  have not been seen in a real file.
