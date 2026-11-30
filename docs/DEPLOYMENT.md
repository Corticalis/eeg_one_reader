# Deploying to leitoreeg.app (AWS Amplify)

There are two ways to publish. Option A is recommended once the repository is
set up, because it removes all manual steps.

## Option A: connect Amplify to this repository (automatic)

1. In **AWS Amplify**, choose **Create new app > GitHub**, authorize access and
   pick this repository, branch `main`.
2. Amplify detects `amplify.yml`. It publishes `app/index.html` and checks the
   CSP hashes on every build.
3. Amplify reads `customHttp.yml` from the repository root, so the security
   headers always match the deployed version. Remove any headers previously
   pasted in **Hosting > Custom headers**, so they do not conflict.
4. From then on, every merge to `main` is deployed automatically.

## Option B: manual deploy (zip upload)

1. Build the package: `sh scripts/build-package.sh` (or download the
   `leitoreeg-amplify` artifact from the latest CI run on `main`).
2. In Amplify, use **Deploy updates** and drag `dist/leitoreeg-amplify.zip`.
3. In **Hosting > Custom headers > Edit**, replace the content with
   `dist/customHttp.yml` and save. Manual deploys do not read the file from the
   zip. Without this step the CSP blocks the new scripts and the page is blank.

First-time setup for a manual app: **Create new app > Deploy without Git**,
name it (for example `leitor-eeg`, environment `prod`), and upload the zip.

## Checking which version is live

The start screen shows **Versão: dd/mm/yyyy · abc1234** below the source code link.
`scripts/stamp-version.py` fills it in at deploy time (Amplify build and
`scripts/build-package.sh`) with the commit date and short hash; the link opens that
commit on GitHub. Compare it with the latest commit on `main`. If the page still shows
an older version after a deploy, it is usually the browser cache: reload with
Cmd+Shift+R (Mac) or Ctrl+Shift+R (Windows). Opening `app/index.html` straight from a
checkout shows "local (não publicada)".

The stamp lives in plain HTML between `<!--ver-->` markers, outside any script or
style, so it does not change the CSP hashes.

## Custom domain

The production domain is `leitoreeg.app`, registered with Amazon Route 53, which
also hosts its DNS zone. (A `.com.br` domain was the original plan, but it could
not be purchased.)

1. In Amplify, go to **Hosting > Custom domains > Add domain** and choose
   `leitoreeg.app` (it is listed because the zone is in Route 53).
2. Map the root (`leitoreeg.app`) and `www` to the `main` branch, and redirect
   `www` to the root.
3. Keep the Amplify-managed certificate (free). Amplify creates the validation
   and alias records in Route 53 by itself. Status usually becomes
   **Available** within 15 to 60 minutes.

Note: the whole `.app` top-level domain is on the browsers' HSTS preload list,
so it only works over HTTPS. Nothing will load until the certificate is issued.

## After publishing

- `https://leitoreeg.app` loads over HTTPS, `https://www.leitoreeg.app`
  redirects to it, and the app works (example, screen recording, PDF).
- https://securityheaders.com should grade the site A or A+.
- The site is indexable (no `noindex`). Register it in Google Search Console to
  speed up indexing.
