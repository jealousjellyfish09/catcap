# Code signing — SignPath Foundation (free OSS)

Status: **application prepared, not yet submitted.** Catcap Windows builds
are currently unsigned; SmartScreen may warn (*More info → Run anyway*).
Once approved, the release workflow signs automatically (see below) and
the publisher shown by Windows will be **SignPath Foundation** — the
certificate is issued to the Foundation, which vouches that the binary
was built from this public repository. Every release still needs manual
approval in SignPath before it is signed.

Official sources (checked 2027-01-01):
- Apply: https://signpath.org/apply
- Conditions: https://signpath.org/terms.html
- GitHub integration: https://docs.signpath.io/trusted-build-systems/github

## Eligibility checklist (SignPath conditions → Catcap evidence)

| Condition | Catcap |
|---|---|
| OSI-approved license, no commercial dual-licensing | ✅ MIT, `LICENSE` in repo root |
| No malware / potentially unwanted programs | ✅ Video editor; no telemetry, no ads, no bundleware |
| No proprietary components (system libraries excepted) | ✅ Electron (MIT), FFmpeg (GPL, notices bundled), whisper.cpp (MIT); upstream binaries may be included unsigned in the signed installer |
| Actively maintained | ✅ Releases v0.3.0, v0.5.0, v0.6.1 in Dec 2026–Jan 2027 |
| Already released in the form to be signed | ✅ `Catcap-Setup-*.exe` on GitHub Releases |
| Documented on download page | ✅ README + release notes describe functionality |
| Public repository, own project/binaries only | ✅ https://github.com/jealousjellyfish09/catcap |
| Verifiable automated builds | ✅ GitHub Actions `.github/workflows/release.yml` on GitHub-hosted runners, tag-triggered |
| MFA for all team members (GitHub + SignPath) | ⚠️ **Onik must enable GitHub 2FA** (also required by GitHub itself) and MFA on the SignPath account |
| Code signing policy on project home page | ✅ README “Code signing policy” section |
| Roles: authors / reviewers / approvers | ✅ Single maintainer Onik holds all roles (see README) |
| Privacy / uninstallation | ✅ No data leaves the PC unless user acts (update check to GitHub, Patreon link); NSIS uninstaller included |
| Product name/version metadata enforced | ⚠️ Set in artifact configuration after approval: product name `Catcap`, version = release version |
| Verifiable reputation | ⚠️ Honest risk: Catcap is new (0 stars at last check). SignPath may ask for more history/users or decline for now; re-apply later if so. No right to a certificate. |

## Application answers (ready to paste at https://signpath.org/apply)

- **Project name:** Catcap
- **Project description:** Catcap is a free, open-source desktop video
  editor for Windows and Mac with offline auto-captions, silence/filler
  removal, effects, transitions, templates and 4K export — no paywall,
  no watermark, no account, no upload. It also exposes an MCP server so
  AI assistants can edit video. Built with Electron; FFmpeg and
  whisper.cpp are bundled so it works fully offline.
- **Repository URL:** https://github.com/jealousjellyfish09/catcap
- **License:** MIT (OSI-approved) — see `LICENSE` in the repository root.
- **Download page:** https://github.com/jealousjellyfish09/catcap/releases
- **Maintainer:** Onik (GitHub: jealousjellyfish09), sole maintainer,
  author, reviewer and signing approver.
- **What should be signed:** The Windows installer
  `Catcap-Setup-<version>.exe` built by GitHub Actions from a version
  tag (`v*`) in the public repository. No locally built binaries are
  ever submitted for signing.
- **Build instructions:** Push a `v*` tag; `.github/workflows/release.yml`
  runs on GitHub-hosted `windows-latest`, downloads pinned Electron
  45.8.2, runs `scripts/build-installer.sh` (bundles FFmpeg +
  whisper.cpp, embeds the app icon, builds the NSIS installer and
  portable zip), then attaches the files to the GitHub Release.
- **Code signing policy:** README section “Code signing policy”.
- **Privacy:** Catcap does not transfer any information to other
  networked systems unless specifically requested by the user
  (optional update check against GitHub Releases; Donate button opens
  Patreon in the browser).

If the apply page offers a downloadable request form instead of a web
form, put the same answers in the form and send it as instructed there.

## Step-by-step for Onik

1. **Enable GitHub 2FA**: GitHub → Settings → Password and authentication
   → Two-factor authentication. Save the recovery codes somewhere safe.
2. **Apply**: open https://signpath.org/apply, paste the answers above,
   submit. Review is manual; timing is up to SignPath.
3. **After approval**, in the SignPath dashboard:
   - Create project slug: `catcap`
   - Add the predefined Trusted Build System **GitHub.com** to the
     organization and link it to the project; install the SignPath
     GitHub App and allow access to `jealousjellyfish09/catcap`.
   - Signing policy slug: `release-signing` (manual approval by Onik).
   - Artifact configuration slug: `windows-installer` — root element
     `<zip-file>` containing `Catcap-Setup-*.exe`, Authenticode-sign the
     exe inside; enforce product name `Catcap` and product version =
     release version. (The portable zip's inner `Catcap.exe` can be
     added later with a second artifact configuration if desired.)
   - Enable MFA on the SignPath account.
   - Create an API token for a user with submitter permission.
4. **Add to GitHub** (repo → Settings → Secrets and variables → Actions):
   - Secret: `SIGNPATH_API_TOKEN` = the API token
   - Variable: `SIGNPATH_ORG_ID` = organization ID from the dashboard
   - Optional variables if slugs differ: `SIGNPATH_PROJECT_SLUG`,
     `SIGNPATH_POLICY_SLUG`, `SIGNPATH_ARTIFACT_SLUG`
5. **Next release**: push the tag as usual. The workflow uploads the
   unsigned installer as an artifact, submits a signing request, and
   waits. **Approve the request in SignPath** (manual approval is
   required for every release); the signed installer is downloaded back
   and attached to the GitHub Release. Until the variables/secret exist,
   releases stay unsigned exactly as today.
6. After the first signed release, update README's code signing policy
   to state plainly: “Free code signing provided by SignPath.io,
   certificate by SignPath Foundation”.

## Mac note

SignPath is Windows-only. Mac signing/notarization needs the Apple
Developer Program ($99/year) — deferred until Catcap earns; Mac users
right-click → Open meanwhile.
