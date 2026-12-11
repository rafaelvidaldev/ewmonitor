import type http from "node:http";
import { handleRequest } from "../src/http-app.js";

export default async function handler(
  req: http.IncomingMessage,
  res: http.ServerResponse
): Promise<void> {
  await handleRequest(req, res);
}
