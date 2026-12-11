import { z } from "zod";
export const plans = ["Free", "Basic", "Pro", "Ultra"] as const;
export const permissionNames = ["Manage Users", "Manage Plans", "Payments & Wallets", "Forwarding Control", "Accounts & Groups", "Support & Tickets", "App Settings", "Security & Access", "View Activity Logs"] as const;
export const roleNames = ["Owner", "Super Admin", "Manager", "Support", "Moderator"] as const;
export type Permission = typeof permissionNames[number];
export type RoleName = typeof roleNames[number];
// Presentation drafts only: these values never authorize a server operation.
export function roleDraft(role: RoleName): Permission[] {
  if (role === "Owner" || role === "Super Admin") return [...permissionNames];
  if (role === "Manager") return ["Manage Users", "Manage Plans", "Payments & Wallets", "Forwarding Control"];
  if (role === "Support") return ["Support & Tickets", "View Activity Logs"];
  return ["Accounts & Groups", "View Activity Logs"];
}
export const userSchema = z.object({
  id: z.string().regex(/^\d{1,20}$/, "Telegram ID must contain 1–20 digits"),
  name: z.string().trim().min(1).max(100),
  username: z.string().trim().regex(/^@[a-zA-Z0-9_]{3,32}$/, "Use @ followed by 3–32 letters, numbers or underscores"),
  plan: z.enum(plans), balance: z.number().finite().min(0).max(10000000),
  banned: z.boolean(), daily: z.number().int().min(0).max(1000000),
  groups: z.number().int().min(0).max(1000000), speed: z.number().int().min(1).max(100),
  expiry: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), joined: z.string(),
  sent: z.number().int().min(0), accounts: z.number().int().min(0),
  lastActive: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});
export type DemoUser = z.infer<typeof userSchema>;
export const demoUsers: DemoUser[] = [
  { id: "7345892010", name: "Arjun Sharma", username: "@user1245", plan: "Pro", balance: 2450, banned: false, daily: 1000, groups: 100, speed: 10, expiry: "2026-12-22", joined: "2026-11-08", sent: 87430, accounts: 5 , lastActive: "2026-12-01" },
  { id: "6982347201", name: "Rohan Verma", username: "@gamer_xx", plan: "Basic", balance: 499, banned: false, daily: 300, groups: 30, speed: 5, expiry: "2026-12-08", joined: "2026-11-08", sent: 12940, accounts: 2 , lastActive: "2026-11-30" },
  { id: "7123456789", name: "Priya Singh", username: "@crypto_bot", plan: "Free", balance: 0, banned: false, daily: 50, groups: 10, speed: 1, expiry: "2026-12-01", joined: "2026-11-08", sent: 320, accounts: 1 , lastActive: "2026-11-20" },
  { id: "7012345678", name: "Kabir Patel", username: "@movieshub", plan: "Ultra", balance: 5999, banned: false, daily: 5000, groups: 500, speed: 20, expiry: "2027-01-07", joined: "2026-11-07", sent: 156700, accounts: 12 , lastActive: "2026-12-01" },
  { id: "7564321098", name: "Neel Gupta", username: "@airdrop_king", plan: "Pro", balance: 1299, banned: false, daily: 1000, groups: 200, speed: 10, expiry: "2026-12-07", joined: "2026-11-07", sent: 32400, accounts: 4 , lastActive: "2026-11-15" },
  { id: "7894561230", name: "Aman Roy", username: "@tech_daily", plan: "Basic", balance: 199, banned: true, daily: 300, groups: 30, speed: 5, expiry: "2026-12-06", joined: "2026-11-06", sent: 2100, accounts: 1 , lastActive: "2026-11-28" },
];
export function adjustBalance(user: DemoUser, amount: number, deduct: boolean): DemoUser {
  const valid = z.number().finite().positive().max(10000000).parse(amount);
  return userSchema.parse({ ...user, balance: Math.round((user.balance + (deduct ? -valid : valid)) * 100) / 100 });
}
export function csvUsers(users: DemoUser[]) {
  const keys = Object.keys(userSchema.shape) as (keyof DemoUser)[];
  const cell = (value: unknown) => { let text = String(value); if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`; return `"${text.replace(/"/g, '""')}"`; };
  return [keys.join(","), ...users.map(u => keys.map(k => cell(u[k])).join(","))].join("\r\n");
}
export function downloadFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 30000);
}
export const planLimits: Record<DemoUser["plan"], Pick<DemoUser, "daily" | "groups" | "speed">> = {
  Free: { daily: 50, groups: 10, speed: 1 }, Basic: { daily: 300, groups: 1000, speed: 5 },
  Pro: { daily: 1000, groups: 100000, speed: 10 }, Ultra: { daily: 5000, groups: 1000000, speed: 20 },
};
export function resetLimits(user: DemoUser): DemoUser { return userSchema.parse({ ...user, ...planLimits[user.plan] }); }
/** Inactive = not banned and no activity in the last 7 days. */
export function isInactive(user: DemoUser, today: string): boolean {
  if (user.banned || !user.lastActive) return false;
  return (Date.parse(today) - Date.parse(user.lastActive)) / 86400000 > 7;
}
