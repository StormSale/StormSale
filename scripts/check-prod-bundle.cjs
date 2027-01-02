/**
 * Production Bundle Security & Cleanliness Checker (Issue #765)
 *
 * Inspects generated JavaScript bundles under `dist/assets/*.js` after
 * `npm run build` to fail CI immediately if development `localhost` endpoints
 * or known unguarded mock-data / live-fallback signatures leak into a
 * production bundle.
 *
 * Limitations of static string scanning on minified bundles:
 * - Rollup/Vite tree-shakes unreachable branches and renames internal symbols,
 *   so scanning cannot infer runtime control flow or detect arbitrary renamed
 *   identifiers.
 * - StormSale's current `dev` UI retains explicit disconnected/demo-connector
 *   preview fixtures behind wallet-mode guards; therefore, mock-data rules here
 *   intentionally target only specific dev/test/sandbox-fallback signatures
 *   verified absent from clean `dev` production builds so valid builds pass
 *   without false positives.
 */

const fs = require("fs");
const path = require("path");

const DEFAULT_ASSETS_DIR = path.resolve(process.cwd(), "dist", "assets");

const FORBIDDEN_RULES = [
  {
    id: "FORBIDDEN_LOCALHOST_3001",
    category: "localhost_endpoint",
    label: "http://localhost:3001",
    pattern: /http:\/\/localhost:3001(?=$|[^0-9])/gi,
    description: "Forbidden local development backend URL (http://localhost:3001)",
  },
  {
    id: "FORBIDDEN_LOCALHOST_8000",
    category: "localhost_endpoint",
    label: "http://localhost:8000",
    pattern: /http:\/\/localhost:8000(?=$|[^0-9])/gi,
    description: "Forbidden local standalone Soroban/Horizon node URL (http://localhost:8000)",
  },
  {
    id: "FORBIDDEN_LOCALHOST_3000",
    category: "localhost_endpoint",
    label: "http://localhost:3000",
    pattern: /http:\/\/localhost:3000(?=$|[^0-9])/gi,
    description: "Forbidden local .env.example backend URL (http://localhost:3000)",
  },
  {
    id: "FORBIDDEN_WS_LOCALHOST_3001",
    category: "localhost_endpoint",
    label: "ws://localhost:3001",
    pattern: /ws:\/\/localhost:3001(?=$|[^0-9])/gi,
    description: "Forbidden local WebSocket dev endpoint (ws://localhost:3001)",
  },
  {
    id: "FORBIDDEN_LOOPBACK_8000",
    category: "localhost_endpoint",
    label: "http://127.0.0.1:8000",
    pattern: /http:\/\/127\.0\.0\.1:8000(?=$|[^0-9])/gi,
    description: "Forbidden local loopback Soroban/Horizon node URL (http://127.0.0.1:8000)",
  },
  {
    id: "FORBIDDEN_LOOPBACK_3001",
    category: "localhost_endpoint",
    label: "http://127.0.0.1:3001",
    pattern: /http:\/\/127\.0\.0\.1:3001(?=$|[^0-9])/gi,
    description: "Forbidden local loopback backend URL (http://127.0.0.1:3001)",
  },
  {
    id: "LIVE_SANDBOX_FALLBACK",
    category: "mock_fallback_signature",
    label: "On-chain deposit falling back to sandbox",
    pattern: "On-chain deposit falling back to sandbox",
    description: "Forbidden silent sandbox fallback in live Testnet escrow refill execution",
  },
  {
    id: "MOCK_TELEGRAM_CAMPAIGNS_EXPORT",
    category: "mock_data_signature",
    label: "MOCK_TELEGRAM_CAMPAIGNS",
    pattern: "MOCK_TELEGRAM_CAMPAIGNS",
    description: "Distinctive mock campaign fixture symbol leaked into production bundle",
  },
  {
    id: "MOCK_SALES_HELPER_EXPORT",
    category: "mock_data_signature",
    label: "createInitialMockSales",
    pattern: "createInitialMockSales",
    description: "Distinctive mock sales fixture symbol leaked into production bundle",
  },
];

/**
 * Counts occurrences of a string or RegExp rule inside `content`.
 */
