import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { spawnSync } from "child_process";

// @ts-expect-error CommonJS script module imported in Vitest
import * as bundleChecker from "../../scripts/check-prod-bundle.cjs";

const { checkProdBundle, FORBIDDEN_RULES } = bundleChecker;

const SCRIPT_PATH = path.resolve(process.cwd(), "scripts", "check-prod-bundle.cjs");

describe("Production Bundle Leak Checker (#765)", () => {
  let tempRoot: string;
  let assetsDir: string;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "stormsale-prod-bundle-"));
    assetsDir = path.join(tempRoot, "dist", "assets");
    fs.mkdirSync(assetsDir, { recursive: true });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  function writeAsset(fileName: string, content: string): void {
    fs.writeFileSync(path.join(assetsDir, fileName), content, "utf8");
  }

  function runCliInTemp(args: string[] = [], cwd: string = tempRoot) {
    return spawnSync(process.execPath, [SCRIPT_PATH, ...args], {
      cwd,
      encoding: "utf8",
    });
  }

  it("passes cleanly on a clean JavaScript bundle and via CLI execution", () => {
    writeAsset(
      "index-clean.js",
      'export const API = "https://api.stormsale.example/api"; export const RPC = "https://soroban-testnet.stellar.org";',
    );
    writeAsset("styles-clean.css", "body { color: #000; }");

    const result = checkProdBundle({ assetsDir });
    expect(result.passed).toBe(true);
    expect(result.filesScanned).toEqual(["index-clean.js"]);
    expect(result.violations).toEqual([]);

    const cli = runCliInTemp();
    expect(cli.status).toBe(0);
    expect(cli.stdout).toContain("PASSED");
    expect(cli.stdout).toContain("1 production JS bundle(s)");
  });

  it("fails immediately when a bundle embeds http://localhost:3001", () => {
    writeAsset("index-api-leak.js", 'const base = "http://localhost:3001/api"; console.log(base);');

    const result = checkProdBundle({ assetsDir });
    expect(result.passed).toBe(false);
    expect(result.violations).toHaveLength(1);
    expect(result.violations[0]).toMatchObject({
      file: "index-api-leak.js",
      match: "http://localhost:3001",
    });

    const cli = runCliInTemp();
    expect(cli.status).toBe(1);
    expect(cli.stderr).toContain("index-api-leak.js");
    expect(cli.stderr).toContain("http://localhost:3001");
  });

  it("fails immediately when a bundle embeds http://localhost:8000", () => {
    writeAsset(
      "stellar-rpc-leak.js",
      'const nodes = ["https://soroban-testnet.stellar.org", "http://localhost:8000/soroban/rpc"];',
    );

    const result = checkProdBundle({ assetsDir });
    expect(result.passed).toBe(false);
    expect(result.violations).toHaveLength(1);
    expect(result.violations[0]).toMatchObject({
      file: "stellar-rpc-leak.js",
      match: "http://localhost:8000",
    });

    const cli = runCliInTemp(["--dir", assetsDir]);
    expect(cli.status).toBe(1);
    expect(cli.stderr).toContain("stellar-rpc-leak.js");
    expect(cli.stderr).toContain("http://localhost:8000");
  });

  it("detects both http://localhost:3001 and http://localhost:8000 when both are present", () => {
    writeAsset(
      "combined-leak.js",
      'export const cfg = { api: "http://localhost:3001", rpc: "http://localhost:8000" };',
    );

    const result = checkProdBundle({ assetsDir });
    expect(result.passed).toBe(false);
    expect(result.violations.map((v: { match: string }) => v.match).sort()).toEqual([
      "http://localhost:3001",
      "http://localhost:8000",
    ]);

    const cli = runCliInTemp();
    expect(cli.status).toBe(1);
    expect(cli.stderr).toContain("http://localhost:3001");
    expect(cli.stderr).toContain("http://localhost:8000");
  });

  it("detects forbidden endpoints across multiple JavaScript assets and ignores source maps", () => {
    writeAsset("chunk-a.js", 'const api = "http://localhost:3001/api";');
    writeAsset("chunk-b.js", 'const horizon = "http://localhost:8000";');
    writeAsset("chunk-c.js", "export const ok = true;");
    writeAsset("chunk-c.js.map", '{"sources":["http://localhost:3001"]}');

    const result = checkProdBundle({ assetsDir });
    expect(result.passed).toBe(false);
    expect(result.filesScanned).toEqual(["chunk-a.js", "chunk-b.js", "chunk-c.js"]);
    expect(result.violations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ file: "chunk-a.js", match: "http://localhost:3001" }),
        expect.objectContaining({ file: "chunk-b.js", match: "http://localhost:8000" }),
      ]),
    );
  });

  it("fails when dist/assets directory does not exist", () => {
    const missingDir = path.join(tempRoot, "missing-dist", "assets");

    const result = checkProdBundle({ assetsDir: missingDir });
    expect(result.passed).toBe(false);
    expect(result.error).toContain("not found");

    const cli = runCliInTemp(["--dir", missingDir]);
    expect(cli.status).toBe(1);
    expect(cli.stderr).toContain("ERROR:");
  });

  it("fails when dist/assets contains zero JavaScript files", () => {
    writeAsset("only-styles.css", "body { margin: 0; }");

    const result = checkProdBundle({ assetsDir });
    expect(result.passed).toBe(false);
    expect(result.error).toContain("No generated JavaScript bundle files");

    const cli = runCliInTemp();
    expect(cli.status).toBe(1);
    expect(cli.stderr).toContain("No generated JavaScript bundle files");
  });

  it("fails safely if reading a JavaScript asset throws an I/O error", () => {
    writeAsset("unreadable.js", "export const a = 1;");
    const originalReadFileSync = fs.readFileSync.bind(fs);
    const readSpy = vi.spyOn(fs, "readFileSync").mockImplementation(((
      target: fs.PathOrFileDescriptor,
      options?: Parameters<typeof fs.readFileSync>[1],
    ) => {
      if (String(target).endsWith("unreadable.js")) {
        throw new Error("EACCES: permission denied");
      }
      return options === undefined
        ? originalReadFileSync(target)
        : Reflect.apply(originalReadFileSync, fs, [target, options]);
    }) as typeof fs.readFileSync);

    const result = checkProdBundle({ assetsDir });
    expect(result.passed).toBe(false);
    expect(result.error).toContain("Failed to read bundle file unreadable.js");
    expect(readSpy).toHaveBeenCalled();
  });

  it("detects unguarded mock-data and live-sandbox fallback signatures without generic false positives", () => {
    expect(FORBIDDEN_RULES.length).toBeGreaterThanOrEqual(7);

    // Benign production bundle mentioning words like 'sandbox' or 'mock' in UI docs must pass
    writeAsset(
      "harmless.js",
      'export const helpText = "Disconnect demo wallet before live Testnet use; port 80000 is unused.";',
    );
    expect(checkProdBundle({ assetsDir }).passed).toBe(true);

    // Distinctive leaked fallback/fixture signatures must fail
    writeAsset(
      "leaked-mock.js",
      'console.warn("[AutoRefill] On-chain deposit falling back to sandbox:"); export const x = "MOCK_TELEGRAM_CAMPAIGNS";',
    );
    const leaked = checkProdBundle({ assetsDir });
    expect(leaked.passed).toBe(false);
    expect(leaked.violations.map((v: { match: string }) => v.match)).toEqual(
      expect.arrayContaining([
        "On-chain deposit falling back to sandbox",
        "MOCK_TELEGRAM_CAMPAIGNS",
      ]),
    );
  });
});
