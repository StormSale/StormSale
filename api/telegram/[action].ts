/**
 * Consolidated Telegram bot API dispatcher.
 *
 * Routes:
 *   POST     /api/telegram/connect
 *   GET|POST /api/telegram/settings
 *   POST     /api/telegram/webhook
 *   POST     /api/telegram/notify
 */
import type { VercelRequest, VercelResponse } from "@vercel/node";
import connectHandler from "../_lib/telegramHandlers/connect";
import notifyHandler from "../_lib/telegramHandlers/notify";
import settingsHandler from "../_lib/telegramHandlers/settings";
import webhookHandler from "../_lib/telegramHandlers/webhook";

const HANDLERS: Record<string, (req: VercelRequest, res: VercelResponse) => Promise<unknown>> = {
  connect: connectHandler,
  settings: settingsHandler,
  webhook: webhookHandler,
  notify: notifyHandler,
};

function resolveAction(req: VercelRequest): string {
  const param = req.query.action;
  if (typeof param === "string" && param.length > 0) return param;
  if (Array.isArray(param) && typeof param[0] === "string" && param[0].length > 0) return param[0];
  const path = (req.url ?? "").split("?")[0];
  return path.split("/").filter(Boolean).pop() ?? "";
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const action = resolveAction(req);
  const target = HANDLERS[action];
  if (!target) {
    return res.status(404).json({ error: "Unknown Telegram endpoint." });
  }
  return target(req, res);
}
