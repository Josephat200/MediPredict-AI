import { randomUUID } from "node:crypto";
import PDFDocument from "pdfkit";
import { z } from "zod";
import type { Context } from "@netlify/functions";
import { readConfig, type ApiConfig } from "./config.js";
import { getDatabase } from "./database.js";
import {
  createSessionToken,
  expiredSessionCookie,
  hashPassword,
  rateLimitKey,
  sessionCookie,
  userIdFromRequest,
  verifyPassword,
} from "./security.js";

type Database = ReturnType<typeof getDatabase>;
type NetlifyContext = Pick<Context, "ip">;
type ErrorDetail = string | { loc: Array<string | number>; msg: string; type: string }[];

interface UserRow {
  id: string;
  full_name: string;
  email: string;
  password_hash: string;
  role_id: string;
  role_name?: string;
  is_active: boolean;
  created_at: Date;
}

interface AssessmentRow {
  id: string;
  created_at: Date;
  category: string;
  probability: number;
  threshold: number;
  model_version: string;
}

class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly detail: ErrorDetail,
  ) {
    super(typeof detail === "string" ? detail : "Request validation failed.");
  }
}

const modelStatus = {
  available: false,
  version: null,
  selected_model: null,
  metrics: null,
  message: "Predictions are disabled until an authorized developer provides the documented dataset and trains a model.",
};

const registerSchema = z.object({
  full_name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()),
  password: z.string().min(12).max(128),
  accept_privacy: z.literal(true, { error: "You must accept the privacy notice and prototype limitations." }),
});

const loginSchema = z.object({
  email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()),
  password: z.string().min(1).max(128),
});

const passwordSchema = z.object({
  current_password: z.string().min(1).max(128),
  new_password: z.string().min(12).max(128),
});

const assessmentSchema = z.object({
  age: z.number().min(18).max(120),
  bmi: z.number().gt(10).max(80),
  glucose: z.number().gt(20).max(600),
  blood_pressure: z.number().min(20).max(250),
  insulin: z.number().min(0).max(3000),
  skin_thickness: z.number().min(0).max(150),
  diabetes_pedigree: z.number().min(0).max(5),
  pregnancies: z.number().min(0).max(25),
  store_history: z.boolean().default(false),
});

const userStatusSchema = z.object({ is_active: z.boolean() });
const modelStatusSchema = z.object({ active: z.boolean() });

function jsonResponse(
  status: number,
  body: unknown,
  corsHeaders: Headers,
  extraHeaders?: HeadersInit,
): Response {
  const headers = new Headers(corsHeaders);
  headers.set("Content-Type", "application/json; charset=utf-8");
  if (extraHeaders) new Headers(extraHeaders).forEach((value, key) => headers.set(key, value));
  headers.set("Cache-Control", "private, no-store");
  return new Response(JSON.stringify(body), { status, headers });
}

function emptyResponse(status: number, corsHeaders: Headers, extraHeaders?: HeadersInit): Response {
  const headers = new Headers(corsHeaders);
  if (extraHeaders) new Headers(extraHeaders).forEach((value, key) => headers.set(key, value));
  headers.set("Cache-Control", "private, no-store");
  return new Response(null, { status, headers });
}

