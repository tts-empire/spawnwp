---
description: Review SpawnWP release history, product changes, fixes and compatibility updates.
---

# Changelog

## 0.5.55

- Upgrade WordPress PHP images to 8.2.37, 8.3.38, 8.4.29 and 8.5.14.
- Pin Adminer 6.3.4 with PHP 8.6.1. Choose **Update Adminer** per site in Manage.
  Existing sites keep their selected images until explicitly updated.

## 0.5.54

- **Adminer 6.3.0.** New sites use a verified Adminer 6 image. System prepares subsequent
  updates within the 6.x series; existing sites update only when you apply the image.
- **Verified site updates.** Recognized legacy Adminer Compose declarations are migrated
  when you apply an update. SpawnWP checks that the running image is the prepared image,
  verifies HTTP and PHP, and restores the previous image on failure. Custom declarations
  and image overrides require review instead of reporting a false success.
- **Clear application versions.** Cockpit shows Adminer and PHP versions separately and
  keeps Update Adminer available even when PHP is already patched. Stopped services stay
  stopped; their selected image is applied at the next start.

## 0.5.53

- **Debian 13 PHP images.** All five runtime branches target Trixie. PHP 7.4 uses audited
  Sury backports for CVE-2026-109618 and CVE-2026-109619, verified by exact package
  revisions and installed binary checksums. PHP 7.4 is end-of-life; these fixes do not
  make it generally supported or suitable for production.
- **Existing sites are not switched automatically.** Updating SpawnWP keeps each site's
  current PHP image. To move a site to a Debian 13 image, prepare the runtime and apply it
  to that site in Cockpit. Adminer images are updated separately.
- **Immutable runtime selection.** Preparing an image is separate from applying it.
  Runtime updates check FastCGI, HTTP and database readiness and retain rollback images.
- **Stack compatibility.** Nginx 1.30.6 is prepared independently, debugger settings are
  mounted per site, and captured blueprints receive Mailpit capture before activation.
- **Controlled migration.** Existing sites retain their selected images and settings;
  customized runtime files require review. See [migration guidance](runtime-migration.md).

## 0.5.52

- **PHP2Shell security fixes.** New and refreshed PHP images require the upstream fixed release for
  PHP 8.2–8.5. The Cockpit reports the PHP version and patch status of each running PHP and
  Adminer container; vulnerable or unverified runtimes show a persistent warning.
- **Explicit PHP 7.4 LAB acknowledgement.** PHP 7.4 remains selectable only after the administrator
  accepts the risk for the exact cached image. The warning calls for an isolated LAB environment.
- **Controlled runtime updates.** PHP image refreshes pull the latest base and preserve pinned
  WordPress versions. Adminer can be prepared once and applied to a site separately; applying it
  recreates only that site's Adminer container and verifies the resulting PHP runtime.
- **English security and operations guidance.** Added PHP2Shell response steps, including version
  verification, update order, and the limits of the LAB exception.

## 0.5.51

- **Focused Modules experience.** The Modules page now contains only module installation and
  management controls. Automation permissions are exposed by the module that actually uses them,
  not as a global core link.
- **Optional premium modules.** SpawnWP's existing core functionality and all capabilities already
  available in SpawnWP remain usable without payment or a subscription. Future separately signed
  modules may be released as free or paid premium add-ons, but purchasing a module will never be
  required to keep or use the functionality already provided by SpawnWP.

## 0.5.50

- **Hardened premium purchase URLs.** Malformed premium checkout URLs are rejected cleanly while
  preserving the contextual Polar checkout and `Activate & install` flow.

## 0.5.49

- **Optional premium purchase flow.** Premium marketplace entries can expose a signed Polar
  checkout URL, followed by `Activate & install` with the license key supplied after checkout.
- **Test fixture cleanup.** The temporary `spawnwp-mcp` licensing fixture is no longer part of the
  core package or marketplace; existing validation installations remove it during update while
  real third-party modules remain untouched.

## 0.5.48

- **Contextual premium activation.** License activation is shown only on the card or marketplace
  entry for the corresponding premium module, instead of as an unexplained global action.

## 0.5.47

- **Actionable licensing errors.** Safe rejection details now distinguish invalid or already-bound
  licenses from temporary service outages without exposing license keys or request bodies.

## 0.5.46

- **Premium activation groundwork.** The Modules page can activate a premium license before the
  first install, protecting signed premium packages distributed privately or manually.

## 0.5.45

- **Signed premium-module foundation.** The cockpit can activate, refresh and renew entitlements,
  resolve authenticated premium artifacts, and support the entitlement keyring and module API
  needed by signed schema-2 modules.

## 0.5.44

- **Optional advisory RAM admission.** Root operators on a single-tenant development or test host
  can set `SPAWNWP_RAM_ADMISSION=advisory` to allow site creation, starts and running-site PHP
  memory increases beyond the calculated physical-RAM budget.
- **Safe default preserved.** The default remains enforcing; advisory mode keeps Docker cgroup
  limits, disk limits and site quotas, reports overcommit in Cockpit, and warns about swap pressure
  and OOM risk. Swap is not treated as guaranteed capacity.
- **Contributor feedback addressed.** This restores deliberate overcommit workflows without
  weakening the default protection for shared or production hosts.

## 0.5.43

- **PHP 8.5 support.** New sites, captured blueprints and existing projects can select PHP 8.5
  from Cockpit or the CLI. PHP 8.3 remains the default, and the PHP 8.5 image keeps the same
  WordPress development extensions and tools as the other supported runtimes.
- **Current compatibility documentation.** The PHP testing guide, use cases, Cockpit guide and
  comparison pages now include PHP 8.5 in the supported matrix.
- **SpawnWP Deploy 0.3.7.** Blueprint capture now offers PHP 8.5 as an allowed runtime, keeping
  captured-product workflows aligned with Cockpit.
