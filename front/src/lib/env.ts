/**
 * إعدادات البيئة. المتغيرات التي تبدأ بـ NEXT_PUBLIC_ تُدمج في كود المتصفح.
 * لا يوجد أي اتصال بالـ Backend في هذه المرحلة؛ الرابط محجوز للاستخدام لاحقًا.
 */

const DEFAULT_API_BASE_URL = "http://localhost:4000/api/v1";

function normalizeUrl(url: string): string {
  return url.replace(/\/+$/, "");
}

export const env = {
  apiBaseUrl: normalizeUrl(
    process.env.NEXT_PUBLIC_API_BASE_URL?.trim() || DEFAULT_API_BASE_URL,
  ),
} as const;
