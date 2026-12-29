# Changelog

All notable changes to this plugin are listed here. Versions follow
[Semantic Versioning](https://semver.org/). Each release tag is `vX.Y.Z` and matches
`version` in `shot-import.reaplugin/manifest.json`.

## [0.1.4] - 2026-12-29

### Added

- The plugin is now licensed under GPL-3.0.
- The MIT notice for the QR code encoder, derived from Project Nayuki's generator.

## [0.1.3] - 2026-12-11

### Changed

- The shot-history menu entry is now **Import Decent Profiles**.

## [0.1.2] - 2026-12-11

### Changed

- The shot-history menu entry is now **Import shared profiles from Decent**.
- The overlay also shows the QR code for opening the page on a phone.

## [0.1.1] - 2026-12-11

### Added

- A long-press entry on the shot history panel in Streamline: **Import profile from
  Decent**. It opens the import form in a dialog over the dashboard, so a link can
  be pasted without leaving the page. Tapping outside the dialog or pressing Escape
  closes it, so the dialog has no close button.
- A QR code on the plugin page for opening it on a phone on the same Wi-Fi network,
  using Decaid's reported LAN address instead of `localhost`.
- `skin` endpoint declaring that `menu-item` surface.

### Changed

- The plugin name is now **Shot import**, and the import page works both standalone
  and as an overlay.

### Fixed

- The import page only allows framing by Decaid's own host or loopback. Before, it
  echoed any `Origin`/`Referer` into `frame-ancestors`, so any website could frame
  the form.

## [0.1.0] - 2026-12-08

### Added

- Import the profile from a shared `https://decentespresso.com/shot/<machine>/<shot>`
  link into the Decaid profile library, optionally loading it onto the machine.
- `ui` endpoint: a page where users paste a link.
- `import` endpoint: a JSON API for skins, with stable error codes.
