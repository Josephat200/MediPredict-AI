import { describe, expect, it } from "vitest";
import { readConfig } from "../src/config.js";
import { createSessionToken, hashPassword, sessionCookie, userIdFromRequest, verifyPassword } from "../src/security.js";

const config = readConfig({
  DATABASE_URL: "postgres://user:password@localhost:5432/medipredict",
  JWT_SECRET: "a-test-secret-that-is-long-enough-for-hmac",
  FRONTEND_ORIGINS: "https://frontend.test",
  ALLOWED_HOSTS: "api.test",
  NETLIFY: "true",
});

describe("API security primitives", () => {
  it("requires secure origins and an API hostname in production", () => {
    expect(() =>
      readConfig({
        DATABASE_URL: "postgres://user:password@localhost:5432/medipredict",
        JWT_SECRET: "a-test-secret-that-is-long-enough-for-hmac",
        FRONTEND_ORIGINS: "https://frontend.test",
        NETLIFY: "true",
      }),
    ).toThrow("ALLOWED_HOSTS");

    expect(() =>
      readConfig({
        DATABASE_URL: "postgres://user:password@localhost:5432/medipredict",
        JWT_SECRET: "a-test-secret-that-is-long-enough-for-hmac",
        FRONTEND_ORIGINS: "http://frontend.test",
        ALLOWED_HOSTS: "api.test",
        NETLIFY: "true",
      }),
    ).toThrow("exact HTTPS origins");
  });

  it("verifies scrypt password hashes without accepting a wrong password", async () => {
    const encoded = await hashPassword("test-password-with-sufficient-length");
    await expect(verifyPassword("test-password-with-sufficient-length", encoded)).resolves.toBe(true);
    await expect(verifyPassword("wrong-password", encoded)).resolves.toBe(false);
    await expect(verifyPassword("password", "invalid$hash")).resolves.toBe(false);
  });

  it("sets and verifies an HttpOnly secure session cookie", async () => {
    const userId = "d2719bb7-c736-4cf4-8e61-e4307dbbdac2";
    const token = await createSessionToken(userId, config);
    const cookie = sessionCookie(token, config);
    const request = new Request("https://api.test/api/v1/auth/me", {
      headers: { Cookie: cookie },
    });

    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("SameSite=Lax");
    await expect(userIdFromRequest(request, config)).resolves.toBe(userId);
  });
});
