import Link from "next/link";
import { GraduationCap } from "lucide-react";

import { SITE } from "@/lib/constants";

/**
 * عنوان نصي مؤقت للعلامة التجارية.
 * يُستبدل بالشعار الرسمي عند توفر ملفاته (لا يُصمَّم شعار بديل).
 */
export function Brand() {
  return (
    <Link href="/" className="inline-flex items-center gap-2 text-primary">
      <GraduationCap aria-hidden="true" className="size-7" />
      <span className="text-xl font-extrabold">{SITE.name}</span>
    </Link>
  );
}
