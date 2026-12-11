// Pure parser for Owner-only bot commands (tested). The webhook still checks the sender is the Owner.
export type OwnerCommand =
  | { kind: "setplan"; telegramId: number; plan: string; days: number }
  | { kind: "help" }
  | { kind: "error"; message: string };

export const OWNER_HELP = "Owner commands:\n/setplan <telegram_id> <plan> <days>\nExample: /setplan 123456789 pro 30\nUse plan free to remove a paid plan.";

export function parseOwnerCommand(text: string): OwnerCommand | null {
  const m = /^\/(setplan|ownerhelp)(?:@\w+)?(?:\s+(.*))?$/i.exec(text.trim());
  if (!m) return null;
  if (m[1]!.toLowerCase() === "ownerhelp") return { kind: "help" };
  const parts = (m[2] ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length !== 3) return { kind: "error", message: "Format: /setplan <telegram_id> <plan> <days>" };
  const [id, plan, days] = parts as [string, string, string];
  if (!/^\d{5,15}$/.test(id)) return { kind: "error", message: "Telegram ID must be a number" };
  const code = plan.toLowerCase();
  if (!/^[a-z0-9-]{2,32}$/.test(code)) return { kind: "error", message: "Invalid plan name" };
  if (!/^\d{1,4}$/.test(days) || Number(days) < 1 || Number(days) > 3650) return { kind: "error", message: "Days must be between 1 and 3650" };
  return { kind: "setplan", telegramId: Number(id), plan: code, days: Number(days) };
}
