import Link from "next/link";
import { GraduationCap } from "lucide-react";

import { SITE } from "@/lib/constants";

/**
 * عنوان نصي مؤقت للعلامة التجارية.
 * يُستبدل بالشعار الرسمي عند توفر ملفاته (لا يُصمَّم شعار بديل).
 */
export function Brand() {
  return (
    <Link href="/" className="inline-flex shrink-0 items-center gap-2.5 rounded-control text-primary">
      <span aria-hidden="true" className="inline-flex size-9 items-center justify-center rounded-control bg-gradient-brand text-white shadow-cta">
        <GraduationCap className="size-5" />
      </span>
      <span className="text-lg font-extrabold tracking-tight sm:text-xl">{SITE.name}</span>
    </Link>
  );
}
