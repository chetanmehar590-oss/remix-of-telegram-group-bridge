export const commissionLevels = [{ level: 1, rate: 12 }, { level: 2, rate: 6 }, { level: 3, rate: 2 }] as const;
export function referralLink(code: string) {
  return `https://t.me/AdsFarming_bot?start=${encodeURIComponent(code)}`;
}
export const referralMilestones = [{ invites: 10, bonus: 100 }, { invites: 50, bonus: 600 }, { invites: 100, bonus: 1500 }, { invites: 500, bonus: 10000 }] as const;
export function referralCommission(price: number, level: 1 | 2 | 3) {
  const rate = commissionLevels.find((item) => item.level === level)?.rate ?? 0;
  return Math.round(price * rate) / 100;
}
export const referralHistory = [
  { id: 1, user: "@Rahul123", plan: "Pro", price: 499, level: 1 as const, active: true, date: "24 Nov 2026, 10:24 AM" },
  { id: 2, user: "@AmitX", plan: "Basic", price: 199, level: 1 as const, active: true, date: "23 Nov 2026, 08:17 PM" },
  { id: 3, user: "@Suresh_01", plan: "Ultra", price: 999, level: 1 as const, active: true, date: "22 Nov 2026, 05:36 PM" },
  { id: 4, user: "@Priya_demo", plan: "Pro", price: 499, level: 2 as const, active: true, date: "21 Nov 2026, 11:10 AM" },
  { id: 5, user: "@Ravi_demo", plan: "Basic", price: 199, level: 3 as const, active: false, date: "20 Nov 2026, 03:42 PM" },
  { id: 6, user: "@Neha_demo", plan: "Free", price: 0, level: 2 as const, active: false, date: "19 Nov 2026, 09:15 AM" },
];