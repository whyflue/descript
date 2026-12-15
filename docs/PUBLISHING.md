# Publishing Plan — Visual Studio Marketplace

This document is the release plan for shipping Descript to the Visual Studio Marketplace. It covers one-time account setup, pre-release validation, building and inspecting the VSIX, publishing, post-release verification, and rollback.

The extension is free and MIT-licensed, has no runtime dependencies, no telemetry, and makes no network requests.

## 1. One-time setup

### 1.1 Marketplace publisher

1. Sign in to the [Visual Studio Marketplace management portal](https://marketplace.visualstudio.com/manage) with a Microsoft account (the same identity used for Azure DevOps).
2. Create a publisher, for example `descript-labs` (must match `publisher` in `package.json`). The publisher ID is permanent and appears in the extension URL and identifier (`<publisher>.descript`).
3. Verify the publisher's display name and contact email.
4. Create a **Personal Access Token (PAT)** in Azure DevOps → User settings → Personal access tokens:
   - Organization: **All accessible organizations** (required for Marketplace publishing; an organization-scoped token fails with 401).
   - Scopes: **Marketplace → Manage** (and **Acquire** if needed).
   - Set a short expiry and calendar a reminder to rotate it. Prefer a fresh token per release, stored only in a local secret store or CI secret; never commit it.
   - Newer `vsce` versions also support Microsoft Entra ID sign-in via `vsce login`; either flow is acceptable.
5. Log in locally (or set `VSCE_PAT` in the environment for CI):

   ```bash
   npx vsce login descript-labs
   ```

### 1.2 Manifest metadata to finalize before the first publish

`package.json` currently targets the `descript-labs` placeholder publisher (the Marketplace publisher still has to be registered); the repository/bugs/homepage URLs point to the public GitHub repository `https://github.com/whyflue/descript`. Update the publisher — and the repository URLs if the repository is moved or renamed — before publishing:

| Field | Current / action |
| --- | --- |
| `publisher` | Set to the real Marketplace publisher ID. |
| `name` / `displayName` | `descript` / `Descript` — confirm the ID is available. |
| `version` | `0.1.0` for the first release; follow semver afterwards. |
| `description` | Present; keep under the Marketplace truncation limit and lead with the value proposition. |
| `license` | `MIT`; `LICENSE` is at the repository root. |
| `icon` | `media/icon.png` (256×256 PNG, transparent background) — satisfies the ≥128×128 requirement. |
| `galleryBanner` | Dark `#0B1220` banner is set. |
| `categories` | `Visualization`, `Other`. |
| `keywords` | Present (annotations, drawing, canvas, diagram, whiteboard, notes, screenshots, visualization, code review). |
| `repository` | Set to `whyflue/descript`. `vsce` uses it to rewrite the relative README screenshot URL; update it if the repository is renamed or moved. |
| `bugs` / `homepage` | Set to the matching `whyflue/descript` issue tracker and README URL; update alongside `repository`. |
| `engines.vscode` | `^1.90.0`. Verify on the oldest supported VS Code (1.90) before release. |
| `capabilities` | Untrusted workspaces supported; virtual workspaces explicitly unsupported with a reason. |
| `extensionKind` | `["workspace"]` — the extension uses Node `fs` for storage. |

Marketplace uses the root `README.md` as the listing page (it renders the hero screenshot from `media/screenshot.png` and links to `docs/` on the repository), and `CHANGELOG.md` for the **Changelog** tab.

### 1.3 Repository files that ship

The VSIX should contain only:

- `package.json`, `README.md`, `CHANGELOG.md`, `LICENSE`
- `dist/extension.js`, `dist/webview.js`, `dist/webview.css`
- `media/icon.png`, `media/descript-activity.svg` (plus `media/icon.svg` if referenced by docs)

`.vscodeignore` already excludes `src/**`, `demo/**`, `sample/**`, `docs/**`, `test/**`, `scripts/**`, `node_modules/**`, `.vscode/**`, build configs, `AGENTS.md`, `.test-out/**`, source maps, the README screenshot, and `*.vsix`/`*.log`.

## 2. Pre-release validation checklist

Run from a clean checkout with Node 20+ and `npm ci` (or `npm install`):

- [ ] `npm test` — 37 tests pass.
- [ ] `npm run check-types` — clean.
- [ ] `npm run compile` — clean build of extension, webview, and demo.
- [ ] `npm run package` — clean production build (minified, no demo bundle, no source maps).
- [ ] Browser QA against the production-like webview build: `npm run demo` + `node demo/qa.mjs` (35 checks) and `node demo/responsive.mjs`; review screenshots in `demo/qa/` for visual regressions in wide and narrow layouts.
- [ ] Manual Extension Development Host pass with `sample/` (F5):
  - [ ] Open Visual Canvas Beside enters Companion mode; code editing is blocked in the canvas and annotations stay editable.
  - [ ] Closing the native editor returns the canvas to editable Canvas mode and edits sync to the `TextDocument` (dirty dot, save, reopen).
  - [ ] Drawing every tool; select, move, resize, nudge, Shift-constrain; text/note inline editing; eraser; image via dialog, paste, and drag-drop.
  - [ ] Style panel controls (stroke, width, opacity, dash, fill, font size, arrow heads) apply to selection and defaults; **Clear all** requires two clicks and Undo restores everything.
  - [ ] Undo/redo annotation history (toolbar and `Ctrl/Cmd+Z`, `Ctrl/Cmd+Shift+Z`, `Ctrl+Y`) and CodeMirror code undo/redo remain separate and reliable.
  - [ ] Insert/delete/rename/move code in the native editor: annotations shift or re-match; deleting anchored code orphans the annotation; undo recovers it; Re-anchor clears the orphan at the cursor line.
  - [ ] Rename and move source files/folders: annotation records and manifest follow; missing source files keep data until explicitly removed.
  - [ ] Clean Up Unused Assets removes only unreferenced images and refuses to run on a corrupt record (test by corrupting a copy of a record outside the main workspace).
  - [ ] Multi-root workspace: each folder keeps independent storage; explorer groups by folder.
  - [ ] Light, dark, and high-contrast themes; narrow/wide panels; changed `editor.fontSize`, `descript.annotationFontScale`, `descript.wordWrap`.
  - [ ] Check the `Descript` output channel for unexpected warnings/errors and **Developer: Open Webview Developer Tools** for console errors.
- [ ] Verify `package.json` metadata (`publisher`, `version`, `repository`, `bugs`, icon, banner, keywords).
- [ ] Update `CHANGELOG.md` with the release entry and date.
- [ ] Verify `LICENSE` and third-party license obligations (bundled CodeMirror/Lezer packages are MIT; `@vscode/vsce` and build tools are dev-only).

## 3. Build and inspect the VSIX

```bash
npm run package
npx vsce package --no-dependencies
```

`--no-dependencies` is required because the package has no runtime `dependencies` (everything is bundled). The output is `descript-0.1.0.vsix`.

Inspect the contents before publishing:

```bash
npx vsce ls --no-dependencies
```

Confirm there are no `src/`, `demo/`, `sample/`, `test/`, `docs/`, `node_modules/`, or `.map` files, and that `dist/extension.js`, `dist/webview.js`, `dist/webview.css`, `media/icon.png`, `media/descript-activity.svg`, `README.md`, `CHANGELOG.md`, and `LICENSE` are present. Note the file list and rough VSIX size (the webview bundle is the largest item).

Test the exact artifact you will publish:

```bash
code --install-extension descript-0.1.0.vsix
```

Open a **new** VS Code window (not the Extension Development Host) with `sample/` or another folder, run through the smoke tests above (open canvas beside, draw, edit, orphan recovery, image paste, rename), then uninstall:

```bash
code --uninstall-extension descript-labs.descript
```

Use **Node 20 LTS or newer** for packaging: `@vscode/vsce` 3.x requires Node 20 and crashes on Node 18 with `ReferenceError: File is not defined` (the Node 18 build/test toolchain is otherwise fine). Fix any packaging errors (missing README/LICENSE/repository, invalid icon size, unsupported activation event) before proceeding.

## 4. Publish

### 4.1 Manual publish (first release)

1. Confirm you are on the release commit and the working tree is clean.
2. Confirm `version` in `package.json` and the top entry in `CHANGELOG.md` match (for example `0.1.0`).
3. Log in if needed: `npx vsce login <publisher>` (or set `VSCE_PAT`).
4. Publish the exact VSIX that was inspected, or let `vsce` rebuild it:

   ```bash
   # Option A: publish the inspected artifact
   npx vsce publish --packagePath descript-0.1.0.vsix

   # Option B: bump + build + publish in one step (after the manual checklist)
   npx vsce publish patch --no-dependencies
   # or, without bumping: npm run vsce:publish
   ```

5. `vsce` uploads the package; the Marketplace runs validation asynchronously. The extension page is usually live within a few minutes.

### 4.2 Subsequent releases

1. Pick the semver bump: **patch** for fixes and copy tweaks, **minor** for new tools/settings/storage-compatible features, **major** for breaking storage format or settings changes (provide migration or bump `SCHEMA_VERSION`).
2. Update `CHANGELOG.md` (Keep a Changelog format) and `package.json` (`npm version patch|minor|major --no-git-tag-version` or manually).
3. Re-run the full pre-release checklist, package, inspect, smoke-test the VSIX.
4. Publish with `npx vsce publish --no-dependencies` (or the explicit version).
5. Tag the release commit in git (`v0.1.0`) and push tags if the repository is public.

### 4.3 Automated publishing (recommended once the repository is hosted)

Add a GitHub Actions workflow (or Azure Pipelines) that runs on version tags (`v*`):

1. Checkout, set up Node 20, `npm ci`.
2. `npm test`, `npm run check-types`, `npm run compile`.
3. `npx vsce package --no-dependencies` as an artifact.
4. Optionally trigger a manual-approval environment before publishing.
5. Publish with a Marketplace PAT stored as an encrypted secret (`VSCE_PAT`) via `npx vsce publish --packagePath <artifact> --no-dependencies` (or `Hacker0x01/action-vsmarketplace-publish`-style actions, pinning third-party actions to a commit SHA).

Keep the PAT scoped to Marketplace Manage, rotate it on a schedule, and restrict who can trigger the release environment.

## 5. Post-publish verification

- [ ] Open the Marketplace listing in an incognito window:
  - [ ] Name, tagline, hero screenshot, README formatting, and feature bullets render correctly.
  - [ ] Icon and gallery banner look correct in light and dark Marketplace themes.
  - [ ] Categories, keywords, license, publisher, version, and last-updated date are correct.
  - [ ] **Changelog** tab shows the new entry.
- [ ] Install from the Marketplace in a fresh VS Code (Extensions view → search **Descript** → Install, or `code --install-extension descript-labs.descript`).
- [ ] Open a folder, open a file, press `Ctrl+Alt+D`: the canvas opens beside, loads, and draws. Check the Extensions view shows no activation errors.
- [ ] Check the **Problems**/Developer Tools console and the `Descript` output for errors on first activation.
- [ ] Verify auto-update: bump to a follow-up patch in a test channel if needed, or confirm the version appears in the Marketplace management portal with the right flags.
- [ ] Announce (README badge, repository release notes, internal changelog). Add a Marketplace version badge and install count badge to the README once the listing is live.

## 6. Rollback and incident handling

- **Bad listing metadata / broken README:** update the file and publish a new patch; Marketplace keeps version history.
- **Functional regression:** publish a hotfix patch immediately. If the regression is severe (data loss, activation failure), use the Marketplace management portal to **unpublish** the affected version while preparing the fix; existing installs are not downgraded automatically, so also publish a fixed version and note it in the changelog.
- **Storage format issue:** never mutate existing records in place. Bump `SCHEMA_VERSION`, keep the old-version reader/recovery path, and document migration in the changelog. The store already refuses future schema versions and backs up invalid files as `.corrupt-*`.
- **Compromised PAT:** revoke it in Azure DevOps immediately, issue a new one, and update CI secrets.

## 7. Release checklist (condensed)

```text
[ ] Version bumped in package.json + CHANGELOG entry dated
[ ] npm ci && npm test (37) && npm run check-types && npm run compile
[ ] node demo/qa.mjs (35 checks) and responsive screenshots reviewed
[ ] Manual Extension Development Host + installed-VSIX smoke pass
[ ] package.json metadata (publisher, repository, bugs, icon, version) confirmed
[ ] npm run package && npx vsce package --no-dependencies
[ ] npx vsce ls --no-dependencies inspected
[ ] code --install-extension descript-<version>.vsix smoke-tested
[ ] npx vsce publish --packagePath descript-<version>.vsix
[ ] Marketplace listing, changelog, and fresh install verified
[ ] Git tag v<version> pushed
```

## 8. Open items before the first public release

1. Register the final publisher ID and replace the `descript-labs` placeholder if it differs.
2. The public repository `https://github.com/whyflue/descript` is already set up; update `repository`, `bugs`, `homepage` in `package.json` (and the compare/release links at the bottom of `CHANGELOG.md`) if it is ever moved or renamed.
3. Add Marketplace badges to the README after the listing exists.
4. Optional: record a short GIF of draw → edit → orphan → undo → re-anchor for the listing and repository.
5. Validate on the minimum supported VS Code (`1.90`) and the latest stable release.
6. Decide whether to keep the internal demo/QA scripts in the public repository (they are excluded from the VSIX either way).
