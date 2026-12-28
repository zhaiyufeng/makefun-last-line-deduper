// Last-Line Deduper: keep each distinct line once, at its last occurrence,
// in the order of those last occurrences. Byte-exact, LF is the only line end.
//
// Method: walk the input bytes backwards, hashing each line (FNV-1a over its
// bytes in reverse) into an open-addressing table. A hash hit is always
// confirmed by comparing every byte, so hash collisions (the tests plant
// them) cannot merge two different lines. A line seen for the first time on
// this backward walk is a last occurrence: it is copied to a compaction
// cursor that moves left from the end of the buffer, so the kept lines end
// up together, in order, at the tail of the same buffer. The table stores
// each kept line's compacted position, which never moves again, so later
// byte comparisons read the kept copy. No other process is started.

import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

const inputDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outputDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const name = readdirSync(inputDir)[0];
let buf = readFileSync(inputDir + '/' + name);

if (buf.length === 0) {
  writeFileSync(outputDir + '/' + name.slice(0, -3) + '.out', buf);
} else {
  // The task promises a trailing LF; add one if it is missing so the last
  // line is treated like every other line and written back with its LF.
  if (buf[buf.length - 1] !== 10) buf = Buffer.concat([buf, Buffer.from('\n')]);

  // Hash table sized from the file: distinct lines are at most the line
  // count, and lines average several bytes. It doubles if it fills past
  // three quarters, so a file of very short distinct lines still works.
  let cap = 1024;
  while (cap < buf.length / 8 && cap < 1 << 22) cap *= 2;
  let mask = cap - 1;
  let starts = new Int32Array(cap).fill(-1);
  let lens = new Int32Array(cap);
  let hashes = new Uint32Array(cap);
  let count = 0;

  const grow = () => {
    const oldStarts = starts;
    const oldLens = lens;
    const oldHashes = hashes;
    cap *= 2;
    mask = cap - 1;
    starts = new Int32Array(cap).fill(-1);
    lens = new Int32Array(cap);
    hashes = new Uint32Array(cap);
    for (let i = 0; i < oldStarts.length; i++) {
      if (oldStarts[i] < 0) continue;
      let idx = oldHashes[i] & mask;
      while (starts[idx] >= 0) idx = (idx + 1) & mask;
      starts[idx] = oldStarts[i];
      lens[idx] = oldLens[i];
      hashes[idx] = oldHashes[i];
    }
  };

  let writePos = buf.length;
  let end = buf.length - 1; // index of the LF ending the current line
  let hash = 2166136261; // FNV-1a offset basis
  for (let i = buf.length - 2; i >= -1; i--) {
    if (i >= 0 && buf[i] !== 10) {
      hash ^= buf[i];
      hash = Math.imul(hash, 16777619); // FNV prime
      continue;
    }
    // buf[i] is the LF before this line (or i is -1 at the file start).
    const start = i + 1;
    const len = end - start;
    const h = (hash ^ (hash >>> 13)) >>> 0;
    let idx = h & mask;
    let fresh = true;
    for (;;) {
      const stored = starts[idx];
      if (stored < 0) {
        starts[idx] = writePos - (len + 1);
        lens[idx] = len;
        hashes[idx] = h;
        count++;
        break;
      }
      if (hashes[idx] === h && lens[idx] === len) {
        let equal = true;
        for (let j = 0; j < len; j++) {
          if (buf[stored + j] !== buf[start + j]) {
            equal = false;
            break;
          }
        }
        if (equal) {
          fresh = false;
          break;
        }
      }
      idx = (idx + 1) & mask;
    }
    if (fresh) {
      if (count * 4 > cap * 3) grow();
      writePos -= len + 1;
      if (writePos !== start) {
        if (len <= 16) {
          // Copy backwards: the destination is at or after the source, so
          // a forward copy would overwrite source bytes not yet read.
          for (let j = len; j >= 0; j--) buf[writePos + j] = buf[start + j];
        } else {
          buf.copyWithin(writePos, start, end + 1);
        }
      }
    }
    end = i;
    hash = 2166136261;
  }

  writeFileSync(outputDir + '/' + name.slice(0, -3) + '.out', buf.subarray(writePos));
}
