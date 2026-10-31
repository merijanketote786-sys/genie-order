import { test } from "node:test";
import { strict as assert } from "node:assert";
import { mmToDots, packMonochrome, zplLabel } from "./zpl";

const px = (r: number, g: number, b: number, a = 255) => [r, g, b, a];

test("converts 50 x 25 mm to 400 x 200 dots at 203 dpi", () => {
  assert.equal(mmToDots(50, 203), 400);
  assert.equal(mmToDots(25, 203), 200);
});

test("packs black pixels MSB first and pads rows to whole bytes", () => {
  const row = [px(0, 0, 0), px(255, 255, 255), px(0, 0, 0), ...Array.from({ length: 6 }, () => px(255, 255, 255)), px(0, 0, 0)].flat();
  const { bytesPerRow, data } = packMonochrome(row, 10, 1);
  assert.equal(bytesPerRow, 2);
  assert.deepEqual(Array.from(data), [0b10100000, 0b01000000]);
});

test("never prints transparent pixels", () => {
  const { data } = packMonochrome(px(0, 0, 0, 0), 1, 1);
  assert.equal(data[0], 0);
});

test("builds a label job with size, graphic and copy count", () => {
  const job = zplLabel({ widthDots: 8, heightDots: 1, bytesPerRow: 1, data: new Uint8Array([0xff]), copies: 3 });
  assert.equal(job, "^XA^PW8^LL1^LH0,0^FO0,0^GFA,1,1,1,FF^FS^PQ3,0,1,Y^XZ\n");
});
