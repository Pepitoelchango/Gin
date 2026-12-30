# Releasing Gin

## Current status

Gin is prepared as the scoped npm package `@pepitoelchango/gin`, version `0.1.0`, but it is **not published yet**. The repository contains the package metadata, build artifact configuration, changelog and a manual release workflow. Do not assume that `npm install @pepitoelchango/gin` works before the owner completes the first release.

This document is an owner-operated release runbook. Devin, CI automation and contributors must not request, store or use npm tokens or one-time 2FA codes.

## Owner prerequisites

Before the first release, the owner must manually verify:

1. They control the npm account `pepitoelchango` or otherwise control the `@pepitoelchango` scope. Checking that the package name currently returns 404 does **not** prove account or scope ownership.
2. npm two-factor authentication is enabled for publishing actions.
3. The local machine uses Node 24.
4. The local machine uses npm 12.2.3 for the bootstrap release:

   ```bash
   npm install -g npm@12.2.3
   npm --version
   ```

5. The working tree is clean and on the intended commit.

## First version bootstrap

Trusted publishing cannot be configured before the package exists in npm, and `npm trust` requires an existing package. Therefore the first version must be a manual owner bootstrap from a local machine. Never ask Devin or GitHub Actions to perform this bootstrap with a long-lived npm token.

1. Log in locally as the owner without sharing the resulting credentials:

   ```bash
   npm login
   ```

2. Validate the repository:

   ```bash
   npm ci
   npm run lint
   npm test
   npm run build
   npm run lint:package
   npm pack --dry-run
   npm run test:e2e
   ```

   Inspect the dry-run tarball contents before continuing. It must contain `dist/lib`, license files, third-party notices, `README.md` and `LICENSE`.

3. Only when the owner intentionally decides to publish, run:

   ```bash
   npm stage publish
   ```

   This creates a staged version rather than immediately publishing its content. For a new package npm can create a public placeholder version named `0.0.0-stage`; that placeholder does not mean the staged package contents are public. The staged contents remain unpublished until the owner reviews and approves them with 2FA.

4. Review the staged release before approval. Use the npm staged-release interface on npmjs.com and/or the npm 12.2.3 staged-release inspection commands:

   ```bash
   npm stage list @pepitoelchango/gin
   npm stage view <stage-id>
   npm stage download <stage-id>
   ```

   Confirm the package name, version, file list and tarball contents. Approval is a human decision and requires the owner's 2FA, either in the npmjs.com staged-release interface or with `npm stage approve <stage-id>` after local owner authentication. If the tarball is wrong, use `npm stage reject <stage-id>` and fix the source instead of forcing publication.

5. Do not create a git tag or GitHub release for the bootstrap unless the owner wants one only as a marker after the npm approval succeeds. A tag is not required by the prepared workflow.

The local bootstrap does not produce CI-backed provenance. That limitation is expected for the first release because trusted publishing cannot exist before the package exists.

## Configure trusted publishing after the first release

After `0.1.0` exists in npm, configure GitHub Actions trusted publishing for staged publishing only. Conceptually:

```bash
npm trust github @pepitoelchango/gin --repo Pepitoelchango/Gin --file publish.yml --allow-stage-publish
```

Do not grant `--allow-publish`. The intended relationship allows only `npm stage publish`; human approval with 2FA remains the final gate.

A newly configured trusted-publishing relationship must complete its first successful use within 2 days or it expires. Configure it only when the owner expects to use it soon, and verify the exact command syntax against the npm documentation/current `npm trust --help` before running it.

Once trusted publishing is in effect, npm generates provenance automatically for eligible GitHub Actions hosted-runner releases through OIDC. The workflow intentionally does not pass `--provenance` and does not use npm tokens or GitHub secrets for npm.

## Later releases

For each later release:

1. Open a normal PR that updates `version` in `package.json` and `package-lock.json` plus `CHANGELOG.md`.
2. Run the repository validation locally or in available automation.
3. Merge the PR through the normal review process.
4. Optionally create a git tag or GitHub release only as a human-readable marker after the corresponding npm stage is approved. Tags are not the publishing trigger.
5. When GitHub Actions is available for the repository, run **Actions → publish** manually with `workflow_dispatch` on the exact intended ref.
6. The workflow validates the checkout and runs only `npm stage publish`. It cannot publish directly.
7. A human reviews the staged tarball and approves it on npm with 2FA.

The workflow is deliberately manual. This avoids accidental publication and avoids conflict with the owner-only local bootstrap of `0.1.0`.

## Optional hardening after trusted publishing is verified

After at least one trusted-publishing staged release has been verified, the owner can consider restricting traditional token publishing in the npm package settings. Do that only after confirming the trusted publishing path works, so the package is not locked out.

## Security rules

- Never commit npm tokens, 2FA codes or owner credentials.
- Never store npm tokens in Devin or GitHub secrets for this release process.
- Never ask Devin to publish on the owner's behalf.
- Do not bypass staged review or 2FA.
- If a staged tarball looks wrong, reject or abandon it in npm, fix the repository and create a new staged release from a clean validated commit.
