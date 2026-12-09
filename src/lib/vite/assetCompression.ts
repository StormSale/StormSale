import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";

export interface CompressionStats {
  file: string;
  originalBytes: number;
  brotliBytes: number;
  gzipBytes: number;
  brotliSavingsPct: number;
  gzipSavingsPct: number;
}

export interface PrecompressionOptions {
  thresholdBytes?: number;
  extensions?: string[];
  brotliQuality?: number;
  gzipLevel?: number;
}

const DEFAULT_EXTENSIONS = [".js", ".mjs", ".css", ".html", ".svg", ".json"];

export function compressBuffer(
  input: Uint8Array,
  options: Pick<PrecompressionOptions, "brotliQuality" | "gzipLevel"> = {},
): { brotli: Buffer; gzip: Buffer } {
  const brotliQuality = options.brotliQuality ?? 11;
  const gzipLevel = options.gzipLevel ?? 9;
  const brotli = brotliCompressSync(input, {
    params: { [constants.BROTLI_PARAM_QUALITY]: brotliQuality },
  });
  const gzip = gzipSync(input, { level: gzipLevel });
  return { brotli, gzip };
}

export function calculateSavingsPct(
  originalBytes: number,
  compressedBytes: number,
): number {
  if (originalBytes <= 0) return 0;
  return Number((((originalBytes - compressedBytes) / originalBytes) * 100).toFixed(2));
}

function walkFiles(dir: string, acc: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      walkFiles(full, acc);
    } else {
      acc.push(full);
    }
  }
  return acc;
}

export function precompressDirectory(
  distDir: string,
  options: PrecompressionOptions = {},
): CompressionStats[] {
  const thresholdBytes = options.thresholdBytes ?? 1024;
  const extensions = new Set(options.extensions ?? DEFAULT_EXTENSIONS);
  const stats: CompressionStats[] = [];

  for (const file of walkFiles(distDir)) {
    if (!extensions.has(extname(file))) continue;
    const raw = readFileSync(file);
    if (raw.byteLength < thresholdBytes) continue;

    const { brotli, gzip } = compressBuffer(raw, options);
    writeFileSync(`${file}.br`, brotli);
    writeFileSync(`${file}.gz`, gzip);

    stats.push({
      file,
      originalBytes: raw.byteLength,
      brotliBytes: brotli.byteLength,
      gzipBytes: gzip.byteLength,
      brotliSavingsPct: calculateSavingsPct(raw.byteLength, brotli.byteLength),
      gzipSavingsPct: calculateSavingsPct(raw.byteLength, gzip.byteLength),
    });
  }
  return stats;
}

export function assetPrecompressionPlugin(options: PrecompressionOptions = {}) {
  let outDir = "dist";
  return {
    name: "stormsale-asset-precompression",
    apply: "build" as const,
    configResolved(config: { build: { outDir: string } }) {
      outDir = config.build.outDir;
    },
    closeBundle() {
      precompressDirectory(outDir, options);
    },
  };
}
