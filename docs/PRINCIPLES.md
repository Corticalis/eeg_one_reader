# Product and privacy principles

These rules come from the project owner and apply to every change.

## Privacy (LGPD)

- The app is public and has **no sign-up or authentication**.
- Everything runs **locally in the browser**. No exam, patient or usage data
  leaves the device: no backend, no analytics, no external fonts or CDNs.
- Exam data is not persisted. Only harmless preferences (such as the Anonymize
  switch) may be stored in `localStorage`.
- The qEEG view is visualization only.

## No medical reports

- The app **does not generate medical reports (laudos)** or diagnostic
  conclusions. This keeps it from being classified as a medical device
  (SaMD/ANVISA) and preserves the value of Corticalis.
- Users who need reports are encouraged to create a Corticalis account.

## Corticalis

- The app was created by Dr. Marcelo de Assis. Corticalis supports and
  maintains it.
- Corticalis marketing pieces appear only on the supporter screen shown while
  the PDF is generated, and clicking opens https://corticalis.com.br in a new
  tab.
- The start screen states that the app does not issue reports and, in a small
  credits line, names the creator, Corticalis as supporter and maintainer, and
  the contact email contato@corticalis.com.br. No other advertising appears
  there.
- The app's interface follows the Corticalis visual identity (colors and
  typography; see `assets/brand/README.md`). The Corticalis logo itself
  appears only on the supporter screen.

## PDF export

- The exported PDF **includes patient identification** on each page (name and
  exam date), because physicians can take it straight to Corticalis, unless the
  user turns on **Anonymize**.
- There is no "this is not a report" footer in the PDF, by the owner's choice.
- On screen, the app does state that it is a study tool: a first-run notice
  ("Li e concordo") says it does not generate reports, is not a medical device
  and does not replace the device's official software, and a small fixed
  footer reads "Material de estudo · não é laudo". The PDF stays without it.

## Audience

Physicians who read exams and export the PDF to Corticalis, as well as
non-physicians.
