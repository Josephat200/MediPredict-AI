import postgres from "postgres";

let client: ReturnType<typeof postgres> | undefined;

export function getDatabase(databaseUrl = process.env.DATABASE_URL): ReturnType<typeof postgres> {
  if (!databaseUrl) throw new Error("DATABASE_URL is not configured.");
  if (!client) {
    client = postgres(databaseUrl, {
      max: 1,
      idle_timeout: 20,
      connect_timeout: 10,
      prepare: false,
      ssl: process.env.DATABASE_SSL === "false" ? false : "require",
    });
  }
  return client;
}
