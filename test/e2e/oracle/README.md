# VerdantUI oracle

`verdantui-oracle.mjs` bundles the VerdantUI code a helper has to interoperate with (helper invite and
authorization, `verdant/envelope/2`, IPNS V2 records, HPKE chat sealing). The join test plays the
VerdantUI owner with it, so verdant-x is checked against VerdantUI's own implementation and not against
its own reading of the wire format.

It is generated, never edited: `scripts/build-oracle.sh <VerdantUI checkout>` (the revision is in the
file's first line). Rebuild it when VerdantUI changes the wire format, then run `npm run test:e2e`.