- **Reliable pinned WordPress images.** Image builds now ask WP-CLI to use the official ZIP
  archive explicitly, preventing long paths introduced in recent WordPress cores from being
  truncated by the default archive extractor. Builds remove files from the bundled core before
  downloading the requested version, preserving Docker's configuration template for first boot.

## 0.5.42

- **State-aware RAM admission control.** SpawnWP now budgets the actual cgroup limits of running
  SpawnWP containers against host RAM while keeping a bounded operating-system reserve. Down sites
  count as zero, in-flight starts are reserved atomically, and unsafe creates, starts or PHP-memory
  increases return a clear capacity breakdown instead of risking an out-of-memory host.
- **PHP `memory_limit` and container memory now scale together.** The PHP container keeps at least
  256 MiB of headroom above `memory_limit` (with a 512 MiB floor), so the existing 1 GiB PHP limit
  is usable rather than being constrained by the old fixed 512 MiB Docker cap. Existing site
  configurations are migrated without starting or restarting them.
- **Stopped-site lifecycle is preserved.** PHP settings and PHP-version changes can be saved for a
  Down site without bringing it online. Cockpit now exposes allocatable, committed and available
  container capacity and explicitly explains that Down sites consume no RAM budget.
- **Reproducible Cockpit dependency resolution.** Starlette and AnyIO are pinned to their
  production-tested versions so fresh installs and CI do not silently resolve an incompatible
  test/runtime layer.

## 0.5.41

- **Explicit module data purge.** Module uninstall now has a separate `--purge` mode and the
  Cockpit exposes “Uninstall and delete data”, so a normal reinstall can preserve state while a
  deliberate purge starts from a clean configuration. Modules can reject purging while resources
  are still active.

## 0.5.40

- **Purge packaging correction.** The explicit module-data purge controls were packaged and
  published, including the signed Demo Launcher 0.2.11 package and the updated marketplace
  catalog. This release contains the finalized changes from the unpublished 0.5.39 development
  tag.

> **Note on version 0.5.39:** this was an internal development tag and was never published as an
> official release; its changes were folded into 0.5.40.

## 0.5.38

- **Reliable sensitive-action confirmation.** WebAuthn descriptors now preserve registered
  authenticator transports, and Cockpit offers an in-place password plus TOTP/recovery-code
  fallback for destructive actions when the current device cannot access the passkey.

## 0.5.37

- **Stable Cockpit first paint.** All Cockpit pages now use a shared early bootstrap that holds
  the shell until the authenticated stylesheet is ready, with an error and timeout fallback to
  prevent blank pages during asset failures.

## 0.5.36

- **Marketplace packaging correction.** The catalog verifier is now placed at the Cockpit module
  root by the release builder, allowing service restarts and fresh installations to import it.

## 0.5.35

- **Marketplace packaging fix.** Include the signed-catalog verifier in the managed Cockpit
  payload so fresh installations and service restarts can load the Marketplace API correctly.

## 0.5.34

- **Free module marketplace.** The Cockpit now displays a SpawnWP-curated, signed catalog of free
  modules and installs entries through a server-side allowlist. Catalog and package signatures,
  HTTPS-only URLs, semantic-version compatibility and archive limits are validated before code is
  executed; the manual upload and CLI workflows remain available as fallbacks.
- **Marketplace documentation and cache busting.** Added catalog hosting/signing guidance,
  release notes and the 0.5.34 asset version across Cockpit pages.

## 0.5.33

- **Signed optional modules.** SpawnWP now verifies module signatures, archive and per-file
  checksums, core compatibility and lifecycle hooks, then activates releases atomically. The
  Cockpit includes a dedicated Modules page with install, enable, disable, update and uninstall
  controls, operation status and consistent navigation styling. Modules are optional extensions;
  the SpawnWP core and its existing functionality do not depend on purchasing a module.
- **Least-privilege local modules.** A signed module can declare one `core_api_scope`; SpawnWP
  provisions a root-only credential, exposes it only through systemd, routes the module through
  the enabled Cockpit virtual host and revokes the credential on removal.
- **Managed demo provisioning.** The provisioning API supports restricted-admin sites, on-demand
  single-use admin links, blueprint discovery and lifetimes that begin after post-create setup.
  The separately signed Demo Launcher beta adds Turnstile, CSRF protection, privacy-preserving
  limits, campaign capacity, durable queueing, expiring public URLs and campaign management.
- **Telemetry reliability and reporting.** Telemetry reports now distinguish observed, confirmed,
  provisional and anomalous installations; suspicious one-shot bursts are quarantined and the
  email report and dashboard use the same aggregates.
- **Core reliability.** Includes the duplicate-port repair migration, updater/version fallback
  fixes, bounded and redacted provisioning errors, permanent-site expiry handling and the
  associated API, installer and migration tests.
- **Documentation and distribution.** Refreshed provisioning/security documentation, OpenAPI
  examples, public-site comparison content and the SpawnWP Deploy 0.3.6 listing are included in
  this consolidated release.

## 0.5.32

- **Stopped sites now keep ownership of their host ports.** Port allocation reserves the
  WordPress, Mailpit and Adminer ports recorded by every project, not just ports with a
  currently-listening container. Creating a site while another is Down can no longer make the
  two environments mutually exclusive when they are started together.
- **Existing duplicate assignments are repaired during update.** The migration preserves the
  running service where one exists, remaps only the other claimant, updates its `.env` and
  marked nginx blocks transactionally, and never starts a site the operator stopped.

## 0.5.31

- **Version fallback now resolves the active release symlink correctly.** When the installed
  state file is missing, both the API and updater derive the version from the validated SemVer
  directory targeted by `/opt/spawnwp/current`; release directories intentionally do not contain
  a second `VERSION` file.

## 0.5.30

- **Captured databases now carry an exact, verified source table prefix.** Prefix metadata is
  authenticated separately from the schema-v2 manifest and stored beside its payload. Legacy
  captures with one candidate remain compatible; ambiguous captures stop with the candidate names
  instead of risking the wrong table set.
