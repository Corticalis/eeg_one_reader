## What changed

<!-- Short description of the change and why. -->

## How it was tested

<!-- e.g. opened the synthetic example, opened a real .dat exam locally, recorded a screen (G), exported the PDF. -->

## Checklist

- [ ] `python3 scripts/update-csp-hashes.py` was run and `customHttp.yml` is committed (CI checks this)
- [ ] The app still makes zero network requests and keeps all data on the device
- [ ] No exam files, PDFs or screenshots with patient data are included
- [ ] The app still does not produce a medical report (laudo) or diagnostic conclusions
