import { describe, expect, it } from "vitest";
import { QR_MAX_VERSION, encodeQrMatrix, type QrMatrix } from "./qrCode";

// The referral link below, encoded by encodeQrMatrix and decoded back to the
// same text by two independent scanners (zxing-cpp and OpenCV) on Dec 10 2026:
// version 4, error correction level M. A change to any module fails this pin.
const GOLDEN_URL = "https://skipwait.me/refer/wipro/quietfalcon";
const GOLDEN = [
  "#######.#...##.##.#....#..#######",
  "#.....#...#.###...###.....#.....#",
  "#.###.#..#.##.######.#..#.#.###.#",
  "#.###.#.#.#....###...###..#.###.#",
  "#.###.#.#.##.#..#..#..#...#.###.#",
  "#.....#.#.....##....#..##.#.....#",
  "#######.#.#.#.#.#.#.#.#.#.#######",
  "........#####....#####..#........",
  "#...#.###......###...###.#####..#",
  "#.#.#...#.###.#####..#.#.#...##..",
  ".#....##..##.###..#.#..#.....#.#.",
  ".####..##.#.##.##..##.##.#.....#.",
  "#..#..#..#.###.##.....#.#.#.##.##",
  "#...##....#.###...####..##.#.##..",
  "#.##.##.##...#.#..#.####.###...#.",
  "##.##...#..#...###...#..###.#....",
  "#..#.###..#......#.#####..#.#..#.",
  "#....#..#..##.###.#.#.##.....##..",
  "#.#..##.#..#..##.#..########.#.#.",
  "#..#.#..#..#..#..##.##.#...#...##",
  ".#.####...##..#...###..##.#.##...",
  "###.#..#.##.###.#..#..##.#.#...#.",
  "..##.####.##..#.####.#.##..##..#.",
  ".....#....#.#....######.###.#..##",
  "###.#.####..#..###..##.######..#.",
  "........#.#.##.###...#..#...#.##.",
  "#######.#..##.##..#.#...#.#.##...",
  "#.....#...###.......#.#.#...#..##",
  "#.###.#.#.#.##.##.....#.######...",
  "#.###.#...#.......####.#..######.",
  "#.###.#...#..###....#..##.###....",
  "#.....#..##...####...####........",
  "#######.#..##.#..########....#..#",
];

