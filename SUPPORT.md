# Support

TRIPFIELD is a small, independent artwork maintained by one person. Support is best effort and there is no paid support tier.

## Getting help

- **Bug or unexpected behaviour:** open an issue using the bug report template. Include browser, device, steps and what you expected. Screenshots of the interface are welcome, but **never attach a real trip export, real share link or personal trip data**. Use the built-in random sample or the synthetic fixtures in `tests/fixtures/`.
- **An export that does not load:** open an export-format issue with the provider (Uber or Bolt), the export type and the CSV header row only. Do not paste trip rows.
- **Security or privacy concern:** do not open a public issue. Follow [`SECURITY.md`](SECURITY.md) and report privately through GitHub Security Advisories or email.
- **Questions about the artwork:** read [`README.md`](README.md), [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) and [`PRIVACY_AUDIT.md`](PRIVACY_AUDIT.md) first.

## Supported versions

Only the latest release on `main` is supported. See [`SECURITY.md`](SECURITY.md).

## Before you ask

Please run `npm run check` if you are working from source. For the live site, check whether the issue reproduces with the **Use randomly generated data** sample: that separates an artwork bug from your export's fields.