- **Provisioning failures now expose the real command error.** The rollback notice and progress
  lines no longer replace the useful failure detail, while journal logging remains bounded and
  redacts secret-like values.
- **Permanent sites no longer stop the expiry timer.** A missing `SPAWNWP_EXPIRES` value is treated
  as a normal permanent site, so later expired sandboxes are still reclaimed.
- **Version reporting uses one shared resolver**, and the provisioning guide now documents every
  request constraint, error shape and status field. The missing-state-file fallback introduced in
  this release was corrected in 0.5.31 to resolve the active release symlink itself.

## 0.5.29

- **Trusted integrations can provision temporary WordPress sites through a scoped API.**
  Requests use paired Ed25519 credentials, replay protection, persistent idempotency, per-
  connection quotas and compensating cleanup. The caller chooses expiry, blueprint, group and
  initial WordPress role; `administrator` is the default.
- **The official `spawnwp-api` client provides the complete integration lifecycle.** It pairs
  from a single-use cockpit code, reports capacity and active sites, provisions with human or
  JSON output, and revokes credentials without destroying existing temporary sites. It uses
  Python's standard library and OpenSSL, with no third-party Python packages.
- **The provisioning guide now starts with a copyable quickstart.** It includes CI examples,
  credential rotation, error recovery, manual signing details and an OpenAPI 3.1 contract.

## 0.5.28

- **The 0.5.27 WP-Cron fix still didn't reach `/srv/wp-dev` itself.** `spawnwp update`'s
  own file-sync step rewrites that one site's `compose.yaml` as a side effect, unrelated
  to this migration — so by the time the migration ran, the file was already clean and
  its container-recreate step was (wrongly) gated on "did I just change this file,"
  which made it skip the container entirely. The environment fix on disk was correct;
  it just never took effect. The recreate now always runs for a currently-running site,
  regardless of whether this migration's own edit changed anything. Verified against
  the real, already-affected `/srv/wp-dev`: its PHP container was recreated and
  `DISABLE_WP_CRON` confirmed gone from the running environment, with a second run
  confirmed as a clean no-op.

## 0.5.27

- **The 0.5.25 WP-Cron fix did not actually reach any existing site.** Two compounding
  reasons: `DISABLE_WP_CRON` is never text in `wp-config.php` — the WordPress image
  re-evaluates `WORDPRESS_CONFIG_EXTRA` from the container's environment on every
  request, so `wp config delete` had nothing to find and remove. And `spawnwp update`
  only ever rewrites `/srv/wp-dev`'s own `compose.yaml`; every other already-spawned
  site's copy is frozen at whatever it was given at creation and is never touched
  again. The migration now edits each site's own `compose.yaml` directly — that line
  has been identical since SpawnWP's first release — and recreates its PHP container
  so the corrected environment actually takes effect, but only for a site that is
  currently running; one you have deliberately stopped stays stopped and picks up the
  fix the next time you start it yourself.

## 0.5.26

- **`spawnwp update` to 0.5.25 failed with a `FileNotFoundError` during migrations.**
  The new migration that installs `mail-capture.php` on existing sites assumed the
  release payload mirrors the repository layout, but runtime files are packaged
  separately from installer files. It looked for its source file in the wrong place
  and the update aborted — safely, before activating anything: hosts on 0.5.24 were
  left running, untouched. Fixed to locate the file correctly regardless of the
  packaging layout, and verified this time against an actual built release archive,
  not just the repository checkout.

## 0.5.25

- **A mail-sending plugin could make a site return "WordPress environment is not
  running."** Reported against MailerPress (issue #13): the edge proxy in front of every
  WordPress site had no explicit read/send timeout, so it fell back to nginx's 60-second
  default — well under PHP's own 120-second execution limit. Any request that ran longer
  than that, WordPress still working underneath, got cut off and shown as a dead
  environment. The proxy now allows 300 seconds, matching the container's own internal
  timeout.
- **WP-Cron never ran on a spawned site.** Every new site force-disabled it with no
  substitute trigger, so any plugin relying on scheduled events — including a mail queue
  processed in the background — silently never fired. New sites now get WordPress's
  default pseudo-cron back, exactly as on any ordinary host.
- **Mailpit only captured mail on the Development blueprint.** Clean and Demo sites
  looked wired up (the `SMTP_HOST`/`SMTP_PORT` constants were there) but nothing acted on
  them, so outgoing mail silently went nowhere instead of landing in Mailpit. It is now
  captured on every blueprint.

## 0.5.24

- **The Deploy workflow now reads as two distinct steps.** “Choose a blueprint” and
  “Configure & create” use prominent headings, numbered accent badges and a divider instead
  of looking like small secondary labels.
- **The captured-blueprint warning no longer appears for every blueprint.** Its grid style
  overrode the HTML `hidden` state even though the selection logic was correct. It is now
  visible only for captured content blueprints, with clearer wording about what is restored
  and why a fresh administrator is created.

## 0.5.23

- **New sites now come with magic login enabled.** In 0.5.22 it had to be switched on per
  site, which defeated the purpose. Existing sites are unchanged — enable it once on any of
  them, no recreation needed — and `SPAWNWP_ENABLE_AUTOLOGIN=0` in `/etc/spawnwp/config.env`
  spawns sites without it. The security properties are unchanged: single-use links, two-minute
  expiry, mintable only from an authenticated cockpit session, and only their SHA-256 is
  stored.
- **Documented 0.5.22.** The cockpit guide now covers naming and deleting snapshots, folder
  uploads, zip extraction and why an archive can be refused, plus magic login; the security
  reference gains a section on exactly what a magic link is and what bounds it.

## 0.5.22

- **Snapshots can be named and deleted.** A snapshot was a bare timestamp with no way to remove
  it. Double-click one (or use the pencil) to name it, and 🗑 deletes it together with its
  database dump and uploads tarball — behind the same security confirmation as a restore. The
  files keep their timestamp names and the labels live in a `labels.json` sidecar, so the
  restore path keeps the validation that stops it reading files elsewhere on disk.
