import { afterEach, describe, expect, it } from "vitest";
import { handleApiRequest } from "../src/api.js";

const envKeys = [
  "DATABASE_URL",
  "JWT_SECRET",
  "FRONTEND_ORIGINS",
  "ALLOWED_HOSTS",
  "NETLIFY",
  "CONTEXT",
  "NODE_ENV",
];
const originalEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));

function configureEnvironment(): void {
  process.env.DATABASE_URL = "postgres://user:password@localhost:5432/medipredict";
  process.env.JWT_SECRET = "a-test-secret-that-is-long-enough-for-hmac";
  process.env.FRONTEND_ORIGINS = "https://frontend.test";
  process.env.ALLOWED_HOSTS = "api.test";
  process.env.NETLIFY = "true";
  process.env.CONTEXT = "production";
}

afterEach(() => {
  for (const key of envKeys) {
    const value = originalEnv[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("Netlify API gateway", () => {
  it("exposes the disabled model status with credentialed CORS", async () => {
    configureEnvironment();
    const response = await handleApiRequest(
      new Request("https://api.test/api/v1/model-info", {
        headers: { Host: "api.test", Origin: "https://frontend.test" },
      }),
      { ip: "203.0.113.10" },
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("https://frontend.test");
    expect(response.headers.get("Access-Control-Allow-Credentials")).toBe("true");
    expect((await response.json()).available).toBe(false);
  });

  it("rejects untrusted origins before accessing the database", async () => {
    configureEnvironment();
    const response = await handleApiRequest(
      new Request("https://api.test/api/v1/model-info", {
        headers: { Host: "api.test", Origin: "https://attacker.test" },
      }),
      { ip: "203.0.113.10" },
    );

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({ detail: "Untrusted request origin." });
  });

  it("handles preflight requests without a database connection", async () => {
    configureEnvironment();
    const response = await handleApiRequest(
      new Request("https://api.test/api/v1/auth/login", {
        method: "OPTIONS",
        headers: { Host: "api.test", Origin: "https://frontend.test" },
      }),
      { ip: "203.0.113.10" },
    );

    expect(response.status).toBe(204);
    expect(response.headers.get("Access-Control-Allow-Methods")).toContain("POST");
  });
});
