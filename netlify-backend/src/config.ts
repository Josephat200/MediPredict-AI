export interface ApiConfig {
  databaseUrl: string;
  jwtSecret: Uint8Array;
  frontendOrigins: Set<string>;
  allowedHosts: Set<string>;
  production: boolean;
  cookieSecure: boolean;
  accessTokenMinutes: number;
  loginIpAttemptLimit: number;
  loginEmailAttemptLimit: number;
  loginWindowSeconds: number;
}

function positiveInteger(value: string | undefined, fallback: number, name: string, maximum?: number): number {
  const parsed = value === undefined ? fallback : Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || (maximum !== undefined && parsed > maximum)) {
    throw new Error(`${name} must be a positive integer${maximum ? ` no greater than ${maximum}` : ""}.`);
  }
  return parsed;
}

export function readConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const databaseUrl = env.DATABASE_URL?.trim();
  const secret = env.JWT_SECRET;
  if (!databaseUrl) throw new Error("DATABASE_URL is not configured.");
  if (!secret || secret.length < 32) throw new Error("JWT_SECRET must contain at least 32 characters.");

  const production = env.NETLIFY === "true" || env.CONTEXT === "production" || env.NODE_ENV === "production";
  const frontendOrigins = new Set(
    (env.FRONTEND_ORIGINS ?? "")
      .split(",")
      .map((origin) => origin.trim().replace(/\/+$/, ""))
      .filter(Boolean),
  );
  if (frontendOrigins.size === 0) throw new Error("FRONTEND_ORIGINS must contain at least one origin.");
  for (const origin of frontendOrigins) {
    const parsed = new URL(origin);
    if (parsed.origin !== origin || (production && parsed.protocol !== "https:")) {
      throw new Error("FRONTEND_ORIGINS must contain exact HTTPS origins in production.");
    }
  }

  const allowedHosts = new Set(
    (env.ALLOWED_HOSTS ?? "")
      .split(",")
      .map((host) => host.trim().toLowerCase())
      .filter(Boolean),
  );
  if (production && allowedHosts.size === 0) {
    throw new Error("ALLOWED_HOSTS must contain the deployed API hostnames in production.");
  }
  if (production && env.DATABASE_SSL === "false") {
    throw new Error("DATABASE_SSL cannot be disabled in production.");
  }

  return {
    databaseUrl,
    jwtSecret: new TextEncoder().encode(secret),
    frontendOrigins,
    allowedHosts,
    production,
    cookieSecure: production || env.COOKIE_SECURE === "true",
    accessTokenMinutes: positiveInteger(env.ACCESS_TOKEN_MINUTES, 20, "ACCESS_TOKEN_MINUTES", 30),
    loginIpAttemptLimit: positiveInteger(env.LOGIN_IP_ATTEMPT_LIMIT, 30, "LOGIN_IP_ATTEMPT_LIMIT"),
    loginEmailAttemptLimit: positiveInteger(env.LOGIN_EMAIL_ATTEMPT_LIMIT, 8, "LOGIN_EMAIL_ATTEMPT_LIMIT"),
    loginWindowSeconds: positiveInteger(env.LOGIN_WINDOW_SECONDS, 300, "LOGIN_WINDOW_SECONDS"),
  };
}
