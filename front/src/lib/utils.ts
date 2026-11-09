type ClassValue = string | false | null | undefined;

/** دمج أسماء الكلاسات مع تجاهل القيم الفارغة. */
export function cn(...classes: ClassValue[]): string {
  return classes.filter(Boolean).join(" ");
}