- **The file manager uploads whole folders and extracts zip archives.** "⬆ Upload folder" rebuilds
  a directory tree on the site, and any `.zip` in the listing gains a 📦 extract button. Archives
  are inspected first: any entry that would escape the destination folder (zip slip), or an
  archive that would expand past the size or entry limits, is refused before anything is written.
- **Magic login: one click into wp-admin, off by default.** Enabling it on a site installs a
  must-use plugin that consumes single-use links, expiring in two minutes; disabling it removes
  the plugin. SpawnWP stores only the SHA-256 of each link's secret, and the plugin invalidates a
  link before it authenticates, so it cannot be replayed. Deploy packages exclude mu-plugins, so
  magic login never travels to a destination site.

## 0.5.21

- **Sites created with the "Install the SpawnWP Deploy plugin" checkbox now get the latest
  published plugin release, not the copy frozen into the core release.** The plugin ships on its
  own cadence, so the zip bundled at core-release time could lag behind the published one. At spawn
  time SpawnWP now fetches the newest signed artifact from spawnwp.com, verifies its SHA-256 and
  Ed25519 signature against the plugin release key (which now ships with the runtime), and installs
  it only when it is strictly newer than the bundled copy. Offline — or on any verification
  failure — it falls back to the bundled zip exactly as before, and the deploy log says which
  version was installed and where it came from.

## 0.5.20

- **Deploys stopped reusing the PHP image, and rebuilt it (~5 min) every single time.** The image
  tag was keyed on the PHP version alone, but the image *contents* also depend on the WordPress
  version baked into it — so a site on `latest` and a blueprint pinning a WP version fought over one
  mutable tag, re-tagging it from under each other and rebuilding forever. The tag now carries the
  WordPress version (`wp-dev-php:8.4`, `wp-dev-php:8.4-wp7.0.1`). This also fixes an unreported
  hazard: a site brought Down and Up again could return on *another site's* WordPress core.
- **Switching a site's PHP version poisoned the image cache**, labelling the image `dev` so that
  every later deploy on that version rebuilt. The cache key now lives in exactly one place, and CI
  fails if a second copy appears.
- **A deploy could fail with *"This does not seem to be a WordPress installation"*** and roll the
  site back. Bootstrap waited for the database but not for WordPress: the PHP health check is a
  config syntax test that passes long before the first-run extraction finishes. It now waits for the
  core files, and nginx gets the same start-up grace as PHP (the *"container was not healthy"* half
  of the report).
- **System → Refresh failed with `Exited with code 2`** on installs whose primary project has no
  `.env` — a `grep` exiting non-zero under `set -euo pipefail` killed the script before its own
  fallback. The same trap was lurking in the image garbage collector; both fixed.
- **A stray file (an editor backup, `.DS_Store`) in the image build directory forced a needless
  rebuild** and propagated into every site created afterwards. The cache key is now computed over
  the files the Dockerfile actually uses, and CI fails if a new build input goes unregistered.
- **HTTP/2 is enabled** for sites and the cockpit — nginx was already built for it and terminating
  TLS with ALPN; it was just never switched on. Existing installations are migrated on update.

