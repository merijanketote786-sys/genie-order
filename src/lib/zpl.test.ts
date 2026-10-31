import { describe, expect, it } from "vitest";
import { mmToDots, packMonochrome, zplLabel } from "./zpl";

const px = (r: number, g: number, b: number, a = 255) => [r, g, b, a];

describe("zpl", () => {
  it("converts 50 x 25 mm to 400 x 200 dots at 203 dpi", () => {
    expect(mmToDots(50, 203)).toBe(400);
    expect(mmToDots(25, 203)).toBe(200);
  });

  it("packs black pixels MSB first and pads rows to whole bytes", () => {
    // 10 px wide, 1 row: black, white, black, then white…, last pixel black
    const row = [px(0, 0, 0), px(255, 255, 255), px(0, 0, 0), ...Array.from({ length: 6 }, () => px(255, 255, 255)), px(0, 0, 0)].flat();
    const { bytesPerRow, data } = packMonochrome(row, 10, 1);
    expect(bytesPerRow).toBe(2);
    expect(Array.from(data)).toEqual([0b10100000, 0b01000000]);
  });

  it("never prints transparent pixels", () => {
    const { data } = packMonochrome(px(0, 0, 0, 0), 1, 1);
    expect(data[0]).toBe(0);
  });

  it("builds a label job with size, graphic and copy count", () => {
    const job = zplLabel({ widthDots: 8, heightDots: 1, bytesPerRow: 1, data: new Uint8Array([0xff]), copies: 3 });
    expect(job).toBe("^XA^PW8^LL1^LH0,0^FO0,0^GFA,1,1,1,FF^FS^PQ3,0,1,Y^XZ\n");
  });
});
