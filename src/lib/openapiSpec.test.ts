import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import {
  STORMSALE_API_ENDPOINTS,
  buildCurlExample,
  validateOpenApiDocument,
} from "./openapiSpec";

describe("openapiSpec", () => {
  it("validates public/openapi.json as a compliant OpenAPI 3.0 spec", () => {
    const raw = JSON.parse(readFileSync("public/openapi.json", "utf8")) as Record<string, unknown>;
    const result = validateOpenApiDocument(raw);
    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
    const paths = raw.paths as Record<string, unknown>;
    for (const ep of STORMSALE_API_ENDPOINTS) {
      expect(paths[ep.path]).toBeDefined();
    }
  });

  it("generates curl examples with JSON headers for POST endpoints", () => {
    const postEp = STORMSALE_API_ENDPOINTS.find((e) => e.method === "POST")!;
    const curl = buildCurlExample(postEp, "https://testnet.stormsale.io/");
    expect(curl).toContain("curl -X POST");
    expect(curl).toContain("https://testnet.stormsale.io/api/custom-links/register");
    expect(curl).toContain("Content-Type: application/json");
  });

  it("rejects invalid OpenAPI specs with descriptive errors", () => {
    const res = validateOpenApiDocument({ openapi: "2.0", paths: {} });
    expect(res.valid).toBe(false);
    expect(res.errors.length).toBeGreaterThanOrEqual(2);
  });
});
