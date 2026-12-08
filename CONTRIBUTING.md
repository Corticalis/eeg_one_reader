# Contributing

## Ground rules

1. **Every change goes through Git.** Do not edit the app on the server, in the
   Amplify console, or in a shared folder. The repository is the only source of
   truth.
2. **`main` is protected.** Work on a branch and open a pull request. Never
   push directly to `main`.
3. **Only maintainers merge.** Pull requests are merged manually by a
   maintainer (see `.github/CODEOWNERS`) after review and a green CI run. When
   there is more than one maintainer, a pull request needs an approval from a
   maintainer other than its author. Automated tools and AI assistants may open
   pull requests but must never merge them or enable auto-merge.
4. **Documentation, code comments, commit messages and pull requests are
   written in US English.** Only the app's user interface (the strings people
   see on screen) stays in Brazilian Portuguese.
5. **Never commit patient data.** No exam files, exported PDFs, or screenshots
   showing a real patient. Use the built-in synthetic example for screenshots.
6. Follow the product rules in [docs/PRINCIPLES.md](docs/PRINCIPLES.md).

## Workflow

```sh
git switch main && git pull
git switch -c fix/short-description

# edit app/index.html, then refresh the CSP hashes:
python3 scripts/update-csp-hashes.py
python3 scripts/check-app.py

git add -A
git commit -m "Fix short description"
git push -u origin fix/short-description
```

Then open a pull request on GitHub and fill in the template. A maintainer
reviews and merges it.

## External contributors

Anyone can propose changes:

1. Fork the repository and create a branch in your fork.
2. Make the change and run the checks above.
3. Open a pull request against `main` and fill in the template.

For first-time contributors, a maintainer has to approve the CI run before it
starts. This is normal and protects the project.

By submitting a pull request, you agree that your contribution is licensed
under the project's license, the GNU AGPL v3.0 (see [LICENSE](LICENSE)). Do not
submit code or images you do not have the right to share, such as stock icons
or illustrations without a compatible license. The Corticalis brand assets are
not covered by that license (see [TRADEMARKS.md](TRADEMARKS.md)).

Please read the [code of conduct](CODE_OF_CONDUCT.md). Report security problems
privately as described in [SECURITY.md](SECURITY.md).

Branch names: `feat/...`, `fix/...`, `docs/...`, `chore/...`.

Commit messages: imperative mood, short first line (for example,
"Add anonymize switch to PDF export").

## Why the CSP hashes matter

The Content Security Policy in `customHttp.yml` only allows the exact inline
`<script>` and `<style>` blocks of the current `app/index.html`, identified by
their sha256 hashes. Any edit to those blocks changes the hashes. If
`customHttp.yml` is not updated, the browser blocks the scripts and the page
loads blank. CI fails the pull request when the hashes are stale.

## Testing a change

Before opening a pull request, open `app/index.html` in a browser and check:

- The synthetic example opens and scrolls.
- A real exam opens (use a local file; never commit it).
- Recording a screen (`G`), **Exportar telas** and PDF generation work.
- The browser developer tools show no network requests and no CSP errors.
