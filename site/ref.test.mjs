import assert from "node:assert/strict";
import { withRef } from "./ref.js";

const C = "share_code=nicolaninoandreini";
assert.equal(withRef("https://www.cardtrader.com/en/cards/1"), `https://www.cardtrader.com/en/cards/1?${C}`);
assert.equal(withRef("https://x.com/a?b=1"), `https://x.com/a?b=1&${C}`);
assert.equal(withRef("https://x.com/a?b=1#top"), `https://x.com/a?b=1&${C}#top`);
assert.equal(withRef("https://x.com/a#top"), `https://x.com/a?${C}#top`);