function baseHeaders(origin: string | null, config: ApiConfig): Headers {
  const headers = new Headers({
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Cache-Control": "private, no-store",
    Vary: "Origin",
  });
  if (config.production) headers.set("Strict-Transport-Security", "max-age=31536000");
  if (origin && config.frontendOrigins.has(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Credentials", "true");
    headers.set("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "Content-Type");
    headers.set("Access-Control-Max-Age", "600");
  }
  return headers;
}

function validationIssues(error: z.ZodError): ErrorDetail {
  return error.issues.map((issue) => ({
    loc: ["body", ...issue.path.map((part) => (typeof part === "number" ? part : String(part)))],
    msg: issue.message,
    type: issue.code,
  }));
}

async function parseBody<T extends z.ZodType>(request: Request, schema: T): Promise<z.infer<T>> {
  let value: unknown;
  try {
    value = await request.json();
  } catch {
    throw new ApiError(422, "Request body must be valid JSON.");
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new ApiError(422, validationIssues(parsed.error));
  return parsed.data;
}

function userResponse(row: UserRow) {
  return {
    id: row.id,
    full_name: row.full_name,
    email: row.email,
    role: row.role_name ?? row.role_id,
    created_at: row.created_at,
  };
}

async function authenticatedUser(request: Request, database: Database, config: ApiConfig): Promise<UserRow> {
  const userId = await userIdFromRequest(request, config);
  if (!userId) throw new ApiError(401, "Please sign in.");
  const rows = await database<UserRow[]>`
    SELECT u.id::text, u.full_name, u.email, u.password_hash, u.role_id,
           r.name AS role_name, u.is_active, u.created_at
    FROM public.users AS u
    JOIN public.roles AS r ON r.id = u.role_id
    WHERE u.id = ${userId}::uuid
    LIMIT 1
  `;
  const user = rows[0];
  if (!user || !user.is_active) throw new ApiError(401, "Please sign in.");
  return user;
}

async function administrator(request: Request, database: Database, config: ApiConfig): Promise<UserRow> {
  const user = await authenticatedUser(request, database, config);
  if (user.role_name !== "admin" && user.role_id !== "admin") {
    throw new ApiError(403, "Administrator access required.");
  }
  return user;
}

function assessmentOutput(row: AssessmentRow) {
  return {
    id: row.id,
    created_at: row.created_at,
    category: row.category,
    probability: Number(row.probability),
    threshold: Number(row.threshold),
    model_version: row.model_version,
  };
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "23505";
}

function isDatabaseError(error: unknown): error is { code: string } {
  return typeof error === "object" && error !== null && "code" in error && typeof error.code === "string";
}

function requestDate(value: string | null, field: string): string | null {
  if (value === null) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new ApiError(422, `${field} must use YYYY-MM-DD format.`);
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new ApiError(422, `${field} must be a valid date.`);
  }
  return value;
}

async function recordFailedLogin(
  database: Database,
  ipKey: string,
  emailKey: string,
  windowSeconds: number,
): Promise<[number, number]> {
  return database.begin(async (transaction) => {
    const increment = async (attemptKey: string): Promise<number> => {
      const rows = await transaction<{ attempts: number }[]>`
        INSERT INTO public.login_attempts (attempt_key, attempts, window_started_at)
        VALUES (${attemptKey}, 1, now())
        ON CONFLICT (attempt_key) DO UPDATE
        SET attempts = CASE
              WHEN public.login_attempts.window_started_at <= now() - (${windowSeconds} * interval '1 second') THEN 1
              ELSE public.login_attempts.attempts + 1
            END,
            window_started_at = CASE
              WHEN public.login_attempts.window_started_at <= now() - (${windowSeconds} * interval '1 second') THEN now()
              ELSE public.login_attempts.window_started_at
            END
        RETURNING attempts
      `;
      return rows[0].attempts;
    };
    const ipCount = await increment(ipKey);
    const emailCount = await increment(emailKey);
    await transaction`
      DELETE FROM public.login_attempts
      WHERE window_started_at < now() - interval '1 day'
    `;
    return [ipCount, emailCount];
  });
}

async function readAttemptCount(database: Database, attemptKey: string, windowSeconds: number): Promise<number> {
  const rows = await database<{ attempts: number }[]>`
    SELECT attempts
    FROM public.login_attempts
    WHERE attempt_key = ${attemptKey}
      AND window_started_at > now() - (${windowSeconds} * interval '1 second')
    LIMIT 1
  `;
  return rows[0]?.attempts ?? 0;
}

function decodePathSegment(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    throw new ApiError(400, "Invalid URL path.");
  }
}

async function createPdf(row: AssessmentRow & { inputs_json: Record<string, number> }): Promise<Buffer> {
  const document = new PDFDocument({ size: "LETTER", margin: 54 });
  const chunks: Buffer[] = [];
  return new Promise((resolve, reject) => {
    document.on("data", (chunk: Buffer | Uint8Array) => chunks.push(Buffer.from(chunk)));
    document.on("end", () => resolve(Buffer.concat(chunks)));
    document.on("error", reject);
    document.info.Title = "MediPredict AI experimental assessment";
    document.font("Helvetica-Bold").fontSize(18).text("MediPredict AI");
    document.font("Helvetica").fontSize(10).moveDown().text("Educational machine-learning estimate — not a medical diagnosis");
    document.moveDown(2);
    document.text(`Reference: ${row.id}`);
    document.text(`Assessment date (UTC): ${row.created_at.toISOString()}`);
    document.text(`Model version: ${row.model_version}`);
    document.text(`Model-estimated probability: ${(Number(row.probability) * 100).toFixed(1)}%`);
    document.text(`Model category: ${row.category}`);
    document.moveDown(2).font("Helvetica-Bold").fontSize(12).text("Submitted measurements");
    document.font("Helvetica").fontSize(10);
    for (const [name, value] of Object.entries(row.inputs_json)) {
      document.text(`${name.replaceAll("_", " ")}: ${Number(value).toLocaleString("en-US")}`);
    }
    document.moveDown(2);
    document.text("Feature perturbation comparisons describe model behaviour—not medical causes.");
    document.moveDown().text("Discuss health concerns with a qualified healthcare professional.");
    document.moveDown(2).text(`Generated: ${new Date().toISOString()}`);
    document.end();
  });
}

async function routeRequest(
  request: Request,
  context: NetlifyContext,
  config: ApiConfig,
  corsHeaders: Headers,
): Promise<Response> {
  const database = getDatabase(config.databaseUrl);
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const method = request.method.toUpperCase();

  if (path === "/api/v1/health" && method === "GET") {
    await database`SELECT 1`;
    return jsonResponse(200, { status: "ok", database: "ok", rate_limiter: "ok" }, corsHeaders);
  }

  if (path === "/api/v1/model-info" && method === "GET") {
    return jsonResponse(200, modelStatus, corsHeaders);
  }

  if (path === "/api/v1/auth/register" && method === "POST") {
    const payload = await parseBody(request, registerSchema);
    const id = randomUUID();
    const passwordHash = await hashPassword(payload.password);
    let rows: UserRow[];
    try {
      rows = await database.begin(async (transaction) => {
        await transaction`
          INSERT INTO public.users (id, full_name, email, password_hash, role_id)
          VALUES (${id}::uuid, ${payload.full_name}, ${payload.email}, ${passwordHash}, 'user')
        `;
        await transaction`
          INSERT INTO public.consent_records (user_id, policy_version, accepted)
          VALUES (${id}::uuid, 'prototype-v1', true)
        `;
        await transaction`
          INSERT INTO public.audit_logs (user_id, action)
          VALUES (${id}::uuid, 'account_registered')
        `;
        return transaction<UserRow[]>`
          SELECT u.id::text, u.full_name, u.email, u.password_hash, u.role_id,
                 r.name AS role_name, u.is_active, u.created_at
          FROM public.users AS u
          JOIN public.roles AS r ON r.id = u.role_id
          WHERE u.id = ${id}::uuid
        `;
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new ApiError(409, "An account with this email already exists.");
      throw error;
    }
    const token = await createSessionToken(id, config);
    return jsonResponse(201, userResponse(rows[0]), corsHeaders, {
      "Set-Cookie": sessionCookie(token, config),
    });
  }

  if (path === "/api/v1/auth/login" && method === "POST") {
    const payload = await parseBody(request, loginSchema);
    const ipAddress = context.ip || "unknown";
    const ipKey = `login:ip:${rateLimitKey(config.jwtSecret, ipAddress)}`;
    const emailKey = `login:email:${rateLimitKey(config.jwtSecret, payload.email)}`;
    if (await readAttemptCount(database, ipKey, config.loginWindowSeconds) >= config.loginIpAttemptLimit) {
      throw new ApiError(429, "Too many sign-in attempts. Try again later.");
    }
    const rows = await database<UserRow[]>`
      SELECT u.id::text, u.full_name, u.email, u.password_hash, u.role_id,
             r.name AS role_name, u.is_active, u.created_at
      FROM public.users AS u
      JOIN public.roles AS r ON r.id = u.role_id
      WHERE u.email = ${payload.email}
      LIMIT 1
    `;
    const user = rows[0];
    if (!user || !user.is_active || !(await verifyPassword(payload.password, user.password_hash))) {
      const [ipCount, emailCount] = await recordFailedLogin(
        database,
        ipKey,
        emailKey,
        config.loginWindowSeconds,
      );
      if (ipCount >= config.loginIpAttemptLimit || emailCount >= config.loginEmailAttemptLimit) {
        throw new ApiError(429, "Too many sign-in attempts. Try again later.");
      }
      throw new ApiError(401, "Email or password is incorrect.");
    }
    await database`DELETE FROM public.login_attempts WHERE attempt_key = ${emailKey}`;
    await database`INSERT INTO public.audit_logs (user_id, action) VALUES (${user.id}::uuid, 'login')`;
    const token = await createSessionToken(user.id, config);
    return jsonResponse(200, userResponse(user), corsHeaders, {
      "Set-Cookie": sessionCookie(token, config),
    });
  }

  if (path === "/api/v1/auth/logout" && method === "POST") {
    const user = await authenticatedUser(request, database, config);
    await database`INSERT INTO public.audit_logs (user_id, action) VALUES (${user.id}::uuid, 'logout')`;
    return emptyResponse(204, corsHeaders, { "Set-Cookie": expiredSessionCookie(config) });
  }

  if (path === "/api/v1/auth/me" && method === "GET") {
    return jsonResponse(200, userResponse(await authenticatedUser(request, database, config)), corsHeaders);
  }

  if (path === "/api/v1/auth/password" && method === "PATCH") {
    const payload = await parseBody(request, passwordSchema);
    const user = await authenticatedUser(request, database, config);
    if (!(await verifyPassword(payload.current_password, user.password_hash))) {
      throw new ApiError(400, "Current password is incorrect.");
    }
    const passwordHash = await hashPassword(payload.new_password);
    await database.begin(async (transaction) => {
      await transaction`UPDATE public.users SET password_hash = ${passwordHash} WHERE id = ${user.id}::uuid`;
      await transaction`INSERT INTO public.audit_logs (user_id, action) VALUES (${user.id}::uuid, 'password_changed')`;
    });
    return emptyResponse(204, corsHeaders);
  }

  if (path === "/api/v1/auth/me" && method === "DELETE") {
    const user = await authenticatedUser(request, database, config);
    await database.begin(async (transaction) => {
      await transaction`INSERT INTO public.audit_logs (user_id, action) VALUES (${user.id}::uuid, 'account_deleted')`;
      await transaction`DELETE FROM public.users WHERE id = ${user.id}::uuid`;
    });
    return emptyResponse(204, corsHeaders, { "Set-Cookie": expiredSessionCookie(config) });
  }

  if (path === "/api/v1/dashboard" && method === "GET") {
    const user = await authenticatedUser(request, database, config);
    const counts = await database<{ assessment_count: number }[]>`
      SELECT count(*)::integer AS assessment_count
      FROM public.assessments
      WHERE user_id = ${user.id}::uuid
    `;
    const recent = await database<AssessmentRow[]>`
      SELECT a.id::text, a.created_at, pr.category, pr.probability, pr.threshold,
             a.model_version
      FROM public.assessments AS a
      JOIN public.prediction_results AS pr ON pr.assessment_id = a.id
      WHERE a.user_id = ${user.id}::uuid
      ORDER BY a.created_at DESC
      LIMIT 5
    `;
    return jsonResponse(
      200,
      {
        assessment_count: counts[0]?.assessment_count ?? 0,
        recent_assessments: recent.map(assessmentOutput),
        model: modelStatus,
      },
      corsHeaders,
    );
  }

  if (path === "/api/v1/predictions" && method === "POST") {
    await parseBody(request, assessmentSchema);
    await authenticatedUser(request, database, config);
    throw new ApiError(503, modelStatus.message);
  }

  if (path === "/api/v1/assessments" && method === "GET") {
    const user = await authenticatedUser(request, database, config);
    const search = url.searchParams.get("search")?.trim() || null;
    const startDate = requestDate(url.searchParams.get("start_date"), "start_date");
    const endDate = requestDate(url.searchParams.get("end_date"), "end_date");
    if (startDate && endDate && endDate < startDate) {
      throw new ApiError(422, "End date must be on or after start date.");
    }
    const rawLimit = url.searchParams.get("limit");
    const parsedLimit = rawLimit === null ? 100 : Number(rawLimit);
    if (!Number.isInteger(parsedLimit)) throw new ApiError(422, "limit must be an integer.");
    const limit = Math.max(1, Math.min(parsedLimit, 100));
    const rows = await database<AssessmentRow[]>`
      SELECT a.id::text, a.created_at, pr.category, pr.probability, pr.threshold,
             a.model_version
      FROM public.assessments AS a
      JOIN public.prediction_results AS pr ON pr.assessment_id = a.id
      WHERE a.user_id = ${user.id}::uuid
        AND (${search}::text IS NULL OR position(lower(${search}), lower(a.id::text)) > 0)
        AND (${startDate}::date IS NULL OR a.created_at >= (${startDate}::date::timestamp AT TIME ZONE 'UTC'))
        AND (${endDate}::date IS NULL OR a.created_at < ((${endDate}::date + interval '1 day') AT TIME ZONE 'UTC'))
      ORDER BY a.created_at DESC
      LIMIT ${limit}
    `;
    return jsonResponse(200, rows.map(assessmentOutput), corsHeaders);
  }

  const assessmentMatch = path.match(/^\/api\/v1\/assessments\/([^/]+)$/);
  if (assessmentMatch && (method === "GET" || method === "DELETE")) {
    const user = await authenticatedUser(request, database, config);
    const assessmentId = decodePathSegment(assessmentMatch[1]);
    if (method === "GET") {
      const rows = await database<(AssessmentRow & { inputs_json: Record<string, number> })[]>`
        SELECT a.id::text, a.created_at, pr.category, pr.probability, pr.threshold,
               a.model_version, a.inputs_json
        FROM public.assessments AS a
        JOIN public.prediction_results AS pr ON pr.assessment_id = a.id
        WHERE a.id = ${assessmentId}::uuid AND a.user_id = ${user.id}::uuid
        LIMIT 1
      `;
      const item = rows[0];
      if (!item) throw new ApiError(404, "Assessment not found.");
      return jsonResponse(200, { ...assessmentOutput(item), inputs: item.inputs_json }, corsHeaders);
    }
    const deleted = await database.begin(async (transaction) => {
      const rows = await transaction<{ id: string }[]>`
        DELETE FROM public.assessments
        WHERE id = ${assessmentId}::uuid AND user_id = ${user.id}::uuid
        RETURNING id::text
      `;
      if (rows.length) {
        await transaction`
          INSERT INTO public.audit_logs (user_id, action)
          VALUES (${user.id}::uuid, 'assessment_deleted')
        `;
      }
      return rows.length > 0;
    });
    if (!deleted) throw new ApiError(404, "Assessment not found.");
    return emptyResponse(204, corsHeaders);
  }

  const reportMatch = path.match(/^\/api\/v1\/reports\/([^/]+)\/pdf$/);
  if (reportMatch && method === "GET") {
    const user = await authenticatedUser(request, database, config);
    const assessmentId = decodePathSegment(reportMatch[1]);
    const rows = await database<(AssessmentRow & { inputs_json: Record<string, number> })[]>`
      SELECT a.id::text, a.created_at, pr.category, pr.probability, pr.threshold,
             a.model_version, a.inputs_json
      FROM public.assessments AS a
      JOIN public.prediction_results AS pr ON pr.assessment_id = a.id
      WHERE a.id = ${assessmentId}::uuid AND a.user_id = ${user.id}::uuid
      LIMIT 1
    `;
    const item = rows[0];
    if (!item) throw new ApiError(404, "Assessment not found.");
    const pdf = await createPdf(item);
    const headers = new Headers(corsHeaders);
    headers.set("Content-Type", "application/pdf");
    headers.set("Content-Disposition", `attachment; filename="medipredict-${item.id}.pdf"`);
    headers.set("Cache-Control", "private, no-store");
    const body = new Uint8Array(pdf);
    return new Response(body, { status: 200, headers });
  }

  if (path === "/api/v1/admin/dashboard" && method === "GET") {
    await administrator(request, database, config);
    const counts = await database<{ user_count: number; assessment_count: number }[]>`
      SELECT
        (SELECT count(*)::integer FROM public.users) AS user_count,
        (SELECT count(*)::integer FROM public.assessments) AS assessment_count
    `;
    return jsonResponse(
      200,
      { ...counts[0], model: modelStatus, health: "ok" },
      corsHeaders,
    );
  }

  if (path === "/api/v1/admin/users" && method === "GET") {
    await administrator(request, database, config);
    const users = await database<
      Array<Pick<UserRow, "id" | "full_name" | "email" | "is_active" | "created_at"> & { role_name: string }>
    >`
      SELECT u.id::text, u.full_name, u.email, u.is_active, u.created_at, r.name AS role_name
      FROM public.users AS u
      JOIN public.roles AS r ON r.id = u.role_id
      ORDER BY u.created_at DESC
      LIMIT 100
    `;
    return jsonResponse(
      200,
      users.map((user) => ({
        id: user.id,
        full_name: user.full_name,
        email: user.email,
        role: user.role_name,
        is_active: user.is_active,
        created_at: user.created_at,
      })),
      corsHeaders,
    );
  }

  if (path === "/api/v1/admin/model-versions" && method === "GET") {
    await administrator(request, database, config);
    const versions = await database<{ version: string; selected_model: string; active: boolean }[]>`
      SELECT version, selected_model, active
      FROM public.model_versions
      ORDER BY created_at DESC
    `;
    return jsonResponse(200, { current_model: modelStatus, versions }, corsHeaders);
  }

  if (path === "/api/v1/admin/activity" && method === "GET") {
    await administrator(request, database, config);
    const activity = await database<{ user_id: string | null; action: string; created_at: Date }[]>`
      SELECT user_id::text, action, created_at
      FROM public.audit_logs
      ORDER BY created_at DESC
      LIMIT 100
    `;
    return jsonResponse(200, activity, corsHeaders);
  }

  const userStatusMatch = path.match(/^\/api\/v1\/admin\/users\/([^/]+)\/status$/);
  if (userStatusMatch && method === "PATCH") {
    const payload = await parseBody(request, userStatusSchema);
    const admin = await administrator(request, database, config);
    const userId = decodePathSegment(userStatusMatch[1]);
    if (userId === admin.id) throw new ApiError(400, "You cannot change your own account status.");
    const updated = await database.begin(async (transaction) => {
      const rows = await transaction<{ id: string }[]>`
        UPDATE public.users SET is_active = ${payload.is_active}
        WHERE id = ${userId}::uuid
        RETURNING id::text
      `;
      if (rows.length) {
        await transaction`
          INSERT INTO public.audit_logs (user_id, action)
          VALUES (${admin.id}::uuid, 'account_status_changed')
        `;
      }
      return rows.length > 0;
    });
    if (!updated) throw new ApiError(404, "Account not found.");
    return emptyResponse(204, corsHeaders);
  }

  const modelStatusMatch = path.match(/^\/api\/v1\/admin\/model-versions\/([^/]+)\/status$/);
  if (modelStatusMatch && method === "PATCH") {
    const payload = await parseBody(request, modelStatusSchema);
    const admin = await administrator(request, database, config);
    const version = decodePathSegment(modelStatusMatch[1]);
    const updated = await database.begin(async (transaction) => {
      const rows = await transaction<{ version: string; active: boolean }[]>`
        UPDATE public.model_versions SET active = ${payload.active}
        WHERE version = ${version}
        RETURNING version, active
      `;
      if (rows.length) {
        await transaction`
          INSERT INTO public.audit_logs (user_id, action)
          VALUES (${admin.id}::uuid, 'model_version_status_changed')
        `;
      }
      return rows[0];
    });
    if (!updated) throw new ApiError(404, "Model version not found.");
    return jsonResponse(200, updated, corsHeaders);
  }

  return jsonResponse(404, { detail: "Not Found" }, corsHeaders);
}

export async function handleApiRequest(request: Request, context: NetlifyContext): Promise<Response> {
  let config: ApiConfig;
  try {
    config = readConfig();
  } catch (error) {
    console.error("[api] invalid runtime configuration", error instanceof Error ? error.message : "unknown error");
    return jsonResponse(503, { detail: "The API is not configured." }, new Headers());
  }

  const origin = request.headers.get("origin");
  const corsHeaders = baseHeaders(origin, config);
  if (origin && !config.frontendOrigins.has(origin)) {
    return jsonResponse(403, { detail: "Untrusted request origin." }, corsHeaders);
  }
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }
  if (
    config.production &&
    ["POST", "PATCH", "DELETE"].includes(request.method.toUpperCase()) &&
    !origin
  ) {
    return jsonResponse(403, { detail: "A trusted request origin is required." }, corsHeaders);
  }
  if (config.allowedHosts.size > 0) {
    const host = (request.headers.get("host") ?? request.headers.get("x-forwarded-host") ?? "")
      .split(",")[0]
      .trim()
      .toLowerCase()
      .replace(/:\d+$/, "");
    if (!config.allowedHosts.has(host)) {
      return jsonResponse(400, { detail: "Invalid host header." }, corsHeaders);
    }
  }

  try {
    return await routeRequest(request, context, config, corsHeaders);
  } catch (error) {
    if (error instanceof ApiError) {
      return jsonResponse(error.status, { detail: error.detail }, corsHeaders);
    }
    if (isDatabaseError(error)) {
      console.error("[api] database request failed", { code: error.code });
      return jsonResponse(503, { detail: "Service is temporarily unavailable." }, corsHeaders);
    }
    console.error("[api] request failed", {
      path: new URL(request.url).pathname,
      error: error instanceof Error ? error.name : "UnknownError",
    });
    return jsonResponse(500, { detail: "The request could not be completed." }, corsHeaders);
  }
}
