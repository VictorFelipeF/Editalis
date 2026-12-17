import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = join(import.meta.dirname, '../..');
const ICON_SIZES = [16, 24, 32, 48, 64, 128, 256, 512] as const;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_COLOR_TYPE_RGBA = 6;

function readPngHeader(filePath: string): { width: number; height: number; colorType: number } {
  const bytes = readFileSync(filePath);
  expect(bytes.length).toBeGreaterThanOrEqual(26);
  expect(bytes.subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true);
  expect(bytes.subarray(12, 16).toString('ascii')).toBe('IHDR');
  return {
    width: bytes.readUInt32BE(16),
    height: bytes.readUInt32BE(20),
    colorType: bytes.readUInt8(25)
  };
}

describe('application icon assets', () => {
  it('provides a valid high-resolution square RGBA master icon at build/icon.png', () => {
    const masterPath = join(REPO_ROOT, 'build/icon.png');
    expect(existsSync(masterPath)).toBe(true);
    expect(existsSync(join(REPO_ROOT, 'build/icon.svg'))).toBe(false);

    const header = readPngHeader(masterPath);
    expect(header.width).toBe(header.height);
    expect(header.width).toBeGreaterThanOrEqual(512);
    expect(header.colorType).toBe(PNG_COLOR_TYPE_RGBA);
  });

  it.each(ICON_SIZES)('provides a valid %i px square RGBA PNG icon in build/icons', (size) => {
    const pngPath = join(REPO_ROOT, 'build/icons', `${size}x${size}.png`);
    expect(existsSync(pngPath)).toBe(true);

    const header = readPngHeader(pngPath);
    expect(header.width).toBe(size);
    expect(header.height).toBe(size);
    expect(header.colorType).toBe(PNG_COLOR_TYPE_RGBA);
  });
});