function findMatches(content, rule) {
  if (typeof rule.pattern === "string") {
    let count = 0;
    let idx = content.indexOf(rule.pattern);
    while (idx !== -1) {
      count += 1;
      idx = content.indexOf(rule.pattern, idx + rule.pattern.length);
    }
    return count;
  }

  const flags = rule.pattern.flags.includes("g")
    ? rule.pattern.flags
    : `${rule.pattern.flags}g`;
  const regex = new RegExp(rule.pattern.source, flags);
  const matches = content.match(regex);
  return matches ? matches.length : 0;
}

/**
 * Parses CLI flags (`--dir <path>`).
 */
function parseCliArgs(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--dir" && i + 1 < argv.length) {
      options.assetsDir = argv[i + 1];
      i += 1;
    } else if (argv[i].startsWith("--dir=")) {
      options.assetsDir = argv[i].slice("--dir=".length);
    }
  }
  return options;
}

/**
 * Inspects built JavaScript bundles inside `assetsDir` (`dist/assets` by default).
 * Never silently passes if `assetsDir` is missing, unreadable, or lacks `.js` assets.
 */
function checkProdBundle(options = {}) {
  const assetsDir = options.assetsDir
    ? path.resolve(options.assetsDir)
    : DEFAULT_ASSETS_DIR;
  const rules = Array.isArray(options.rules) ? options.rules : FORBIDDEN_RULES;

  let stat;
  try {
    stat = fs.statSync(assetsDir);
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return {
      passed: false,
      assetsDir,
      filesScanned: [],
      violations: [],
      error: `Production bundle directory not found: ${assetsDir} (${reason})`,
    };
  }

  if (!stat.isDirectory()) {
    return {
      passed: false,
      assetsDir,
      filesScanned: [],
      violations: [],
      error: `Production bundle path is not a directory: ${assetsDir}`,
    };
  }

  let entries;
  try {
    entries = fs.readdirSync(assetsDir, { withFileTypes: true });
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return {
      passed: false,
      assetsDir,
      filesScanned: [],
      violations: [],
      error: `Failed to read production bundle directory ${assetsDir}: ${reason}`,
    };
  }

  const jsFiles = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".js"))
    .map((entry) => entry.name)
    .sort();

  if (jsFiles.length === 0) {
    return {
      passed: false,
      assetsDir,
      filesScanned: [],
      violations: [],
      error: `No generated JavaScript bundle files (*.js) found in ${assetsDir}`,
    };
  }

  const violations = [];
  for (const fileName of jsFiles) {
    const filePath = path.join(assetsDir, fileName);
    let content;
    try {
      content = fs.readFileSync(filePath, "utf8");
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      return {
        passed: false,
        assetsDir,
        filesScanned: jsFiles,
        violations,
        error: `Failed to read bundle file ${fileName} in ${assetsDir}: ${reason}`,
      };
    }

    for (const rule of rules) {
      const count = findMatches(content, rule);
      if (count > 0) {
        violations.push({
          file: fileName,
          filePath,
          ruleId: rule.id,
          category: rule.category,
          match: rule.label,
          description: rule.description,
          count,
        });
      }
    }
  }

  return {
    passed: violations.length === 0,
    assetsDir,
    filesScanned: jsFiles,
    violations,
  };
}

function runCli(argv = process.argv.slice(2)) {
  const options = parseCliArgs(argv);
  const result = checkProdBundle(options);

  if (result.error) {
    console.error(`[check-prod-bundle] ERROR: ${result.error}`);
    return 1;
  }

  if (!result.passed) {
    console.error(
      `[check-prod-bundle] FAILED: Detected ${result.violations.length} forbidden leak(s) across ${result.filesScanned.length} production JS bundle(s) in ${result.assetsDir}:`,
    );
    for (const v of result.violations) {
      console.error(
        `  - ${v.file}: found "${v.match}" (${v.count} occurrence${v.count === 1 ? "" : "s"}) [${v.ruleId}] — ${v.description}`,
      );
    }
    return 1;
  }

  console.log(
    `[check-prod-bundle] PASSED: Scanned ${result.filesScanned.length} production JS bundle(s) in ${result.assetsDir}; zero forbidden localhost endpoints or leaked mock signatures found.`,
  );
  return 0;
}

if (require.main === module) {
  process.exit(runCli());
}

module.exports = {
  DEFAULT_ASSETS_DIR,
  FORBIDDEN_RULES,
  findMatches,
  parseCliArgs,
  checkProdBundle,
  runCli,
};
