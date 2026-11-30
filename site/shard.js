// gid "<name>|<f|n>|<bp>" -> history shard. Must match collect.py shard_of: zlib.crc32(name.encode()) % 512
const T = Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});

export function crc32(s) {
  let c = -1;
  for (const b of new TextEncoder().encode(s)) c = T[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

// the name may contain "|": split on the last two
export const shardOf = (gid) => String(crc32(gid.slice(0, gid.lastIndexOf("|", gid.lastIndexOf("|") - 1))) % 512);
