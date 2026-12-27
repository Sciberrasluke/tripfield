# ADR 0003 — Share state in the URL fragment (Appendix C v1)

**Status:** superseded for encoding and UI (v2.24 removed link sharing in favour of native file share); the strict `#v=1` decoder remains supported on boot for legacy links

## Context
Visitors should be able to send someone the piece they made — with the full interactive artwork, not a screenshot — without any server storing trip data. Query strings hit server logs/CDNs; a fragment does not. URLs have practical length limits (~48 KB chosen as the full-URL cap).

## Decision
- The entire share state (preset, seed, camera, cutoff, trips) is encoded into the fragment: `#v=1&p=<preset>&s=<uint32>&c=<az>,<pol>,<dist>&t=<epochSec>&d=<base64url>` (`t` omitted when cutoff is at full history). `d` is `deflate-raw` of the Appendix C v1 binary payload, base64url without padding.
- Payload: version u8=1, n u32, t0 + unsigned varint deltas, durations u32 (0 → null), 2 bits per trip for pickup/drop-off coordinate presence (partial-coordinate exports survive), interleaved i32 coords ×1e5, km/fare u32 ×100 (0xFFFFFFFF null), string dicts (currency, product, status; ≤255 entries, ≤200 UTF-8 bytes each, truncated without splitting code points), trips sorted by t0.
- Decode is strict and exception-safe: bounds (1..20,000 trips, 2 MB inflate cap via streaming `Inflate`, trailing compressed/plain bytes rejected, varint/overflow/UTF-8/dict index checks); any failure returns null → boot shows the damaged-link copy. No hang on malicious input.
- Camera ranges match the renderer clamp (pol 0..85, dist 0.35..4, az 0..360); cutoff seconds round **down** (floor) so a shared link never reveals a ride the sender had not reached. The encoder and copy-link UI are retired; `src/share/encode.ts` remains test-only (`share-export.ts` was deleted in v2.28.0).
- The current UI (v2.24+) shares a 9:16 story MP4 through the OS share sheet with title `TRIPFIELD` only, and saves PNG/MP4 downloads. No link is created and no trip data is placed in a URL. Legacy `#v=1` links still decode on boot with the damaged-link error on bad input.

## Consequences
- Recipients get the full interactive piece; bad/old links fail safely.
- Large histories (20k trips with long unique strings) may exceed the URL budget; this is surfaced, not truncated.
- Any format change must bump `v`, update encode/decode/url + Appendix C + tests + an ADR; old links must fail into the damaged copy.
