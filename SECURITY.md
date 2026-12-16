# Security and release policy

Supported distribution: official Windows x64 portable releases from this repository. Run with a normal user account; never disable Defender or change global execution policy to use the app.

## Reporting

Use the repository's private vulnerability reporting feature if enabled. If it is unavailable, open an issue requesting a private contact without publishing exploit details, credentials, personal portfolios or backups. No response-time commitment is currently promised.

## Trust boundaries

The dashboard, Python service and update/backup helper bind to loopback. Browser-origin and Host checks restrict local endpoints; the helper also requires its random session token. These controls do not protect against malware or another process running as the same Windows user. Backups are local plaintext files protected by the user's filesystem permissions.

Stable updates resolve the latest published non-prerelease GitHub Release, validate release.json, fetch its exact tag and compare the commit identifier. They fail closed when metadata is missing or changes during installation. Preview updates are an explicit developer-only constructor option. This is GitHub/TLS-based trust, not independent code signing. The updater still installs source and validates it locally; it does not claim atomic replacement of a signed binary artifact.

The Windows archive workflow produces build-provenance attestations. Verify a downloaded archive with `gh attestation verify OptionFinder-windows-x64.zip --repo bergrima/tse-option-finder`. Attestation identifies the build source; it is not Authenticode signing or a guarantee of application safety.

## Maintainer controls required before public release

- Protect main and release tags; require reviewed pull requests and passing CI. Restrict bypass and release permissions; enable strong MFA and maintain recovery access.
- Enable private vulnerability reporting. Keep signing keys outside the repository and CI artifacts.
- Do not overwrite published release assets. Withdraw an unsafe release and publish a new forward release; users ahead of a withdrawn version are not silently downgraded.
- Investigate high/critical dependency advisories. Do not ignore audit findings merely to make CI green.
- Review runtime and third-party notices and API redistribution terms. Sign the launcher/installer when a publisher certificate is available.
- Run the clean-machine release checklist and retain the exact tested ZIP, digest, manifest and attestation.
