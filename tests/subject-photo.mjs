import assert from 'node:assert/strict';
import { backgroundMask, maskBounds, subjectFor } from '../src/subject-photo.js';

const width = 100, height = 70;
const data = new Uint8ClampedArray(width * height * 4).fill(255);
for (let y = 20; y < 45; y++) for (let x = 15; x < 85; x++) {
  const left = x < 44 && (x < 19 || x > 39 || y < 24 || y > 40);
  const right = x > 54 && (x < 59 || x > 80 || y < 24 || y > 40);
  if (!left && !right && !(x >= 44 && x <= 54 && y > 27 && y < 32)) continue;
  const offset = (y * width + x) * 4;
  data[offset] = data[offset + 1] = data[offset + 2] = 25;
}
const result = backgroundMask({ data, width, height });
assert.equal(result.alpha[0], 0);
assert.equal(result.alpha[25 * width + 16], 255);
assert.equal(result.alpha[30 * width + 30], 0);
assert(result.bounds[2] < 1);
const cropped = backgroundMask({ data, width, height }, { region: [.1, .1, .8, .7] });
assert.equal(cropped.alpha[69 * width + 99], 0);
assert.throws(() => backgroundMask({ data, width, height }, { region: [0, 0, -1, 1] }));
assert.throws(() => maskBounds(new Uint8ClampedArray(4), 2, 2));
const subject = { sourceUrl: '/old.png', url: '/cutout.png', methodVersion: 'subject-mask-v1' };
assert.equal(subjectFor({ subjects: { a: subject } }, { id: 'a', url: '/old.png' }), subject);
assert.equal(subjectFor({ subjects: { a: subject } }, { id: 'a', url: '/new.png' }), null);
console.log('Background mask, transparent lens opening, region and source invalidation checks passed.');
