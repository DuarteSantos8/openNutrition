# Changelog

Newest first. Each release is a `## vX.Y.Z (YYYY-MM-DD)` section, and the release notes on GitHub are
that section. Written for the people using the app: what changed for them, short.

## Unreleased

**On your own server**
- NixOS now has a first-class path: a Nix flake and a `services.opennutrition` NixOS module in
  `contrib/nix`, no Docker needed. PostgreSQL, the migrations and the server are declarative systemd
  services; the whole stack is described in [docs/NIX.md](docs/NIX.md), and `nix run .#opennutrition`
  runs it locally with one command.
- The one-off jobs the Docker `tools` service runs (`db:migrate`, `db:seed`, the food imports) have
  Nix equivalents: `opennutrition-migrate`, `opennutrition-seed`, `opennutrition-import-*`.

## v0.3.0 (2026-11-30)

The first release on GitHub, and the version the public beta starts with on 5 December.

**Get it**
- Android: the APK on this release and on opennutrition.ch, or the Google Play beta.
- iPhone: the TestFlight beta.
- Your own server: Docker images on GitHub Packages, `ghcr.io/duartesantos8/opennutrition` and
  `ghcr.io/duartesantos8/opennutrition-tools`, for amd64 and arm64.

**New in the apps**
- Use on this phone only, now on the iPhone too (from TestFlight build 4): no server, no account, the foods built in.
- The barcode scanner reads codes on the phone itself. Google's ML Kit is gone, so nothing about a
  scan goes to Google.
- Health Connect on Android, like Apple Health on the iPhone: what each logged day adds up to is
  written there when you switch it on (energy, nutrients and water). Nothing is read back.
- Android APK updates download by themselves and install with one tap; one download at a time, only
  complete files, cleaned up afterwards.
- The app shows which server it uses, checks it live, and lets you change it before signing in.
- A start animation: the kiwi builds itself while the app starts.
- A Google Play build without the updater and exact alarms.

**On the server**
- Settings shows the server's real version instead of 0.1.0.
- The demo script can sign up on an invite-only server.

**Project**
- New README and documentation: self-hosting, configuration, phone apps, how targets are worked out,
  FAQ, contributing, security, privacy, notices.
