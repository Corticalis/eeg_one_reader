# Security policy

Leitor EEG processes sensitive health data on the user's device. Please report
any suspected vulnerability or privacy issue **privately**:

- Preferred: GitHub's **Report a vulnerability** button in this repository's
  Security tab (private vulnerability reporting).
- Or email contato@corticalis.com.br.

Do not open a public issue for security problems, and never include real
patient data in a report.

Key protections:

- No backend and no network access: the CSP sets `connect-src 'none'`.
- Only the exact inline scripts and styles of the current release can run
  (hash-based CSP).
- The app cannot be embedded in other sites (`frame-ancestors 'none'`).
- No exam data is persisted. Annotations live in memory only, and the
  **Clear data** button removes the app's stored preferences.
- The AWS Amplify app has no IAM service role, so the build cannot reach other
  AWS resources, and pull request previews are disabled.
