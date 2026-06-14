// Live demo (public demo key, no signup) of the endpoints that work on demo codes,
// plus an address-validation snippet that needs a real key.
//   npm install zip-codes-api
//   node examples/autocomplete-and-validate.mjs
import { ZipCodesClient } from "zip-codes-api";

const client = new ZipCodesClient({ apiKey: "zc_test_DEMOAPIKEY000000000000" });

// 1. ZIP / postal / place autocomplete (typo-tolerant). Try "9021" -> 90210, 90210-...
const sug = await client.suggest("9021", { limit: 5 });
console.log("suggestions:", sug.matches.map((m) => m.name ?? m.code).join(", "));

// 2. Quick lookup of a code
const z = await client.quickZip("90210");
console.log("quickZip:", z.city, z.state, "| credits:", client.lastMeta?.credits?.used);

// 3. Address validation + ZIP+4 — validates a full STREET address, so it needs a real
//    key (the demo key only accepts demo codes). Get one free at
//    https://www.zip-codes.com/api/signup, then:
//
//    const live = new ZipCodesClient({ apiKey: "zc_live_..." });
//    const res = await live.address("200 N Spring St, Los Angeles CA 90012");
//    const best = res.matches[0];
//    console.log(best.zip, best.zip4, best.delivery_point);
