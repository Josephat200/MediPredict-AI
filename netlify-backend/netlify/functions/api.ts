import type { Config, Context } from "@netlify/functions";
import { handleApiRequest } from "../../src/api.js";

export default function api(request: Request, context: Context): Promise<Response> {
  return handleApiRequest(request, context);
}

export const config: Config = {
  path: "/api/v1/*",
};
