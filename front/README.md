# منصة النجاح — الواجهة الأمامية

Next.js (App Router) + TypeScript (strict) + Tailwind CSS v4 + Lucide React.

## التشغيل

```bash
npm install
cp .env.example .env.local   # اختياري
npm run dev                  # http://localhost:3000
```

## الأوامر

| الأمر               | الوظيفة                            |
| ------------------- | ---------------------------------- |
| `npm run dev`       | خادم التطوير                       |
| `npm run lint`      | فحص ESLint                         |
| `npm run typecheck` | فحص TypeScript                     |
| `npm run build`     | بناء الإنتاج                       |
| `npm run check`     | typecheck + lint + build معًا      |

## البنية

```
src/
├── app/          صفحات App Router والـ layout الجذري (RTL / عربي)
├── components/
│   ├── ui/       مكوّنات أساسية: Button, Input, Card, Badge, Spinner
│   └── layout/   Container, Brand, SiteHeader, SiteFooter
├── features/     وحدات الميزات (تُضاف لاحقًا)
├── hooks/
├── lib/          constants, env, utils
├── types/
└── styles/       globals.css + tokens.css (Design Tokens)
```

## ملاحظات

- الألوان والظلال والزوايا معرّفة في `src/styles/tokens.css` فقط.
- استخدم الخصائص المنطقية (`ms-`, `ps-`, `text-start`) بدل `ml-`/`pl-`/`text-left` ليعمل RTL صحيحًا.
- رابط الـ API في `NEXT_PUBLIC_API_BASE_URL` ويُقرأ عبر `src/lib/env.ts`.
- العلامة التجارية نصية مؤقتة (`components/layout/brand.tsx`) إلى حين توفر الشعار الرسمي.
