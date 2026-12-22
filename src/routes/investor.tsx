import { createFileRoute, Link } from '@tanstack/react-router'
import { ArrowLeft, Globe2, Languages, MessageCircle, Users, ShieldCheck, Sparkles, TrendingUp, Smartphone, Video, CheckCircle2, AlertCircle } from 'lucide-react'

export const Route = createFileRoute('/investor')({
  head: () => ({
    meta: [
      { title: 'WAYTELGRM — Investor Presentation' },
      { name: 'description', content: 'عرض مشروع WAYTELGRM للمستثمرين والشركاء' },
    ],
  }),
  component: InvestorPage,
})

function InvestorPage() {
  const features = [
    { icon: MessageCircle, title: 'مراسلة فورية', en: 'Instant messaging', text: 'محادثات فردية وجماعية ومشاركة الملفات ضمن تجربة بسيطة.' },
    { icon: Languages, title: 'ترجمة فورية', en: 'Instant translation', text: 'فهم الرسائل بلغتك مع خيارات عرض الترجمة والنص الأصلي.' },
    { icon: Video, title: 'مكالمات صوتية ومرئية', en: 'Voice & video calls', text: 'بنية اتصال مباشرة للمكالمات الفردية، مع استكمال اختبارات الأجهزة والإشعارات.' },
    { icon: Users, title: 'مجموعات وجهات اتصال', en: 'Groups & contacts', text: 'تواصل منظم مع الأشخاص والمجموعات في مكان واحد.' },
  ]

  const metrics = [
    { value: '1,000,000', label: 'مستخدم مستهدف خلال 36 شهراً', en: 'Target users in 36 months' },
    { value: '€127,075', label: 'إيرادات اشتراكات شهرية مستهدفة', en: 'Target monthly subscription revenue' },
    { value: '€1,524,900', label: 'إيرادات اشتراكات سنوية مستهدفة', en: 'Target annual subscription revenue' },
    { value: '€3,049,800', label: 'تقييم افتراضي تخطيطي للمشروع', en: 'Illustrative project valuation' },
  ]

  return (
    <main dir="rtl" className="min-h-screen bg-background text-foreground">
      <header className="sticky top-0 z-20 border-b border-border/70 bg-background/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-primary text-primary-foreground"><Globe2 className="h-5 w-5" /></div>
            <div>
              <div className="text-lg font-black tracking-tight text-primary">WAYTELGRM</div>
              <div className="text-[11px] text-muted-foreground">واي تلغرم · تكلم بلغتك حول العالم</div>
            </div>
          </div>
          <Link to="/" className="inline-flex items-center gap-2 rounded-full border border-border px-4 py-2 text-sm font-semibold transition hover:bg-muted">
            <span>فتح التطبيق</span><ArrowLeft className="h-4 w-4" />
          </Link>
        </div>
      </header>

      <section className="relative overflow-hidden">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_15%_20%,hsl(var(--primary)/.12),transparent_35%),radial-gradient(circle_at_85%_70%,hsl(var(--primary)/.08),transparent_30%)]" />
        <div className="relative mx-auto grid max-w-6xl gap-10 px-4 py-16 sm:px-6 md:grid-cols-[1.15fr_.85fr] md:items-center md:py-24">
          <div>
            <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-primary/20 bg-primary/5 px-3 py-1.5 text-xs font-bold text-primary"><Sparkles className="h-4 w-4" /> منصة تواصل عابرة للغات</div>
            <h1 className="max-w-3xl text-4xl font-black leading-[1.2] tracking-tight sm:text-5xl md:text-6xl">العالم يتحدث بلغات مختلفة.<span className="text-primary"> WAYTELGRM</span> يجمعه.</h1>
            <p className="mt-6 max-w-2xl text-lg leading-9 text-muted-foreground">تطبيق مراسلة واتصالات يهدف إلى جعل التواصل العالمي أسهل عبر الرسائل والمجموعات والمكالمات والترجمة الفورية إلى لغة المستخدم.</p>
            <p dir="ltr" className="mt-2 text-sm text-muted-foreground">Messaging, calls and instant translation — speak in your language around the world.</p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link to="/" className="inline-flex items-center gap-2 rounded-xl bg-primary px-5 py-3 font-bold text-primary-foreground shadow-sm transition hover:opacity-90">استكشف التطبيق <ArrowLeft className="h-4 w-4" /></Link>
              <a href="#investment" className="inline-flex items-center gap-2 rounded-xl border border-border bg-background px-5 py-3 font-bold transition hover:bg-muted">الفرصة الاستثمارية <TrendingUp className="h-4 w-4" /></a>
            </div>
          </div>
          <div className="mx-auto w-full max-w-md">
            <div className="rounded-[2rem] border border-border bg-card p-3 shadow-2xl shadow-primary/10">
              <div className="rounded-[1.5rem] bg-muted/60 p-4">
                <div className="mb-5 flex items-center justify-between">
                  <div className="flex items-center gap-2"><div className="h-9 w-9 rounded-full bg-primary/15" /><div><div className="text-sm font-bold">WAYTELGRM</div><div className="text-xs text-muted-foreground">محادثة تجريبية توضيحية</div></div></div>
                  <span className="rounded-full bg-primary/10 px-2 py-1 text-[10px] font-bold text-primary">LIVE TRANSLATION</span>
                </div>
                <div className="space-y-3">
                  <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-card p-3 shadow-sm"><div className="text-[10px] font-bold text-muted-foreground">Alex · English</div><p dir="ltr" className="mt-1 text-sm">Good morning! How are you?</p></div>
                  <div className="mr-auto max-w-[85%] rounded-2xl rounded-tl-sm bg-primary p-3 text-primary-foreground shadow-sm"><div className="text-[10px] font-bold opacity-80">أنت · العربية</div><p className="mt-1 text-sm">صباح الخير! كيف حالك؟</p><div className="mt-2 border-t border-white/20 pt-2 text-[10px] opacity-80">ترجمة توضيحية للعرض</div></div>
                  <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-card p-3 shadow-sm"><div className="text-[10px] font-bold text-muted-foreground">Maria · Español</div><p dir="ltr" className="mt-1 text-sm">¡Me alegra hablar contigo!</p><p className="mt-1 border-t border-border pt-2 text-sm">يسعدني التحدث معك!</p></div>
                </div>
                <div className="mt-5 flex items-center justify-between rounded-xl border border-border bg-background px-3 py-3 text-xs text-muted-foreground"><span>اكتب بلغتك...</span><span className="rounded-lg bg-primary px-3 py-1.5 font-bold text-primary-foreground">إرسال</span></div>
              </div>
              <p className="px-3 pb-1 pt-3 text-center text-[10px] text-muted-foreground">تصور واجهة توضيحي — ليس محادثة حية أو لقطة من حساب مستخدم.</p>
            </div>
          </div>
        </div>
      </section>

      <section className="border-y border-border bg-muted/30">
        <div className="mx-auto grid max-w-6xl gap-4 px-4 py-12 sm:px-6 sm:grid-cols-2 lg:grid-cols-4">
          {features.map(({ icon: Icon, title, en, text }) => <article key={title} className="rounded-2xl border border-border bg-card p-5 shadow-sm"><div className="mb-4 flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10 text-primary"><Icon className="h-5 w-5" /></div><h2 className="font-extrabold">{title}</h2><p dir="ltr" className="mt-1 text-xs text-muted-foreground">{en}</p><p className="mt-3 text-sm leading-7 text-muted-foreground">{text}</p></article>)}
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
        <div className="mx-auto max-w-2xl text-center"><div className="text-sm font-bold text-primary">WHY WAYTELGRM</div><h2 className="mt-3 text-3xl font-black sm:text-4xl">تواصل بلا حواجز لغوية</h2><p className="mt-4 leading-8 text-muted-foreground">تجربة موحدة تجمع المحادثة والترجمة والاتصال بدلاً من التنقل بين تطبيقات متعددة وأدوات ترجمة منفصلة.</p></div>
        <div className="mt-10 grid gap-5 md:grid-cols-3">
          <div className="rounded-2xl border border-border p-6"><Languages className="h-7 w-7 text-primary" /><h3 className="mt-4 font-bold">لغة المستخدم أولاً</h3><p className="mt-2 text-sm leading-7 text-muted-foreground">الهدف أن يكتب كل شخص بلغته ويفهم الطرف الآخر بلغته.</p></div>
          <div className="rounded-2xl border border-border p-6"><Smartphone className="h-7 w-7 text-primary" /><h3 className="mt-4 font-bold">منصة واحدة</h3><p className="mt-2 text-sm leading-7 text-muted-foreground">مراسلة فردية وجماعية وملفات ومكالمات ضمن تجربة واحدة.</p></div>
          <div className="rounded-2xl border border-border p-6"><ShieldCheck className="h-7 w-7 text-primary" /><h3 className="mt-4 font-bold">بناء مسؤول</h3><p className="mt-2 text-sm leading-7 text-muted-foreground">ضوابط للحسابات والإبلاغ والحظر وإدارة المحتوى، مع مواصلة استكمال متطلبات الأمان والاعتمادية.</p></div>
        </div>
      </section>

      <section id="investment" className="bg-primary/[0.04] py-16">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="text-center"><div className="text-sm font-bold text-primary">INVESTMENT OUTLOOK</div><h2 className="mt-3 text-3xl font-black sm:text-4xl">المؤشرات المالية المستهدفة</h2><p className="mx-auto mt-4 max-w-2xl leading-8 text-muted-foreground">تصور تخطيطي أولي للنمو والاشتراكات خلال مرحلة التوسع، ويحتاج إلى نموذج مالي تفصيلي للتحقق من الافتراضات.</p></div>
          <div className="mt-9 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {metrics.map((metric) => <div key={metric.label} className="rounded-2xl border border-border bg-card p-5 text-center shadow-sm"><div dir="ltr" className="text-2xl font-black tracking-tight text-primary sm:text-3xl">{metric.value}</div><div className="mt-3 text-sm font-bold">{metric.label}</div><div dir="ltr" className="mt-1 text-[11px] text-muted-foreground">{metric.en}</div></div>)}
          </div>
          <div className="mt-5 grid gap-4 md:grid-cols-2">
            <div className="rounded-2xl border border-border bg-card p-6"><div className="text-sm font-bold text-muted-foreground">هيكل الشراكة المقترح</div><div className="mt-4 flex items-end gap-3"><div className="text-4xl font-black text-primary">95%</div><div className="pb-1 font-semibold">المؤسس</div><div className="mr-auto text-2xl font-black">5%</div><div className="pb-1 text-sm font-semibold">المستثمر</div></div><div className="mt-4 h-3 overflow-hidden rounded-full bg-muted"><div className="h-full w-[95%] rounded-full bg-primary" /></div><p className="mt-3 text-xs leading-6 text-muted-foreground">مقترح أولي خاضع للتفاوض والعقود القانونية، وليس إصداراً أو نقلاً نهائياً للحصص.</p></div>
            <div className="rounded-2xl border border-border bg-card p-6"><div className="text-sm font-bold text-muted-foreground">احتياج التمويل الأولي التقديري</div><div dir="ltr" className="mt-3 text-3xl font-black text-primary">€40,000–€83,000</div><p className="mt-3 text-sm leading-7 text-muted-foreground">نطاق تخطيطي أولي لتطوير المنتج والتشغيل والإطلاق. يتطلب تفصيلاً إلى بنود وميزانية زمنية قبل اعتماده مع المستثمر.</p></div>
          </div>
          <p className="mt-5 text-center text-xs leading-6 text-muted-foreground">تنبيه: جميع الأرقام أعلاه افتراضات وأهداف تخطيطية وليست نتائج محققة أو ضماناً للعائد أو تقييماً مستقلاً. لا تشمل هذه الصفحة نموذج التدفقات النقدية أو تكلفة اكتساب المستخدم أو معدل التحويل إلى اشتراك.</p>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
        <div className="grid gap-8 md:grid-cols-2">
          <div><h2 className="text-2xl font-black">الجاهزية الحالية والخطوات التالية</h2><p className="mt-3 leading-8 text-muted-foreground">نفضّل عرض حالة المنتج بوضوح أمام الشركاء، والفصل بين الوظائف الموجودة وما يحتاج إلى اختبار أو استكمال قبل الإطلاق التجاري.</p></div>
          <div className="space-y-3">
            <div className="flex gap-3 rounded-xl border border-border p-4"><CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-primary" /><div><div className="font-bold">موجود في التطبيق</div><p className="mt-1 text-sm text-muted-foreground">المراسلة، الترجمة، المجموعات، الملفات، الحسابات وإدارة البلاغات.</p></div></div>
            <div className="flex gap-3 rounded-xl border border-border p-4"><AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" /><div><div className="font-bold">يحتاج إلى تحقق قبل الإطلاق</div><p className="mt-1 text-sm text-muted-foreground">اختبار المكالمات على أجهزة فعلية، وإشعارات المكالمات عند إغلاق التطبيق، وتفعيل مزود SMS ومراجعة سياسات الخصوصية.</p></div></div>
          </div>
        </div>
      </section>

      <footer className="border-t border-border bg-card">
        <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-8 sm:px-6 md:flex-row md:items-center md:justify-between">
          <div><div className="text-xl font-black text-primary">WAYTELGRM</div><p className="mt-1 text-sm text-muted-foreground">تكلم بلغتك حول العالم · Speak in your language around the world</p></div>
          <Link to="/" className="inline-flex items-center gap-2 self-start rounded-xl bg-primary px-5 py-3 font-bold text-primary-foreground">الانتقال إلى التطبيق <ArrowLeft className="h-4 w-4" /></Link>
        </div>
      </footer>
    </main>
  )
}
