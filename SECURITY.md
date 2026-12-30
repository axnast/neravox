# Security

Neravox is a static, client-side web app: there is no server, no account, and no
upload path. Design data stays in the browser tab. That shapes what "security"
means here:

- **Dependencies.** The shipped bundle has no runtime dependencies; everything
  in `devDependencies` is build- and test-time only. Dependabot watches npm and
  GitHub Actions monthly, and CI runs `npm audit --audit-level=high`.
- **Supply chain.** The build is reproducible from `package-lock.json`. CI and
  deploy use pinned Action major versions.
- **The published site.** `deploy.yml` publishes only after CI passes on the
  same commit, and smoke-tests the live URL after publishing.

## Reporting

If you find a problem — a dependency with a known CVE, a way for a crafted STL
or grid input to hang the tab, or anything that contradicts the no-upload claim —
open an issue at <https://github.com/axnast/neravox/issues> or email
kamalsushanta@gmail.com. Please don't open a public issue for anything that
could be exploited before it's fixed; email first.

There is no bug bounty. This is a single-maintainer project; expect a reply
within a week.