// An independent reader built from ISO/IEC 18004 tables, not from the encoder's
// helpers: it checks the format and version words, unmasks, de-interleaves, proves
// every Reed-Solomon block has zero syndromes and parses the byte-mode text back.
const ALIGNMENT: readonly (readonly number[])[] = [[], [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
const LEVEL_M_BLOCKS: readonly (readonly [number, number])[] = [[0, 0], [1, 10], [1, 16], [1, 26], [2, 18], [2, 24], [4, 16], [4, 18], [4, 22], [5, 22], [5, 26]];
const MASK_RULES: readonly ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  x => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

const EXP: number[] = [];
for (let i = 0, value = 1; i < 255; i++, value = (value << 1) ^ (value & 0x80 ? 0x11d : 0)) EXP.push(value & 0xff);
const LOG: number[] = Array(256).fill(0);
EXP.forEach((value, i) => { LOG[value] = i; });
const gfTimes = (a: number, b: number) => (a === 0 || b === 0 ? 0 : EXP[(LOG[a] + LOG[b]) % 255]);

function bchRemainder(value: number, generator: number, degree: number): number {
  let remainder = value << degree;
  for (let bit = 31; bit >= degree; bit--) if ((remainder >>> bit) & 1) remainder ^= generator << (bit - degree);
  return remainder;
}

function functionModules(version: number): boolean[][] {
  const size = version * 4 + 17;
  const fixed = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const mark = (x0: number, y0: number, width: number, height: number) => {
    for (let y = y0; y < y0 + height; y++) for (let x = x0; x < x0 + width; x++) fixed[y][x] = true;
  };
  mark(0, 0, 9, 9);
  mark(size - 8, 0, 8, 9);
  mark(0, size - 8, 9, 8);
  // Alignment patterns before the timing lines: from version 7 some sit on them.
  const centres = ALIGNMENT[version];
  for (const cy of centres) for (const cx of centres) if (!fixed[cy][cx]) mark(cx - 2, cy - 2, 5, 5);
  for (let i = 0; i < size; i++) { fixed[6][i] = true; fixed[i][6] = true; }
  if (version >= 7) { mark(size - 11, 0, 3, 6); mark(0, size - 11, 6, 3); }
  return fixed;
}

function readQr(matrix: QrMatrix): string {
  const size = matrix.length;
  const version = (size - 17) / 4;
  expect(Number.isInteger(version) && version >= 1 && version <= QR_MAX_VERSION).toBe(true);
  for (const row of matrix) expect(row).toHaveLength(size);
  const dark = (x: number, y: number) => (matrix[y][x] ? 1 : 0);

  let first = 0;
  let second = 0;
  for (let i = 0; i <= 5; i++) first |= dark(8, i) << i;
  first |= dark(8, 7) << 6;
  first |= dark(8, 8) << 7;
  first |= dark(7, 8) << 8;
  for (let i = 9; i < 15; i++) first |= dark(14 - i, 8) << i;
  for (let i = 0; i < 8; i++) second |= dark(size - 1 - i, 8) << i;
  for (let i = 8; i < 15; i++) second |= dark(8, size - 15 + i) << i;
  expect(second).toBe(first);
  expect(dark(8, size - 8)).toBe(1);
  const format = first ^ 0x5412;
  expect(bchRemainder(format >>> 10, 0x537, 10)).toBe(format & 0x3ff);
  expect(format >>> 13).toBe(0); // level M
  const mask = (format >>> 10) & 7;

  if (version >= 7) {
    let corner = 0;
    let mirror = 0;
    for (let i = 0; i < 18; i++) {
      corner |= dark(size - 11 + (i % 3), Math.floor(i / 3)) << i;
      mirror |= dark(Math.floor(i / 3), size - 11 + (i % 3)) << i;
    }
    expect(mirror).toBe(corner);
    expect(corner >>> 12).toBe(version);
    expect(bchRemainder(version, 0x1f25, 12)).toBe(corner & 0xfff);
  }

  const fixed = functionModules(version);
  const bits: number[] = [];
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const upward = ((right + 1) & 2) === 0;
    for (let step = 0; step < size; step++) {
      const y = upward ? size - 1 - step : step;
      for (const x of [right, right - 1]) {
        if (fixed[y][x]) continue;
        bits.push(dark(x, y) ^ (MASK_RULES[mask](x, y) ? 1 : 0));
      }
    }
  }
  const total = Math.floor(bits.length / 8);
  const stream: number[] = [];
  for (let i = 0; i < total; i++) stream.push(bits.slice(i * 8, i * 8 + 8).reduce((byte, bit) => (byte << 1) | bit, 0));

  const [blockCount, eccLength] = LEVEL_M_BLOCKS[version];
  const shortBlocks = blockCount - (total % blockCount);
  const dataLengths = Array.from({ length: blockCount }, (_, i) => Math.floor(total / blockCount) - eccLength + (i < shortBlocks ? 0 : 1));
  const blocks = dataLengths.map(() => [] as number[]);
  let cursor = 0;
  for (let i = 0; i < Math.max(...dataLengths); i++) blocks.forEach((block, j) => { if (i < dataLengths[j]) block.push(stream[cursor++]); });
  for (let i = 0; i < eccLength; i++) blocks.forEach(block => { block.push(stream[cursor++]); });
  expect(cursor).toBe(total);
  for (const block of blocks) {
    for (let root = 0; root < eccLength; root++) {
      let syndrome = 0;
      for (const codeword of block) syndrome = gfTimes(syndrome, EXP[root]) ^ codeword;
      expect(syndrome, `version ${version} mask ${mask} root ${root}`).toBe(0);
    }
  }

  const data = blocks.flatMap((block, j) => block.slice(0, dataLengths[j]));
  const dataBits = data.flatMap(byte => Array.from({ length: 8 }, (_, i) => (byte >>> (7 - i)) & 1));
  let position = 0;
  const take = (length: number) => {
    let value = 0;
    for (let i = 0; i < length; i++) value = (value << 1) | dataBits[position++];
    return value;
  };
  expect(take(4)).toBe(0b0100);
  const length = take(version <= 9 ? 8 : 16);
  const bytes = Uint8Array.from({ length }, () => take(8));
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

function textOfBytes(byteLength: number, seed: string): string {
  let text = seed;
  for (let i = 0; new TextEncoder().encode(text).length < byteLength; i++) text += String.fromCharCode(97 + (i % 26));
  while (new TextEncoder().encode(text).length > byteLength) text = text.slice(0, -1);
  return text;
}

describe("encodeQrMatrix (ISO/IEC 18004, level M, DM-KIT)", () => {
  it("matches the externally scanned golden code for a referral link", () => {
    expect(encodeQrMatrix(GOLDEN_URL).map(row => row.map(on => (on ? "#" : ".")).join(""))).toEqual(GOLDEN);
    expect(readQr(encodeQrMatrix(GOLDEN_URL))).toBe(GOLDEN_URL);
  });

  it("round-trips text at every version boundary, including multibyte UTF-8", () => {
    const capacities = [14, 26, 42, 62, 84, 106, 122, 152, 180, 213];
    capacities.forEach((capacity, index) => {
      for (const byteLength of [capacity - 1, capacity]) {
        for (const seed of ["https://skipwait.me/refer/acme/", "Ünïcödé ✓ "]) {
          const text = textOfBytes(byteLength, seed);
          const matrix = encodeQrMatrix(text);
          expect(matrix).toHaveLength((index + 1) * 4 + 17);
          expect(readQr(matrix), `v${index + 1} ${byteLength} bytes ${seed}`).toBe(text);
        }
      }
    });
  });

  it("picks the smallest version that holds the text", () => {
    expect(encodeQrMatrix("x".repeat(14))).toHaveLength(21);
    expect(encodeQrMatrix("x".repeat(15))).toHaveLength(25);
    expect(encodeQrMatrix("x".repeat(213))).toHaveLength(57);
    expect(encodeQrMatrix("")).toHaveLength(21);
    expect(readQr(encodeQrMatrix(""))).toBe("");
  });

  it("refuses text longer than version 10 holds instead of drawing an unreadable code", () => {
    expect(() => encodeQrMatrix("x".repeat(214))).toThrow(RangeError);
  });

  it("is deterministic", () => {
    expect(encodeQrMatrix(GOLDEN_URL)).toEqual(encodeQrMatrix(GOLDEN_URL));
  });
});
