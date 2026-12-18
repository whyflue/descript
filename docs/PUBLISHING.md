# Publishing Plan - Visual Studio Marketplace

This document is the release plan for shipping Descript to the Visual Studio
Marketplace. It covers one-time setup, pre-release validation, building and
inspecting the VSIX, publishing, post-release verification, and rollback.

The extension is free and MIT-licensed, bundles its runtime code (including
Monaco Editor and its workers) with no runtime `dependencies`, has no telemetry,
and makes no network requests.

## 1. One-time setup

### 1.1 Marketplace publisher

1. Sign in to the [Visual Studio Marketplace management portal](https://marketplace.visualstudio.com/manage)
   with a Microsoft account (the same identity used for Azure DevOps).
2. Create a publisher, for example `descript-labs` (must match `publisher` in
   `package.json`). The publisher ID is permanent and appears in the extension URL
   and identifier (`<publisher>.descript`).
3. Verify the publisher's display name and contact email.
4. Create a **Personal Access Token (PAT)** in Azure DevOps -> User settings ->
   Personal access tokens:
   - Organization: **All accessible organizations** (required for Marketplace
     publishing; an organization-scoped token fails with 401).
   - Scopes: **Marketplace -> Manage** (and **Acquire** if needed).
   - Set a short expiry and calendar a reminder to rotate it. Prefer a fresh token
     per release, stored only in a local secret store or CI secret; never commit
     it.
   - Newer `vsce` versions also support Microsoft Entra ID sign-in via
     `vsce login`; either flow is acceptable.
5. Log in locally (or set `VSCE_PAT` in the environment for CI):

   ```bash
   npx vsce login descript-labs
   ```

### 1.2 Manifest metadata to finalize before the first publish

`package.json` currently targets the `descript-labs` placeholder publisher (the
Marketplace publisher still has to be registered); the repository/bugs/homepage
URLs point to the public GitHub repository `https://github.com/whyflue/descript`.
Update the publisher - and the repository URLs if the repository is moved or
renamed - before publishing:

| Field | Current / action |
| --- | --- |
| `publisher` | Set to the real Marketplace publisher ID. |
| `name` / `displayName` | `descript` / `Descript` - confirm the ID is available. |
| `version` | `0.3.0` for the current release; follow semver afterwards. |
| `description` | Leads with the freehand/custom-editor/Monaco value proposition. |
| `license` | `MIT`; `LICENSE` is at the repository root. |
| `icon` | `media/icon.png` (256x256 PNG, transparent background) - satisfies the >=128x128 requirement. |
| `galleryBanner` | Dark `#0B1220` banner is set. |
| `categories` | `Visualization`, `Other`. |
| `keywords` | Freehand/code annotations, Monaco, visualization, code review, etc. |
| `repository` | Set to `whyflue/descript`. `vsce` uses it to rewrite the relative README screenshot URL; update it if the repository is renamed or moved. |
| `bugs` / `homepage` | Matching `whyflue/descript` issue tracker and README URL. |
| `engines.vscode` | `^1.90.0`. Verify on the oldest supported VS Code (1.90) before release. |
| `capabilities` | Untrusted workspaces supported; virtual workspaces explicitly unsupported with reason (local `.descript/` storage is required). |
| `extensionKind` | `["workspace"]` - the extension uses Node `fs` for storage. |

Marketplace uses the root `README.md` as the listing page (it renders
`media/screenshot.png` from the repository and links to `docs/` on GitHub) and
`CHANGELOG.md` for the **Changelog** tab.

### 1.3 Repository files that ship

The VSIX should contain only:

- `package.json`, `README.md`, `CHANGELOG.md`, `LICENSE`
- `dist/extension.js`, `dist/webview.js`, `dist/webview.css`
- `dist/workers/editor.worker.js`, `dist/workers/ts.worker.js`,
  `dist/workers/json.worker.js`, `dist/workers/css.worker.js`,
  `dist/workers/html.worker.js`
- `media/icon.png`

`.vscodeignore` excludes source, docs, sample, tests, node_modules, build configs,
`AGENTS.md`, `.test-out/`, sourcemaps, the README screenshot, `README.ru.md`,
icons not needed at runtime, and `*.vsix`/`*.log`.

## 2. Pre-release validation checklist

Run from a clean checkout with Node 20+ and `npm ci` (or `npm install`):

- [ ] `npm test` - 73 passing entries (72 unit test cases + empty helpers file).
- [ ] `npm run check-types` - clean.
- [ ] `npm run compile` - extension host, webview JS/CSS, and five Monaco workers
      built into `dist/` including `dist/workers/`.
- [ ] `npm run package` - production build (minified, no sourcemaps).
- [ ] Manual Extension Development Host pass with `sample/` (F5):
  - [ ] `src/checkout.ts` opens in the Descript Editor by default; **Reopen Editor
        With...** switches between Descript and the standard Text Editor.
  - [ ] Monaco renders line numbers, TypeScript highlighting, and scrolling; no
        worker errors or fallback warnings in webview devtools; `dist/workers/*.js`
        requests succeed under real VS Code webview CSP.
  - [ ] **Draw** / `Ctrl+Alt+D` enters drawing mode; left-drag draws a live smooth
        stroke; release saves it to `.descript/annotations/src/checkout.ts.json`.
        The floating right-side Pen/Eraser palette appears; eraser touch previews
        and deletes every touched visible stroke as a whole on release (one save),
        hidden orphaned strokes are skipped, and `Esc` cancels an active
        stroke/eraser preview and leaves drawing mode (palette hides, tool resets
        to Pen).
  - [ ] Stored stroke points are relative units (`x` char cells, `y` line heights),
        not screen pixels, and the stroke follows its anchor line on scroll,
        resize, `editor.fontSize` / `editor.lineHeight` change, and edits above it.
  - [ ] Typing in Monaco updates the real `TextDocument` (dirty dot); `Ctrl+S`
        saves to disk; external changes on disk appear in Monaco; undo/redo behaves
        correctly without echo loops or content loss (including an edit racing an
        external change/resync).
  - [ ] Small edits on the anchor line keep the seeded frame; deleting or
        substantially rewriting line 34 hides it and changes the toolbar badge to
        `2 orphaned`; undo/restoring the line recovers it; storage keeps original
        anchor metadata while orphaned.
  - [ ] The intentionally orphaned seeded annotation remains in storage and is not
        drawn at an arbitrary line.
  - [ ] Overwrite the annotation JSON with corrupt/invalid data while closed, then
        reopen: file is backed up as `*.corrupt-<timestamp>`, warning notice shows,
        overlay is empty. Corrupt externally while open, then draw: old corrupt
        file is backed up before the valid write.
  - [ ] Removing/emptying annotations yields an empty overlay; saving zero
        annotations removes the JSON entry and prunes empty `.descript/` dirs.
  - [ ] Switching built-in Light/Dark/High Contrast and custom JSON themes
        (including `include` chains) updates editor/background/line/token/widget/
        toolbar/palette colors live; `workbench.colorCustomizations` and
        `editor.tokenColorCustomizations` (global and `[Theme Name]` scoped) apply
        live. `.tmTheme` XML token files are not parsed and keep Monaco base token
        rules while JSON workbench colors still apply.
  - [ ] Changing standard `editor.*` settings — including nested options, model
        options (`tabSize`, `insertSpaces`), `minimap.enabled`, word wrap,
        `cursorBlinking`, and `[typescript]` overrides — updates the open editor
        live; `descript.defaultStrokeColor` and `descript.defaultStrokeWidth`
        changes apply to new strokes.
  - [ ] No unexpected warnings/errors in **Descript** output channel or **Developer:
        Open Webview Developer Tools**.
- [ ] Verify `package.json` metadata (`publisher`, `version`, `repository`,
      `bugs`, icon, banner, keywords).
- [ ] Update `CHANGELOG.md` with the release entry/date and commit links.
- [ ] Verify `LICENSE` and third-party license obligations: bundled `monaco-editor`
      is MIT-licensed; build/packaging tools (`esbuild`, TypeScript, `vsce`) are
      dev-only.

## 3. Build and inspect the VSIX

```bash
npm run package
npx vsce package --no-dependencies
```

`--no-dependencies` is required because the package has no runtime `dependencies`
(everything is bundled). The output is `descript-0.3.0.vsix` for this version.

Inspect the contents before publishing:

```bash
npx vsce ls --no-dependencies
```

Confirm there are no `src/`, `sample/`, `test/`, `docs/`, `node_modules/`, or
`.map` files, and that `dist/extension.js`, `dist/webview.js`,
`dist/webview.css`, all five `dist/workers/*.js`, `media/icon.png`, `README.md`,
`CHANGELOG.md`, and `LICENSE` are present. Note the file list and rough VSIX size
(Monaco's TypeScript worker and webview bundle are the largest items).

Test the exact artifact you will publish:

```bash
code --install-extension descript-0.3.0.vsix
```

Open a new VS Code window with `sample/` or another local folder (or worktree copy
of it), repeat the key smoke checks above (default open, workers, draw/erase and
autosave, edit sync, orphan + undo recovery, corrupt backup, full theme and
editor settings sync), then uninstall:

```bash
code --uninstall-extension descript-labs.descript
```

Use **Node 20 LTS or newer** for packaging: `@vscode/vsce` 3.x requires Node 20
and crashes on Node 18 with `ReferenceError: File is not defined` (the Node 18
build/test toolchain is otherwise fine). Fix packaging errors (missing README/
LICENSE/repository, invalid icon size, unsupported activation event) before
proceeding.

## 4. Publish

### 4.1 Manual publish (first release)

1. Confirm you are on the release commit and the working tree is clean.
2. Confirm `version` in `package.json` and the top entry in `CHANGELOG.md` match
   (`0.3.0`).
3. Log in if needed: `npx vsce login <publisher>` (or set `VSCE_PAT`).
4. Publish the exact VSIX that was inspected, or let `vsce` rebuild it:

   ```bash
   # Option A: publish the inspected artifact
   npx vsce publish --packagePath descript-0.3.0.vsix

   # Option B: bump + build + publish in one step (after manual checklist)
   npx vsce publish patch --no-dependencies
   # or, without bumping: npm run vsce:publish
   ```

5. `vsce` uploads the package; the Marketplace runs validation asynchronously.
   The extension page is usually live within a few minutes.

### 4.2 Subsequent releases

1. Pick the semver bump: **patch** for fixes/copy tweaks, **minor** for new
   tools/settings/storage-compatible features, **major** for breaking storage
   format or settings changes (provide migration or bump `SCHEMA_VERSION`).
2. Update `CHANGELOG.md` (Keep a Changelog format) and `package.json` (`npm
   version patch|minor|major --no-git-tag-version` or manually).
3. Re-run the full pre-release checklist, package, inspect, smoke-test the VSIX.
4. Publish with `npx vsce publish --no-dependencies` (or the explicit version).
5. Tag the release commit in git (`v0.3.0`) and push tags if the repository is
   public.

### 4.3 Automated publishing (recommended once the repository is hosted)

Add a GitHub Actions workflow (or Azure Pipelines) that runs on version tags
(`v*`):

1. Checkout, set up Node 20, `npm ci`.
2. `npm test`, `npm run check-types`, `npm run compile`.
3. `npx vsce package --no-dependencies` as an artifact.
4. Optionally trigger a manual-approval environment before publishing.
5. Publish with a Marketplace PAT stored as an encrypted secret (`VSCE_PAT`) via
   `npx vsce publish --packagePath <artifact> --no-dependencies` (or a third-party
   Marketplace publish action pinned to a commit SHA).

Keep the PAT scoped to Marketplace Manage, rotate it on schedule, and restrict who
can trigger the release environment.

## 5. Post-publish verification

- [ ] Open the Marketplace listing in an incognito window:
  - [ ] Name, tagline, hero screenshot, README formatting, feature list, and
        limitations render correctly.
  - [ ] Icon and gallery banner look correct in light and dark Marketplace themes.
  - [ ] Categories, keywords, license, publisher, version, and last-updated date are
        correct.
  - [ ] **Changelog** tab shows the `0.3.0` entry.
- [ ] Install from the Marketplace in a fresh VS Code (Extensions view -> search
      **Descript** -> Install, or `code --install-extension descript-labs.descript`).
- [ ] Open a local folder with a supported file: it opens in Descript Editor by
      default. Press `Ctrl+Alt+D`, draw, release, confirm JSON appears under
      `.descript/annotations/`, edit code above it, and check worker startup in
      webview devtools.
- [ ] Check **Problems**/Developer Tools console and the **Descript** output for
      errors on first activation.
- [ ] Verify auto-update: bump to a follow-up patch in a test channel if needed, or
      confirm the version appears in the Marketplace management portal with the
      right flags.
- [ ] Announce (README badge, repository release notes, internal changelog). Add a
      Marketplace version badge and install count badge to the README once the
      listing is live.

## 6. Rollback and incident handling

- **Bad listing metadata / broken README:** update the file and publish a new
  patch; Marketplace keeps version history.
- **Functional regression:** publish a hotfix patch immediately. If the regression
  is severe (data loss, activation failure), use the Marketplace management portal
  to **unpublish** the affected version while preparing the fix; existing installs
  are not downgraded automatically, so also publish a fixed version and note it in
  the changelog.
- **Storage format issue:** never mutate existing records in place. Bump
  `SCHEMA_VERSION`, handle reading/backing up older or unknown versions explicitly,
  and document migration in the changelog. Current storage backs up invalid or
  future-version files as `*.corrupt-*` before overwrite/removal.
- **Compromised PAT:** revoke it in Azure DevOps immediately, issue a new one, and
  update CI secrets.

## 7. Release checklist (condensed)

```text
[ ] Version bumped in package.json + CHANGELOG entry dated
[ ] npm ci && npm test (73 entries / 72 unit cases) && npm run check-types && npm run compile
[ ] Manual Extension Development Host smoke pass (workers, draw/erase, sync, orphan, corruption, themes/settings)
[ ] package.json metadata (publisher, repository, bugs, icon, version) confirmed
[ ] npm run package && npx vsce package --no-dependencies (Node 20+)
[ ] npx vsce ls --no-dependencies inspected (dist/workers present, no source/docs/tests)
[ ] code --install-extension descript-<version>.vsix smoke-tested in a fresh window
[ ] npx vsce publish --packagePath descript-<version>.vsix
[ ] Marketplace listing, changelog, and fresh install verified
[ ] Git tag v<version> pushed
```

## 8. Open items before the first public release

1. Register the final publisher ID and replace the `descript-labs` placeholder if
   it differs.
2. Validate on the minimum supported VS Code (`1.90`) and the latest stable release
   (worker/CDN/CSP behavior is the most version-sensitive area).
3. Consider adding Marketplace badges to the README once the listing exists.
4. Optional: record a short GIF of draw -> scroll/font change -> edit above anchor
   -> delete line/orphan -> undo recovery for the listing.
5. The old v0.1.0 `.descript/files/` format is not migrated by v0.2.0+ (including
   v0.3.0); mention this clearly in release notes for anyone upgrading from an
   unpublished/early build.
