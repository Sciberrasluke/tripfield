# Bolt rider export support (v2.41.0, 22 December 2026)

## Why Bolt

Bolt is the second ride-hailing source after Uber. Its rider data export is a ZIP like Uber's and, in the documented layout, includes UTC ride timestamps, pickup and destination coordinates, city, price and currency. Only Uber and Bolt exports are accepted; other providers remain out of scope until someone can supply a real export format.

## Public format research

Bolt's official page (https://bolt.eu/en/privacy/rider-data-export/) says the rider export is a ZIP with CSV, JSON, PDF and image files; timestamps are UTC; order history includes vehicle type, country and city, start and end timestamps, pickup and destination coordinates, ride distance, final state, fail reason, price and currency outside the UK.

A published copy of a Bolt data-subject response lists the exact folder and file `Order history/rides.csv` with these columns:

`City name`, `Country`, `Currency`, `Destination address`, `Destination latitude`, `Destination longitude`, `Fail reason`, `Order identifier`, `Payment method`, `Pickup address`, `Pickup latitude`, `Pickup longitude`, `Price`, `Ride ended`, `Ride started`, `Status`

Note the discrepancy: that published column list omits distance and vehicle type, while the official page says they are included. The adapter therefore treats distance and vehicle type as optional. If no distance value exists, it computes the great-circle distance from pickup and destination coordinates and marks `LoadResult.distanceEstimated`, which produces the notice "Distances estimated from pickup and drop-off coordinates". Explicit distance headers with `km`, `mi` or `m` units are converted; an ambiguous distance column that is clearly metre-scaled is divided by 1000.

## Adapter rules

- `src/data/bolt.ts` detects the Bolt header by `Ride started` + pickup/destination latitude and longitude + status or `Ride ended`. Uber headers do not match.
- ZIP candidate paths: `Order history/rides.csv` is preferred; any CSV with a Bolt header can be picked when the path differs. A ZIP with only profile or rentals CSVs is rejected as unsupported.
- Rows with no usable `Ride started` timestamp are rejected and counted; rows missing coordinates, fare, drop-off time or distance remain with null gaps.
- `provider` is `"bolt"`; `product` uses `Vehicle type` when present and otherwise `Bolt`; `status` is lowercased; a row is `cancelled` when status contains cancel/fail/reject/expire or `Fail reason` is non-empty.
- `city` comes from `City name`; `fare` from `Price`; `currency` is uppercased; UK price/currency absence is kept as a gap.
- Distance estimation is only used when no explicit distance is present; whole-number metre values in ambiguous columns are handled heuristically.

## UI and copy

- Landing: CTA `Choose your ride export (.zip)` with the note `Uber and Bolt exports only.`; onboarding sheet titled `Get your Uber or Bolt export` with Uber and Bolt tabs, four retrieval steps for each, provider-specific Open privacy.uber.com / Open Bolt data export buttons, and links to Bolt's privacy request form and help@bolt.eu. Bolt's four steps cover the in-app Menu > your name > Privacy > Personal data path, the missing-option fallback, the emailed ZIP and choosing it unzipped.
- Error copy names Uber and Bolt; unsupported files say only Uber and Bolt exports are accepted.
- Raw HTML fallback, metadata, JSON-LD, `llms.txt`, manifest and `/privacy` name Uber and Bolt where the export path is described; the intro and About say simply "your rides", the random-sample notice says "not your ride data", and the synthetic sample products are unbranded (Standard, Comfort, XL, Black, Green, Van, Assist). `/privacy` has a Legal and trademarks section (09) covering no affiliation with Uber or Bolt, provider terms, no warranty, limitation of liability, third-party links and copyright; About and the landing carry the no-affiliation and no-warranty lines too.
- Story-video insights use UBER for Uber trips, BOLT for Bolt trips, and neutral wording for a mixed provider set. Fraud/insight labels do not say UBER for Bolt data.

## Testing

- `tests/fixtures/sample-bolt.csv` and `sample-bolt.zip` are synthetic: six rides, one cancelled, one UK row without fare, no distance column so every distance is estimated.
- `tests/bolt.test.ts` covers header detection, ZIP picking, direct CSV, UTC parsing, missing fare, cancellation, explicit distance/vehicle columns, metre/mile conversion, rejection and unsupported ZIP.
- `e2e/bolt.spec.ts` uploads the Bolt ZIP and visits all six views; the boot copy, onboarding, error and random-sample e2e/unit tests were updated.
- Uber's golden fixtures in `docs/reference-fixtures/` are untouched.

## Open items

- A real Bolt export from a user has not been seen by this project yet; the source format comes from Bolt's official page and a published DSAR overview. If a real export shows extra columns or different timestamp syntax, add aliases/tests in `src/data/bolt.ts` and `tests/bolt.test.ts` rather than loosening the parser.
- Bolt's in-app download path can be missing on some app versions. The official data export page and privacy web form (https://bolt.eu/en/privacy/data-subject/) are the supported fallback; the app does not link to those automatically.
- Lyft remains unsupported: only the existence of its `DataDictionary` ZIP is documented publicly, not its schema. Do not guess a Lyft parser without a sample or a generic CSV mapper.
