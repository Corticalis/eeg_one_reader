# Public release runbook

Steps to publish this repository under the `corticalis` GitHub organization.
Most of them are settings that only an organization owner can change.

## 1. Before publishing

- [ ] Corticalis (and its agency, for the ad illustrations) agrees that the
      logo and the pieces in `assets/marketing/` become publicly downloadable.
      They stay all rights reserved (see `TRADEMARKS.md`).
- [ ] GitHub account email is private:
      <https://github.com/settings/emails> → **Keep my email addresses private**.
      Otherwise squash merges made in the web UI carry the personal email.
- [ ] This pull request (license, trademarks, contributor docs) is merged.

## 2. Publish with a clean history (recommended)

The private repository's history contains a stock icon without a license
(pull request #7) and the owner's email in commit metadata. GitHub keeps a copy
of every pull request even if history is rewritten, so the safe path is a new
public repository that starts from a single commit.

1. In the `corticalis` organization, create a new **public**, **empty**
   repository (no README, license or .gitignore).
2. From a clone of the private repository, push one commit with the current
   files (replace `NEW_REPO`):

   ```sh
   git clone https://github.com/bzmonn/web_eegreader leitor-eeg-public
   cd leitor-eeg-public
   git checkout --orphan public
   git commit -m "Initial public release"
   git remote add public https://github.com/corticalis/NEW_REPO.git
   git push public public:main
   ```

3. Archive the private repository (Settings → General → **Archive this
   repository**) and keep it private as a record.

Alternative (keeps the history and pull requests): transfer the private
repository to the organization (Settings → General → **Transfer**) and then
make it public. Only do this after accepting that pull request #7 and its stock
icon become public.

## 3. Settings for the public repository

**General**

- Pull requests: allow **squash merging** only; enable **Automatically delete
  head branches**; leave **Allow auto-merge** off.
- Features: turn off Wiki and Projects unless needed.

**Rules → Rulesets → New branch ruleset** (`protect-main`, Active, target the
default branch, empty bypass list):

- Restrict deletions; Block force pushes; Require linear history.
- Require a pull request before merging, allowed merge method **Squash**.
  - **Required approvals: 0** while there is a single maintainer (nobody can
    approve their own pull request).
  - When a second maintainer joins: set **Required approvals: 1**, enable
    **Require review from Code Owners** and **Dismiss stale approvals**.
- Require status checks to pass, **up to date** with the base branch:
  `Check app and build Amplify package`.

**Actions → General**

- Fork pull request workflows from outside collaborators: **Require approval
  for all outside collaborators**.
- Workflow permissions: **Read repository contents and packages
  permissions**; leave "Allow GitHub Actions to create and approve pull
  requests" off.

**Code security**

- Enable **Private vulnerability reporting**, **Dependabot alerts**,
  **Secret scanning** and **Push protection**.

## 4. Adding a maintainer

1. Settings → **Collaborators and teams** → **Add people**, role **Admin** on
   this repository only. Organization membership as a regular member is enough;
   they do not need to be an organization owner.
2. Add their GitHub handle to `.github/CODEOWNERS` in a pull request.
3. Update the `protect-main` ruleset as described above (1 approval, code
   owners). From then on each maintainer approves the other's pull requests.
   Pull requests opened by AI assistants on a maintainer's behalf count as that
   maintainer's, so the other maintainer approves them.

## 5. Reconnect AWS Amplify

1. Install the **AWS Amplify** GitHub App on the `corticalis` organization and
   give it access to the new repository.
2. In Amplify, open the app → **App settings → General settings** and use
   **Reconnect repository** to point it at the new repository, branch `main`.
   If that option is not available, create a new Amplify app from the new
   repository, move the custom domain `leitoreeg.app` to it (remove it from the
   old app first) and then delete the old app.
3. Check that the app still has **no service role**, **previews are off**, and
   the redirects include the `www` → root rule (see `docs/DEPLOYMENT.md`).
4. Open https://leitoreeg.app and confirm the CSP headers (securityheaders.com
   should grade A+).

## 6. After publishing

- AGPL section 13: the site links to its source code from the start-screen
  credits ("Código aberto (AGPL-3.0): GitHub" →
  https://github.com/Corticalis/eeg_one_reader). Keep that link if the
  repository moves.
- Update links in `README.md` and `docs/DEPLOYMENT.md` if anything still points
  to the old repository.
