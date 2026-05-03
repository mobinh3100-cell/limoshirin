/**
 * Edge entrypoint. Vercel routes every URL through this catch-all,
 * which is why this project doesn't need a vercel.json rewrite block.
 */

import { runPipeline } from "../src/pipeline";

export const config = {
  runtime: "edge",
  regions: "auto",
};

export default async function handler(request: Request): Promise<Response> {
  return runPipeline(request);
}
