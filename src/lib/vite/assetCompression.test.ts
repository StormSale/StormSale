import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import {
  calculateSavingsPct,
  compressBuffer,
  precompressDirectory,
} from "./assetCompression";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("assetCompression", () => {
  it("compresses JS and CSS assets to valid .br and .gz files with significant savings", () => {
    const dir = mkdtempSync(join(tmpdir(), "stormsale-comp-"));
    tempDirs.push(dir);
    const jsPayload = "export const greeting = 'StormSale Affiliate Escrow Protocol';\n".repeat(80);
    const jsPath = join(dir, "bundle.a1b2c3d4.js");
    writeFileSync(jsPath, jsPayload);

    const stats = precompressDirectory(dir, { thresholdBytes: 128 });
    expect(stats).toHaveLength(1);
    expect(existsSync(`${jsPath}.br`)).toBe(true);
    expect(existsSync(`${jsPath}.gz`)).toBe(true);
    expect(stats[0].brotliSavingsPct).toBeGreaterThan(60);
    expect(stats[0].gzipSavingsPct).toBeGreaterThan(60);

    expect(brotliDecompressSync(readFileSync(`${jsPath}.br`)).toString()).toBe(jsPayload);
    expect(gunzipSync(readFileSync(`${jsPath}.gz`)).toString()).toBe(jsPayload);
  });

  it("skips files smaller than thresholdBytes and non-compressible extensions", () => {
    const dir = mkdtempSync(join(tmpdir(), "stormsale-comp-skip-"));
    tempDirs.push(dir);
    writeFileSync(join(dir, "tiny.js"), "console.log(1);");
    writeFileSync(join(dir, "logo.png"), "x".repeat(4096));

    const stats = precompressDirectory(dir, { thresholdBytes: 1024 });
    expect(stats).toHaveLength(0);
  });

  it("computes compression savings percentage accurately", () => {
    const { brotli } = compressBuffer(Buffer.from("a".repeat(2048)));
    expect(calculateSavingsPct(2048, brotli.byteLength)).toBeGreaterThan(90);
    expect(calculateSavingsPct(0, 0)).toBe(0);
  });
});
