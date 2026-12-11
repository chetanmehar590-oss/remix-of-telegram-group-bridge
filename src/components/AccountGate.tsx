import type { ReactNode } from "react";
import { useLocation } from "@tanstack/react-router";
import { Ban } from "lucide-react";
import { useMe } from "@/lib/api-client";
import { isAdminPath } from "@/lib/app-settings-store";

/** Blocks Mini App pages when the Owner has banned or deactivated the signed-in user (the server enforces it too). */
export function AccountGate({ children }: { children: ReactNode }) {
  const path = useLocation({ select: (l) => l.pathname });
  const me = useMe();
  const access = me.data?.access;
  if (isAdminPath(path) || !access || access.ok) return <>{children}</>;
  return <main className="grid min-h-screen place-items-center bg-app p-4"><section className="w-full max-w-md space-y-3 text-center"><Ban className="mx-auto size-14 text-destructive" /><h1 className="text-2xl font-bold">{access.reason === "banned" ? "Account Banned" : "Account Deactivated"}</h1><p className="text-sm text-muted-foreground">{access.reason === "banned" ? "The Owner has banned this account. Protected features are blocked." : "The Owner has deactivated this account. Contact support to reactivate it."}</p></section></main>;
}