All of the above was reported by [@wpeasy](https://github.com/wpeasy) in
[discussion #8](https://github.com/tts-empire/spawnwp/discussions/8).

## 0.5.19

- **Xdebug now actually works.** `make xdebug-on` was documented and offered, but **Xdebug had never
  been installed in the PHP image** — since the first release. Enabling it only uncommented a
  `zend_extension=xdebug` line pointing at a module that didn't exist, so PHP replied *"Failed
  loading Zend extension 'xdebug'"* and no debugging happened. It is now installed on every PHP
  version (7.4 pins Xdebug 3.1.6, the last release supporting it; 8.2+ get 3.5.x) and still
  **disabled by default**. Found while writing the documentation below.
- **The PHP extensions available to sites are now documented** on the
  [WordPress development](wordpress-development.md) page: every extension, grouped by purpose, the
  same on every PHP version. It also states plainly that **`ftp` is outbound only** (site code can
  reach out to a remote FTP/FTPS server; nothing can FTP *into* a site) and that **`imap` is not
  available** (removed from PHP core in 8.4). A CI check reads the extensions straight from the
  image's Dockerfile, so the list can't silently go stale.
- Xdebug arrives with a rebuilt PHP image: new sites get it automatically; existing sites need an
  image rebuild (System → refresh PHP images) and a Down/Up.

## 0.5.18

- **FTP and FTPS now work.** Sites reported *"ftp and ftps are not available"*: the PHP image never
  installed the `ftp` extension. It now does, with **FTPS enabled on every PHP version we build**
  (7.4, 8.2, 8.3, 8.4) — which also required the OpenSSL headers (`libssl-dev`, the base image ships
  only the runtime) and the explicit FTPS opt-in, whose flag was renamed in PHP 8.4
  (`--with-openssl-dir` up to 8.3, `--with-ftp-ssl` from 8.4). Reported by
  [@wpeasy](https://github.com/wpeasy).
- **Missing extensions added**: `pdo_mysql`, `soap`, `sockets`, `pcntl`, `gmp`, `calendar`. The image
  previously had only `pdo_sqlite` — WordPress was fine (it uses `mysqli`), which hid the gap, but
  any plugin using PDO with MySQL failed.
- Existing sites keep their current container and do not pick this up automatically: rebuild the PHP
  image (System → refresh PHP images) and recreate the site. New sites get it out of the box. The
  first deploy per PHP version after updating pays a one-off ~5-minute image rebuild.

## 0.5.17

- **The group is now a click-to-edit chip.** In 0.5.16 the 🏷 Group button opened the site's *log
  console* to hold a text field — complete with an "output" header and a copy icon around a form —
  and after saving, the group was nowhere visible on the card. Now each site shows its group as a
  chip beside the Running/Down badge (visible even when collapsed), and clicking it edits the name
  in place: Enter saves, Escape cancels. Ungrouped sites show a **＋ Group** chip.
- **Group colours.** The editor offers six colours, applied instantly with no Save step. The colour
  shows on the chip, on the group heading, and on the **card border** — so you can spot a client's
  sites at a glance even with grouping switched off. The colour belongs to the group (not the
  site), and is stored server-side so it's the same from any browser.

## 0.5.16

- **Group your sites.** Each site can carry a free-text **group** label (a client, a project, a
  batch). Set it when you create the site — the Deploy form has an optional **Group** field — or
  change it any time from the new **🏷 Group** button on Manage. The field suggests labels already
  in use, so you don't end up with near-duplicates.
- **Grouped view on Manage.** A new selector switches between the flat list (default) and a
  grouped view, where sites are bucketed under their group heading with a site count, sorted A→Z
  and **Ungrouped** last. Group headings are collapsible and stay collapsed across reloads, so a
  long list folds down to a few lines. The search box matches group labels too, and hides groups
  left with no matching site.
- The label is stored in the site's own `.env` and is purely cosmetic — existing sites start
  ungrouped and nothing changes until you label them.

## 0.5.15

- **Easier to collapse a site.** The collapse control on the Manage dashboard is now the whole
  site-name row, not just a tiny chevron: click anywhere on the name to collapse or expand. The
  chevron is larger and clearer, and the row is keyboard-focusable (Enter/Space). The site's
  links below the name are unaffected.

## 0.5.14

- **The Manage dashboard no longer blanks out.** Bringing a site Down or Destroying it could
  momentarily empty the whole sites list until you reloaded. Cards now stay on screen through a
  transient refresh error, and a destroyed site keeps its live progress log until the operation
  finishes before the card is removed cleanly.
- **Collapse sites.** A chevron next to each site name collapses its card to a one-line summary
  and expands it again; the state is remembered in your browser. New Collapse all / Expand all
  buttons act on the whole list.
- **Filter sites.** A search box above the list narrows it as you type, matching name, URL or
  blueprint.

## 0.5.13

- **Activation no longer requires a passkey up front.** On a device without a built-in
  authenticator (e.g. a PC with no Windows Hello/PIN), you can now finish administrator
  activation with your password and authenticator code, and **add a passkey later** from a
  one-click banner in the cockpit. Previously the setup screen forced passkey creation, so
  such machines could get stuck with *“The operation either timed out or was not allowed.”*
- **Sturdier passkey prompts.** The WebAuthn timeout is raised from 60s to 180s, the setup
  screen warns up front when a device has no built-in passkey, blocks early on non-HTTPS
  contexts, and replaces raw browser errors with guidance (what to do on cancel/timeout,
  missing Windows Hello, or an unsupported browser).

## 0.5.12

- **Docs link in the cockpit header.** Every cockpit page now has a **Docs ↗** link in the
  header that opens the SpawnWP documentation in a new tab — quick access to the guides
  (including the file browser) without leaving your work.

## 0.5.11

- **File browser: a single, clearer scrollbar.** In the per-site file browser the panel's
  inner content now owns scrolling — the folder list scrolls under a fixed breadcrumb, and
  the file editor scrolls in its textarea — instead of nesting a second scrollbar inside the
  card's output box. No more two near-identical vertical scrollbars side by side.

## 0.5.10

- **Fix: the file browser upload no longer requires an extra dependency.** The 0.5.9 upload
  endpoint used multipart form data, which needs `python-multipart` — not present in the
  cockpit environment — so the cockpit failed to start after updating. Uploads now send the
  file as the raw request body, removing the dependency. Update straight from 0.5.8 or
  earlier to get the file browser working; anyone who landed on 0.5.9 should update to this
  release.

## 0.5.9

- **Per-site file browser in the cockpit.** Each site card gains a **📂 Files** action that
  browses, views, edits, uploads and downloads the site's files, rooted at the WordPress
  document root. Every operation runs inside that site's own PHP container as `www-data`, so
  the container boundary is the jail — nothing can reach the host or another site. Browsing
  and downloading are always available; writes (save, upload, delete, rename, new folder)
  require a recent Passkey confirmation, like Destroy and Restore.

## 0.5.8

- **Captured blueprints mirror the origin's WordPress version.** A captured content
  blueprint now records the source site's exact WordPress version (e.g. `6.5.2`) instead
  of always installing the latest release. On the Deploy page you keep the captured
  version (default) or switch to Latest, just like the PHP version. The exact core is
  fetched at build time and the base image is keyed on PHP only, so any published version
  works. Built-in blueprints still track `latest`; the bundled Deploy plugin is `0.3.2-dev`.

## 0.5.7

- **Security hardening.** A source-level audit of the cockpit and the Deploy plugin found
  no critical or high-severity issues; this release tightens the remaining defense-in-depth
  edges. The cockpit sends a strict Content-Security-Policy on every response, escapes single
  quotes and backticks in output, and hardens the Adminer sign-in bridge. The Deploy plugin
  routes outbound requests through WordPress's SSRF-guarded `wp_safe_remote_*` API and stores
  its connection keys more robustly. No configuration changes and no migrations.

## 0.5.6

- **Safer spawns from captured blueprints.** A captured site can carry security or
  login plugins (IP allow-lists, passwordless login, lockouts) that would lock you out
  of the new site. Spawning from a captured blueprint now **deactivates all plugins by
  default** — they are installed but inactive — and a dismissible notice in the new
  site reminds you to reactivate them one at a time. A checkbox on the Deploy page
  turns this off to start with them active, as captured.
- **Clearer credentials.** The Deploy page now states that a captured blueprint creates
  a **fresh administrator** and never includes the source site's user accounts or
  passwords, so you know to use the new site's own credentials.

## 0.5.5

- **Fix: sites spawned from a captured content blueprint could boot with debug
  errors printed on the page** — a plugin notice was emitted before headers, giving
  `Cannot modify header information - headers already sent` and a broken site. New
  sites now start with `WP_DEBUG` genuinely off (unless the blueprint asks for it),
  debug output goes to `wp-content/debug.log`, and on-screen display follows the
  Deploy *display_errors* toggle instead of WordPress's default. Existing sites are
  unaffected; a broken one is fixed with
  `wp config set WP_DEBUG false --raw`.
- Under the hood: `WORDPRESS_DEBUG` is left empty (not the string `"false"`, which the
  WordPress image reads as truthy) when debug is off, and `WP_DEBUG_LOG` /
  `WP_DEBUG_DISPLAY` are set in `WORDPRESS_CONFIG_EXTRA` (the image ignores the
  matching env vars).

## 0.5.4

- **SpawnWP Deploy plugin, environment-aware (0.3.0-dev)**: the plugin now detects
  whether it runs inside a SpawnWP cockpit site and leads with a single job —
  turning a configured site into a reusable **blueprint**. Publishing a finished
  site out is demoted to a collapsible *Advanced* panel, and only the role that
  applies to the current environment is offered (publish-out on cockpit sites,
  receive on external destinations). The dashboard carries the SpawnWP brand.
- **Optional plugin at spawn**: creating a site from the Deploy page now has an
  *Install the SpawnWP Deploy plugin* checkbox. When ticked, the cockpit installs
  and activates the plugin on the new site so it can create blueprints or publish
  itself out. The signed plugin ships inside the SpawnWP release and is installed
  offline — no download required.
- Telemetry, security and blueprint formats are unchanged.

## 0.5.3

- **System page**: PHP images, blueprint capture and storage now use distinct,
  consistent panels; pairing-code generation is presented as a clear primary action.
- **Security confirmation**: the recent-auth dialog is explicitly centered, scrolls
  safely on small screens and respects reduced-motion preferences.
- **UI typography and controls**: a shared readable scale, spacing, focus states and
  button treatment now cover every cockpit page, login and first activation.

## 0.5.2

- **Deploy blueprint catalog**: built-in blueprints, captured blueprints and
  administrator-authored manifests are now grouped under **SpawnWP blueprints**,
  **Your blueprints** and **Custom manifests**. The ambiguous `Template` badge has
  been removed.

## 0.5.1

- **Updates page**: no more spurious red error while the cockpit restarts itself
  during a dashboard update. The brief 502/JSON-parse window of the self-restart is
  now treated as transient reconnection; only a failure explicitly reported by the
  updater is shown as an error.
- **Login page**: retrying "Verify code and create passkey" after a rejected
  authenticator code no longer crashes with `v.replace is not a function` — the
  passkey ceremony options are cloned per attempt.
- Test suite: the authentication tests now rebind their temporary database path
  unconditionally and assert it, so they can never touch a live cockpit database
  regardless of module import order.

## 0.5.0

- **WP-CLI console**: every site card in the cockpit gains a **⌨ WP-CLI** button that
  opens a one-line console. Commands run as a single non-interactive `wp` process
  inside that site's PHP container (no shell, no host access) and the output streams
  live into the card's output box — long jobs show progress line by line. Session
  command history with ↑/↓.
- Interactive subcommands that need a real terminal (`wp shell`, `wp db cli`,
  `--prompt`) are rejected with an explanation; `wp db query "SELECT ..."` and the
  rest of WP-CLI — including commands registered by installed plugins — work as in
  a script. Commands that ask for confirmation abort safely without a `--yes`; the
  console reminds you to add it.
- Documented the console's model and limits in
  [Using the cockpit](using-the-cockpit.md#the-wp-cli-console).
- Telemetry (consented installs only): new aggregate counter `wp_cli_commands`.

## 0.4.0

- **Content blueprints**: capture an already-configured WordPress site as a reusable
  blueprint on your own SpawnWP server. Install the SpawnWP Deploy plugin (0.2.0+) on
  the configured site, pair it with a single-use code generated on the cockpit's
  **System → Template connections**, choose what to capture (plugin files, theme
  files, media uploads, database — all on by default) and press *Create blueprint*.
  The capture is pushed over Ed25519-signed chunked uploads (same request format as
  site-to-site deploys), verified, hardened and installed atomically; it then appears
  under **Your blueprints** on the **Deploy** page, with payload size, capture summary and
  an estimated spawn time.
- New blueprint **manifest schema v2** (`schema_version: 2`) for captured payloads,
  allowed only in `/etc/spawnwp/blueprints.d/`; payloads live under
  `/var/lib/spawnwp/blueprints/<id>/`. Existing schema v1 blueprints are unchanged.
- **Privacy by construction**: the capture rewrites the source site URL to a fixed
  placeholder before upload, so the source URL never reaches the SpawnWP server; users
  and passwords are never included; each spawned site gets fresh credentials and the
  placeholder is rewritten to the new site URL.
- **License caveat surfaced**: plugins that are not from WordPress.org are listed in
  the manifest and flagged both at capture time and on the Deploy card — sites spawned
  from the blueprint may require new license keys or re-activation for those plugins.
- Re-capturing with an existing blueprint id offers a **replace** flow: the old
  payload is kept until the new one is fully verified, then swapped atomically.
- The capture form lets you widen the allowed PHP versions; the default pins to the
  source site's PHP version.
- New cockpit ingest API under `/api/ingest/` (signature-authenticated, rate-limited)
  plus session-side endpoints to generate pairing codes, revoke connections and delete
  content blueprints. Existing installations get the nginx changes through an update
  migration.
- Telemetry (notice v3 consents only): new aggregate counter `blueprint_captures`.
- SpawnWP Deploy plugin **0.2.0-dev**: new "Create a SpawnWP blueprint from this
  site" panel, plugin inventory (wp.org vs premium/custom), capture options and
  database-content disclaimer. The existing one-time site transfer is unchanged.

## 0.3.17

- The installer now offers to **pre-build the shared PHP 8.3 image** (default: yes),
  trading ~5 extra minutes of installation and ~1.8 GB of disk for a fast (~35 s)
  first site creation. Skipping keeps today's behaviour: the first create builds the
  image. Scripted installs can pre-seed `PREBUILD_PHP_IMAGE=0/1`. A pre-build
  failure never fails the installation.

## 0.3.16

- **Telemetry notice v3**: installations that consent under the new notice also share
  aggregate performance counters (warm/cold create durations, failure counts,
  healthcheck timeouts), aggregate feature-usage counters (blueprints, temporary
  sites, PHP settings, image refresh/delete, PHP switches) and rounded machine
  specifications (CPU count, RAM, disk and Docker space). Existing v2 consents keep
  sending exactly the minimal payload they agreed to until their natural 90-day
  renewal. Still strictly anonymous and aggregate — never domains, IPs, email,
  usernames, site names, content or logs.
- Local aggregate counters are now collected in `/var/lib/spawnwp/metrics.json`
  regardless of telemetry consent (new `lib-metrics.sh` helper, atomic and
  best-effort) — groundwork for future cockpit statistics.
- The Deploy PHP settings badge now reads **"N custom values"** instead of the
  ambiguous "modified".

## 0.3.15

- Redesigned the **Deploy** page: a clear stepped flow (blueprint → configure →
  create), aligned fields, and a launch bar showing the destination URL, a live
  **expected-time estimate** (it knows whether the chosen PHP version's image is
  already built) and the Create button. The PHP settings section is now a proper
  collapsible panel with per-field hints, a "modified" indicator and a reset.
- Blueprint cards now show the **approximate deploy time** (~35 sec; ~1–2 min for
  Development, which installs plugins), with a note that the first deploy on a
  not-yet-built PHP version adds a one-off ~5-minute image build.
- **Temporary sites**: an optional lifetime at creation (1/3/7/30 days). Expired
  sites are destroyed automatically by an hourly check (no backups kept — they are
  disposable by design). Manage shows a countdown badge and lets you extend the
  lifetime or make the site permanent.
- Fixed the System tab stuck on "Loading": the asset cache-busting version was not
  bumped in 0.3.14, so browsers kept the previous JavaScript. The version string is
  now tied to the SpawnWP release and enforced by a static test.
- Fixed `destroy-project.sh` leaving orphaned nginx location blocks behind on hosts
  serving from `sites-enabled/default` — dangerous once internal ports get reused
  by new sites.

## 0.3.14

- New **System** cockpit tab: inventory of the shared PHP images (size, age, which
  sites use them) with manual **Refresh** (rebuild now with the latest WordPress) and
  **Delete** (only for images no site uses), plus a Docker disk-usage breakdown.
- Removed the automatic 7-day image rebuild introduced in 0.3.13: deploys never pay a
  surprise 5-minute build any more. Images older than 7 days are flagged as stale (in
  System and with a deploy notice) and refreshed only when you choose.
- Optional **auto-delete of unused images** after a configurable number of days
  (0 = manual only, the default); images used by any site are never touched. A daily
  timer is installed by a migration on existing hosts.
- Per-site **PHP settings**: memory_limit, upload/post sizes, execution time,
  input vars/time and display_errors, settable in the Deploy form (advanced section)
  and editable later from Manage (~2s php restart, no image rebuild). Raising the
  upload sizes aligns the nginx limits automatically, up to 512M. Available for sites
  created from 0.3.14 onward.

## 0.3.13

- Site creation no longer rebuilds the PHP image every time: the image is built only
  on first use of a PHP version, when the build context changes, or when it is older
  than 7 days (`SPAWNWP_IMAGE_MAX_AGE_DAYS`; `SPAWNWP_REBUILD=1` forces a build).
  Creating a site on an already-built PHP version now takes about 35 seconds; the
  one-off first build per PHP version takes about 5 minutes, and the cockpit now
  shows a clear notice when a deploy includes it.
- Docker build cache is trimmed right after each image build, and the weekly prune
  now drops cache unused for 72 hours (was 168) — this cache could previously grow
  by several GB per created site.
- Fixed the MariaDB tuning config, which was never applied (the stack mounted a file
  that did not exist, so Docker created an empty directory in its place). New sites
  now use a small development profile: ~60 MB less preallocated disk and a lower
  memory footprint per database. Existing sites keep their current behaviour;
  recreate a site to pick up the new profile.

- Widened the first-run authenticator window to ±60 seconds so a small server clock
  drift no longer rejects every TOTP code during enrollment.
- Applied the same tolerance to password-plus-TOTP fallback sign-in; the single-use
  replay guard is unchanged.
- Replaced the generic setup rejection message with guidance pointing at the real
  causes: server clock skew and authenticator apps that ignore the SHA-256 algorithm.

## 0.3.3

- Removed the obsolete source-IP network gate from the installer and cockpit runtime.
- Added an upgrade migration that removes its services, package, configuration and
  installation metadata from existing hosts.

## 0.3.11

- Replaced raw PHP-switch build output in the cockpit with structured phases, a
  progress bar and an explicit first-download notice.
- Kept technical BuildKit output behind an expandable details control.
- Added `.env` rollback and recovery of the previous PHP service when a switch fails.

## 0.3.10

- Added inline Passkey reauthentication for sensitive cockpit actions after the
  ten-minute recent-login window expires.
- Sensitive actions now resume automatically after identity confirmation, while
  logout plus password/TOTP remains available as a fallback.
- Documented a mandatory clean-VPS release acceptance gate.

## 0.3.9

- Moved Docker Buildx state out of read-only `/root` when deployments are started
  by the sandboxed cockpit service.
- Added authenticated, one-click installation of signed SpawnWP updates from the
  Updates page, with restart-aware progress reporting.

## 0.3.8

- Removed the stale `cockpit-allowed.conf` include from per-environment Adminer and
  Mailpit routes generated during deployment.

## 0.3.7

- Fixed first-environment creation by copying the packaged `env.example` template
  to the new project's `.env.example` path.
- Added explicit site-name guidance and inline validation for spaces and other URL-
  unsafe characters on the Deploy page.

## 0.3.6

- Fresh installations now start with an empty cockpit instead of automatically
  building a `wp-dev` WordPress environment with the Development blueprint.
- The installer now reaches the activation report immediately after control-plane
  setup and explicitly introduces the one-time cockpit authentication flow.

## 0.3.5

- Replaced the installer domain regular expression with label-by-label validation
  and normalized accidental terminal whitespace before validation.

## 0.3.4

- Restored the missing runtime Nginx default server config so new environments can
  start cleanly.
- Accepted Ubuntu 26.04 in the installer compatibility check.
- Installer reruns now reset any previous SpawnWP footprint before provisioning,
  so partial attempts no longer leak state into the next bootstrap.
- The installer restores missing Let’s Encrypt Nginx support files when certbot
  leaves them absent on a reused host.
- Aligned the public requirements, README and website copy with the updated support
  matrix.

## 0.3.2

- Added the refreshed public website with an accessible cockpit screenshot slider.
- Published SpawnWP Deploy `0.1.0-dev` as an optional public preview with signed
  downloads and a focused user guide.
- Clarified SpawnWP's self-hosted lab positioning and managed-hosting boundary.

## 0.3.1

- Added explicit 90-day telemetry enable/disable controls to the Updates page.
- Added the minimal self-hosted telemetry receiver, retention cleanup and local report.
- Expanded the privacy notice with payload, retention and revocation details.

## 0.3.0

- Removed HTTP Basic Auth while retaining mandatory application authentication.
- Made SpawnWP passkey or password + TOTP authentication the sole cockpit login.
- Clarified first enrollment with explicit steps, authenticator examples and copyable
  TOTP/recovery material.
- Replaced ambiguous fallback-password terminology and expanded the installer's
  first-time activation instructions.
- Added Nginx rate limiting to authentication ceremonies.
- Added an idempotent host migration that validates Nginx before removing Basic Auth state.

All notable changes to this project are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project aims to follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.2.2] — 2026-06-27

### Fixed

- TOTP enrollment QR code is now visible against the dark login background.

## [0.2.1] — 2026-06-27

### Fixed

- Cockpit static assets can be resolved in isolated validation environments while the
  production default remains `/srv/wp-cockpit/static`.

## [0.2.0] — 2026-06-27

### Added

- One-command Ubuntu/Debian installer with signed releases, TLS, primary environment
  provisioning and a root-only credentials report.
- Mandatory passkey login with password + TOTP fallback, recovery codes, server-side
  sessions, CSRF protection and root recovery.
- Separate, optional 90-day telemetry consent.

## [0.1.1] — 2026-06-27

### Fixed

- Update and rollback health checks now wait for the cockpit HTTP endpoint instead of
  treating an early systemd `active` state as application readiness.

## [0.1.0] — 2026-06-27

First public release.

### Added

- Signed GitHub Release updater with explicit update checks, transactional activation and
  rollback; existing WordPress environments remain untouched.
- Initial public documentation (MkDocs + Material).
- Web cockpit: spawn, start/stop/restart, snapshot/restore, destroy sites; live
  metrics; PHP-version switching; one-click Adminer and Mailpit.
- Two-domain architecture: WordPress content on `DOMAIN`, authenticated cockpit and
  admin tools on `COCKPIT_DOMAIN`, on a single SAN TLS certificate.
- Built-in WordPress.org QA toolchain: Plugin Check, Theme Check, PHP_CodeSniffer
  (WPCS) + PHPCompatibilityWP, PHPStan + WP stubs, Query Monitor, WP Crontrol, User
  Switching; per-site Mailpit.
- Security defaults: automatic HTTPS, dropped Linux capabilities, no Docker socket
  exposure, loopback-only service
  ports, per-install random secrets.

[Unreleased]: https://github.com/tts-empire/spawnwp/compare/v0.5.52...HEAD
[0.5.52]: https://github.com/tts-empire/spawnwp/compare/v0.5.51...v0.5.52
[0.5.51]: https://github.com/tts-empire/spawnwp/compare/v0.5.50...v0.5.51
[0.5.50]: https://github.com/tts-empire/spawnwp/compare/v0.5.49...v0.5.50
[0.5.49]: https://github.com/tts-empire/spawnwp/compare/v0.5.48...v0.5.49
[0.5.48]: https://github.com/tts-empire/spawnwp/compare/v0.5.47...v0.5.48
[0.5.47]: https://github.com/tts-empire/spawnwp/compare/v0.5.46...v0.5.47
[0.5.46]: https://github.com/tts-empire/spawnwp/compare/v0.5.45...v0.5.46
[0.5.45]: https://github.com/tts-empire/spawnwp/compare/v0.5.44...v0.5.45
[0.5.44]: https://github.com/tts-empire/spawnwp/compare/v0.5.43...v0.5.44
[0.3.11]: https://github.com/tts-empire/spawnwp/compare/v0.3.10...v0.3.11
[0.3.10]: https://github.com/tts-empire/spawnwp/compare/v0.3.9...v0.3.10
[0.3.9]: https://github.com/tts-empire/spawnwp/compare/v0.3.8...v0.3.9
[0.3.8]: https://github.com/tts-empire/spawnwp/compare/v0.3.7...v0.3.8
[0.3.7]: https://github.com/tts-empire/spawnwp/compare/v0.3.6...v0.3.7
[0.3.6]: https://github.com/tts-empire/spawnwp/compare/v0.3.5...v0.3.6
[0.3.5]: https://github.com/tts-empire/spawnwp/compare/v0.3.4...v0.3.5
[0.3.4]: https://github.com/tts-empire/spawnwp/compare/v0.3.3...v0.3.4
[0.2.2]: https://github.com/tts-empire/spawnwp/compare/v0.2.1...v0.2.2
[0.2.1]: https://github.com/tts-empire/spawnwp/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/tts-empire/spawnwp/compare/v0.1.1...v0.2.0
[0.1.1]: https://github.com/tts-empire/spawnwp/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/tts-empire/spawnwp/releases/tag/v0.1.0
