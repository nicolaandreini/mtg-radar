import assert from "node:assert/strict";
import { withRef } from "./ref.js";
import { crc32, shardOf } from "./shard.js";

const C = "share_code=nicolaninoandreini";
assert.equal(withRef("https://www.cardtrader.com/en/cards/1"), `https://www.cardtrader.com/en/cards/1?${C}`);
assert.equal(withRef("https://x.com/a?b=1"), `https://x.com/a?b=1&${C}`);
assert.equal(withRef("https://x.com/a?b=1#top"), `https://x.com/a?b=1&${C}#top`);
assert.equal(withRef("https://x.com/a#top"), `https://x.com/a?${C}#top`);

assert.equal(crc32("Lightning Bolt"), 3269743464); // python3 -c "import zlib; print(zlib.crc32(b'Lightning Bolt'))"
assert.equal(shardOf("Lightning Bolt|n|1234"), "360");
assert.equal(shardOf("Lim-Dûl's Vault|f|9"), "357"); // UTF-8 bytes, like name.encode()
assert.equal(shardOf("A|B|n|9"), String(crc32("A|B") % 512));
