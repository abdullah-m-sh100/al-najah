import {
  BookOpenCheck,
  ClipboardCheck,
  FileText,
  Megaphone,
  MessagesSquare,
  PlayCircle,
  type LucideIcon,
} from "lucide-react";

import { Container } from "@/components/layout";
import {
  Badge,
  Button,
  Card,
  CardDescription,
  CardTitle,
  Input,
  Spinner,
} from "@/components/ui";
import { SITE } from "@/lib/constants";

const features: { title: string; description: string; icon: LucideIcon }[] = [
  {
    title: "دروس فيديو",
    description: "شروحات مرتبة داخل مجموعة المعلم، متاحة لطلابه فقط.",
    icon: PlayCircle,
  },
  {
    title: "ملفات PDF",
    description: "ملخصات ومراجع وتمارين يمكن تحميلها في أي وقت.",
    icon: FileText,
  },
  {
    title: "اختبارات",
    description: "اختبارات قصيرة لقياس مستوى الفهم بعد كل درس.",
    icon: ClipboardCheck,
  },
  {
    title: "واجبات",
    description: "تسليم الواجبات ومتابعتها بسهولة بين المعلم والطالب.",
    icon: BookOpenCheck,
  },
  {
    title: "إعلانات",
    description: "تنبيهات ومواعيد مهمة تصل إلى جميع أعضاء المجموعة.",
    icon: Megaphone,
  },
  {
    title: "نقاشات",
    description: "مساحة للأسئلة والإجابات داخل المجموعة الخاصة.",
    icon: MessagesSquare,
  },
];

const palette = [
  { name: "الأساسي", token: "Primary", hex: "#1E3A8A", className: "bg-primary" },
  { name: "الثانوي", token: "Secondary", hex: "#3B82F6", className: "bg-secondary" },
  { name: "التمييز", token: "Accent", hex: "#14B8A6", className: "bg-accent" },
  { name: "الخلفية", token: "Background", hex: "#F3F4F6", className: "bg-background" },
  { name: "الأبيض", token: "White", hex: "#FFFFFF", className: "bg-surface" },
  { name: "الأزرق الفاتح", token: "Light Blue", hex: "#E0F2FE", className: "bg-light-blue" },
];

export default function HomePage() {
  return (
    <>
      <section className="bg-light-blue">
        <Container className="py-14 text-center sm:py-20">
          <Badge variant="accent">الواجهة قيد الإعداد</Badge>
          <h1 className="mt-5 text-4xl font-extrabold leading-tight text-primary sm:text-5xl">
            {SITE.name}
          </h1>
          <p className="mx-auto mt-4 max-w-2xl text-lg text-muted sm:text-xl">
            {SITE.tagline}. مجموعات خاصة لكل معلم، بكود انضمام فريد لطلابه.
          </p>
        </Container>
      </section>

      <section aria-labelledby="features-title" className="py-12 sm:py-16">
        <Container>
          <h2 id="features-title" className="text-2xl font-bold text-primary">
            ماذا تضم المجموعة؟
          </h2>
          <ul className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {features.map(({ title, description, icon: Icon }) => (
              <li key={title}>
                <Card className="h-full transition-shadow hover:shadow-card-hover">
                  <span className="inline-flex size-11 items-center justify-center rounded-control bg-light-blue text-primary">
                    <Icon aria-hidden="true" className="size-6" />
                  </span>
                  <CardTitle className="mt-4">{title}</CardTitle>
                  <CardDescription>{description}</CardDescription>
                </Card>
              </li>
            ))}
          </ul>
        </Container>
      </section>

      <section aria-labelledby="kit-title" className="pb-16">
        <Container>
          <h2 id="kit-title" className="text-2xl font-bold text-primary">
            مرجع التصميم (للتحقق الداخلي)
          </h2>

          <h3 className="mt-6 font-semibold">ألوان العلامة</h3>
          <ul className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {palette.map((color) => (
              <li
                key={color.token}
                className="overflow-hidden rounded-card border border-border bg-surface"
              >
                <div className={`h-16 ${color.className}`} />
                <div className="p-3">
                  <p className="font-semibold">{color.name}</p>
                  <p dir="ltr" className="text-start text-sm text-muted">
                    {color.hex}
                  </p>
                </div>
              </li>
            ))}
          </ul>

          <div className="mt-8 grid gap-4 lg:grid-cols-2">
            <Card>
              <CardTitle>الأزرار والشارات</CardTitle>
              <div className="mt-4 flex flex-wrap gap-3">
                <Button>زر أساسي</Button>
                <Button variant="secondary">زر ثانوي</Button>
                <Button variant="outline">زر محدد</Button>
                <Button variant="ghost">زر شفاف</Button>
                <Button loading>جارٍ الحفظ</Button>
                <Button disabled>معطّل</Button>
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                <Badge variant="primary">أساسي</Badge>
                <Badge variant="info">معلومة</Badge>
                <Badge variant="accent">مقبول</Badge>
                <Badge variant="danger">مرفوض</Badge>
              </div>
              <div className="mt-4 flex items-center gap-3 text-muted">
                <Spinner size="sm" />
                <Spinner size="md" />
                <Spinner size="lg" />
              </div>
            </Card>

            <Card>
              <CardTitle>حقول الإدخال</CardTitle>
              <div className="mt-4 grid gap-4">
                <Input label="الاسم الكامل" placeholder="اكتب اسمك" />
                <Input
                  label="كود المجموعة"
                  placeholder="ABC123"
                  dir="ltr"
                  hint="يحصل عليه الطالب من معلمه."
                />
                <Input
                  label="البريد الإلكتروني"
                  type="email"
                  dir="ltr"
                  defaultValue="name@"
                  error="صيغة البريد الإلكتروني غير صحيحة."
                />
              </div>
            </Card>
          </div>
        </Container>
      </section>
    </>
  );
}
