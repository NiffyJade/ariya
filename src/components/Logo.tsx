import Link from "next/link";
import { APP_NAME } from "@/lib/config";

export function Logo({ href = "/" }: { href?: string }) {
  return (
    <Link href={href} className="text-xl font-extrabold tracking-tight text-ink">
      {APP_NAME.toLowerCase()}
      <span className="text-brand">.</span>
    </Link>
  );
}
