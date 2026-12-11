import { Star } from "lucide-react";

export function PayLogo({ name, size = 28 }: { name: string; size?: number }) {
  const s = { width: size, height: size };
  if (name.includes("Stars")) return <span style={s} className="grid shrink-0 place-items-center rounded-full bg-gradient-to-br from-yellow-300 to-amber-500"><Star className="size-1/2 text-white" fill="currentColor" /></span>;
  if (name.includes("TON")) return (
    <svg style={s} viewBox="0 0 56 56" className="shrink-0" aria-label="TON"><circle cx="28" cy="28" r="28" fill="#0098EA" /><path d="M37.6 15.6H18.4c-3.5 0-5.8 3.8-4 6.9l11.8 20.5c.8 1.3 2.7 1.3 3.5 0l11.8-20.5c1.8-3.1-.4-6.9-3.9-6.9zM26.2 36.8l-2.6-5-6.2-11.1c-.4-.7.1-1.6.9-1.6h7.9v17.7zm12.4-16.1l-6.2 11.1-2.6 5V19.1h7.9c.9 0 1.4.9.9 1.6z" fill="#fff" /></svg>
  );
  if (name.includes("USDT")) return (
    <svg style={s} viewBox="0 0 56 56" className="shrink-0" aria-label="USDT"><circle cx="28" cy="28" r="28" fill="#26A17B" /><path d="M31 25.1v-3.6h8.3V16H16.7v5.5H25v3.6c-6.7.3-11.8 1.7-11.8 3.3s5 3 11.8 3.3V43h6V31.7c6.7-.3 11.7-1.7 11.7-3.3S37.7 25.4 31 25.1zm0 5.5c-.2 0-1.2.1-3.4.1-1.8 0-3-.1-3.5-.1-5.9-.3-10.3-1.3-10.3-2.5s4.4-2.2 10.3-2.5v4c.4 0 1.7.1 3.5.1 2.1 0 3.2-.1 3.4-.1v-4c5.9.3 10.3 1.3 10.3 2.5s-4.4 2.2-10.3 2.5z" fill="#fff" /></svg>
  );
  if (name.includes("UPI")) return (
    <span style={{ height: size, width: size * 1.5 }} className="flex shrink-0 items-center justify-center rounded-md bg-white text-[11px] font-black italic tracking-tight">
      <span className="text-gray-700">UPI</span><span className="ml-0.5 inline-flex"><span className="block h-3 w-1 -skew-x-12 bg-orange-500" /><span className="block h-3 w-1 -skew-x-12 bg-green-600" /></span>
    </span>
  );
  return <span style={s} className="grid shrink-0 place-items-center rounded-full bg-orange-500 text-sm font-black text-white">₿</span>;
}
