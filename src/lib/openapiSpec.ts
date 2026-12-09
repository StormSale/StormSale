export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface ApiEndpointDoc {
  path: string;
  method: HttpMethod;
  tag: string;
  summary: string;
  responseCodes: number[];
  sampleBody?: Record<string, unknown>;
}

export interface OpenApiSpecSummary {
  openapi: string;
  title: string;
  version: string;
  servers: string[];
  endpoints: ApiEndpointDoc[];
}

export const STORMSALE_API_ENDPOINTS: ApiEndpointDoc[] = [
  {
    path: "/api/custom-links/register",
    method: "POST",
    tag: "Custom Links",
    summary: "Register a custom affiliate short link",
    responseCodes: [201, 400, 409],
    sampleBody: { slug: "summer-drop", campaignId: "cmp_001", affiliate: "GABC..." },
  },
  {
    path: "/api/custom-links/availability",
    method: "GET",
    tag: "Custom Links",
    summary: "Check custom slug availability",
    responseCodes: [200, 400],
  },
  {
    path: "/api/custom-links/resolve",
    method: "GET",
    tag: "Custom Links",
    summary: "Resolve a custom short link slug",
    responseCodes: [200, 404],
  },
  {
    path: "/api/custom-links/list",
    method: "GET",
    tag: "Custom Links",
    summary: "List custom links for an affiliate wallet",
    responseCodes: [200],
  },
  {
    path: "/api/custom-links/delete",
    method: "DELETE",
    tag: "Custom Links",
    summary: "Delete a custom short link",
    responseCodes: [200, 404],
  },
  {
    path: "/api/affiliate/click-stream",
    method: "GET",
    tag: "Affiliate",
    summary: "Fetch affiliate click-stream analytics",
    responseCodes: [200, 401],
  },
  {
    path: "/api/affiliate/issues",
    method: "GET",
    tag: "Affiliate",
    summary: "List affiliate dispute and issue reports",
    responseCodes: [200],
  },
  {
    path: "/api/telemetry/web-vitals",
    method: "POST",
    tag: "Telemetry",
    summary: "Ingest Core Web Vitals telemetry",
    responseCodes: [202, 400],
    sampleBody: { metric: "LCP", value: 1420 },
  },
  {
    path: "/api/branding/cname",
    method: "GET",
    tag: "Branding",
    summary: "Verify custom advertiser CNAME configuration",
    responseCodes: [200, 404],
  },
];

export function buildCurlExample(
  endpoint: ApiEndpointDoc,
  baseUrl = "https://testnet.stormsale.io",
): string {
  const cleanBase = baseUrl.replace(/\/+$/, "");
  const parts = [`curl -X ${endpoint.method} "${cleanBase}${endpoint.path}"`];
  if (endpoint.sampleBody) {
    parts.push('-H "Content-Type: application/json"');
    parts.push(`-d '${JSON.stringify(endpoint.sampleBody)}'`);
  }
  return parts.join(" \\\n  ");
}

export function validateOpenApiDocument(doc: unknown): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!doc || typeof doc !== "object") {
    return { valid: false, errors: ["Document must be an object"] };
  }
  const spec = doc as Record<string, unknown>;
  if (typeof spec.openapi !== "string" || !spec.openapi.startsWith("3.0.")) {
    errors.push("openapi version must be 3.0.x");
  }
  const info = spec.info as Record<string, unknown> | undefined;
  if (!info || typeof info.title !== "string" || typeof info.version !== "string") {
    errors.push("info.title and info.version are required");
  }
  const paths = spec.paths as Record<string, unknown> | undefined;
  if (!paths || Object.keys(paths).length === 0) {
    errors.push("paths must define at least one endpoint");
  }
  return { valid: errors.length === 0, errors };
}
