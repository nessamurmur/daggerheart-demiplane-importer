# Release checklist

For maintainers cutting a new release of `daggerheart-demiplane-importer`.

- [ ] **Run local verification checks**
  - `pnpm typecheck`
  - `pnpm test`
  - `pnpm verify`
  - `pnpm build`
  - `node scripts/check-package-readiness.mjs` must report `0 error(s)`.

- [ ] **Produce the release ZIP**
  - `pnpm build` writes `artifacts/module.json` and `artifacts/daggerheart-demiplane-importer-<version>.zip`.
  - The ZIP contains exactly one top-level folder, `daggerheart-demiplane-importer/`, with `module.json` at `daggerheart-demiplane-importer/module.json`.

- [ ] **Confirm `module.json` URLs match the release layout**
  - `manifest`: `https://github.com/nessamurmur/daggerheart-demiplane-importer/releases/latest/download/module.json`
  - `download`: `https://github.com/nessamurmur/daggerheart-demiplane-importer/releases/download/v<version>/daggerheart-demiplane-importer-<version>.zip`
  - `scripts/release-manifest.mjs` and `node scripts/check-package-readiness.mjs` enforce these values.

- [ ] **Tag the release from `main`**
  - `module.json` and `package.json` both carry the same plain `MAJOR.MINOR.PATCH` version (no leading `v`).
  - After the version-bump pull request merges, push tag `v<version>` from `main`.
  - `.github/workflows/release.yml` runs on any `v*` tag push and creates the GitHub release.

- [ ] **Pass the release-candidate gate**
  - Any pull request that bumps `version` in `module.json` and `package.json` is a release candidate.
  - It must pass end-to-end live Foundry verification and fix every critical issue before merge.
  - Follow `docs/review/evidence-contract.md` for the required `## Live evidence` block.
