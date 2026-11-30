# Future Kid — تدقيق تقني ومنتج

تاريخ الفحص: 5–6 أكتوبر 2026. المصدر الفعلي: `E:/future-kid-main/future-kid-main`. الحالة: **AUDIT MODE — قراءة وفحص وتوثيق**.

## 1. Executive Summary

**Overall Score: 76/100 — Keep & Improve.** يبدو المنتج Professional في المشاهد المفحوصة، وله أساس هندسي قوي يناسب حضانة متعددة الفروع. الانتقال إلى مستوى Enterprise يتطلب معالجة عيوب دقة المعاملات والحفظ والتزامن، وإثبات جاهزية التشغيل، ثم تطوير التواصل واليوميات؛ تغيير framework أو إعادة البناء لا يعالج هذه الأسباب.

أهم الأولويات: guard لاختبارات القاعدة DX-001، وحفظ النقل الناقص FE-001، وinvariant الفوترة FIN-002/003، وإجمالي كشف الطفل FIN-001، وidempotency في FIN-004، وسياق Docker في SEC-004، ودورة المفاتيح والجلسات SEC-001/002. بعض هذه المخاطر مشروط بسيناريوهات محددة؛ لم تقع خسارة أو تظهر ثغرة Critical أثناء الفحص.

فُحصت بنية المستودع وعائلات المسارات والعقود والـ API والمخطط والمهاجرات والاختبارات وCI والكود الفعلي، ثم الموقع واللوحة في المتصفح. هذه مراجعة موجهة للمخاطر، مع أدلة من الملفات والأسطر؛ ليست مراجعة لكل سطر في كل ملف، ولا pentest أو شهادة WCAG أو قياساً لجاهزية الإنتاج. النسخة الجديدة في apps/packages تخدم localhost:3000؛ أما website/dashboard/backend فهو مسار Vite/MongoDB تاريخي مستقل وفق ADR-020.

لم نغيّر المصدر أو بيانات العمل، ولم نشغّل seed/reset/migrate أو اختبارات قاعدة البيانات وE2E أو أوامر build التي قد تكتب داخل المشروع. استُخدمت جلسة Chrome التي سجل المستخدم الدخول بها، مع تسجيل الدخول وتجديد الجلسة بصورة طبيعية. التقارير محفوظة خارج المستودع، ولا تتضمن أسماء أو أرقام هواتف أو أسراراً؛ الصور الخام للوحة أدلة محلية خاصة، ولا تدخل ملفات التسليم.

| تحقق جديد | النتيجة | حد الدليل |
|---|---|---|
| TypeScript noEmit بلا incremental cache | 8 تطبيقات/حزم نشطة ناجحة | لا يثبت صحة منطق المال أو الصلاحيات |
| ESLint بلا fix/cache | 8 تطبيقات/حزم ناجحة | لم يُشغّل formatter أو تغيير مصدر |
| Pure unit | 32 اختباراً: shared 21 في 4 ملفات + files 11 في ملف واحد | لا تعادل full suite أو قياس coverage |
| الموقع العام | 18 مساراً؛ لا runtime errors أو صور غير صالحة في العينة | 404 المقصود والمسارات الخاصة التي تحوّل إلى الدخول سلوك متوقع |
| واجهات موظفين مصادق عليها | 16 شاشة أساسية؛ لا طلبات API فاشلة أو runtime errors ظاهرة | حساب الإدارة الحالي؛ لا يشمل كل دور أو modal/detail |
| Responsive | 44 حالة عرض: 20 عامة + 24 داخلية؛ لا overflow أفقي فعلي | عامة 1440/1366/768/390/320؛ داخلية 1366/768/390/320؛ لا تشمل كل حوار |
| axe 4.13 | 40 حالة أساسية بلا violations: 24 عامة + 16 إدارة | قواعد WCAG 2/2.1/2.2 A/AA الآلية فقط؛ لا يثبت امتثال AA كاملاً |
| API قراءة غير مصادق عليها | health live/ready 200؛ students/users/dashboard 401؛ public site 200 | لم تُجرّب mutations أو تجاوزات نشطة على بيانات المؤسسة |

راجعت بوابة الأسرة وحالات failure والتزامن والحوار الواردة أدناه من الكود، ولم تُعَد جميعها بحساب parent أو عبر fault injection. كانت الأخطاء الأولية لأدوات التنفيذ ناتجة عن قيود sandbox؛ نجحت إعادة الفحوص الآمنة، فلا تُسجل تلك القيود كأخطاء في المشروع. النتائج التاريخية في completion-report، ومنها 555 اختباراً و22 E2E وLighthouse 99–100، ليست نتائج هذا التدقيق. لم تُقَس line/branch coverage أو INP أو حمل الإنتاج، ولم يُتحقق من آخر remote CI.

## 2. Project Overview

Future Kid منصة حضانة/تعليم مبكر: موقع لجذب الأسرة والتعريف بالبرامج، واجهات موظفين لإدارة المؤسسة، وبوابة قراءة للأسرة. لا دور student يدخل بنفسه؛ الطفل كيان students وولي الأمر هو مستخدم المتابعة. المرجع [packages/shared/src/roles.ts](<E:/future-kid-main/future-kid-main/packages/shared/src/roles.ts:5>) و[ADR-020](<E:/future-kid-main/future-kid-main/docs/DECISIONS.md:124>).

| الدور | نطاق العمل |
|---|---|
| super_admin | كل فروع المؤسسة، حسابات وصلاحيات و CMS وتدقيق وتقارير ومال؛ TOTP إلزامي |
| branch_manager | فروعه المسندة، الطلاب والفصول والحضور والمالية والموظفون؛ TOTP إلزامي |
| teacher | فصوله المسندة، وحضور وتقييم وسلوك وبيانات رعاية لازمة، وكشف راتبه؛ LMS حسب grant |
| accountant | مالية وتقارير ومرتبات بالفروع المسندة؛ لا بيانات health/identity |
| parent | أطفاله المرتبطون بعلاقة active؛ الحضور والتقييم والسلوك والدروس المنشورة والاجتماعات |

الرحلات الأساسية: enquiry/visit → متابعة الإدارة → تسجيل طفل/guardian/pickup → إسناد فصل → حضور ورعاية وتقييم → عرض للأهل؛ إصدار رسوم → قبض وتوزيع → تصحيح بقيد عكسي → كشف وتصدير؛ إدارة المعلم/الراتب → كشف وصرف؛ نقل → حافلة وركاب؛ CMS → نشر الموقع؛ حساب → تفعيل/إعادة تعيين/MFA. لا توجد exams/grades جامعية أو payment gateway تنفذ checkout في النطاق الحالي؛ quiz URL رابط ضمن الدرس، وتسجيل method=card لا يعني تحصيلاً إلكترونياً.

## 3. Technology Stack

| الطبقة | التقنية الحالية | الملاحظة |
|---|---|---|
| Web | Next.js 16.3.6 / React 19.3 / TypeScript 6 | App Router؛ صفحات عامة server؛ واجهات داخلية client |
| UI | Tailwind 4 / Radix / Lucide / Sonner / IBM Plex Sans Arabic | tokens ومكونات مشتركة في packages/ui؛ next/font/image |
| State/forms | TanStack Query 5 / React Hook Form 7 / Zod 4 | عقود shared؛ debounced search وcursor lists |
| API | Express 5 / TypeScript / jose / argon2 | modular routers؛ permission + validation + transactions |
| Data | PostgreSQL 16+ / Drizzle + parameterized SQL | Drizzle للمخطط والـ types؛ withTenant / FORCE RLS / composite FKs |
| Background | Redis/ioredis / BullMQ | worker للـ notifications/files؛ limits/revocation |
| Files | private filesystem للتطوير وS3 للإنتاج | quarantine، وMIME/AV/sanitize، وsigned access |
| Toolchain | pnpm 12.6 / Turborepo / ESLint / Prettier / Vitest / Playwright | shared config؛ فُحصت 8 active workspaces |
| Deployment | Docker/Compose/Caddy/PgBouncer | non-root؛ API replicas؛ health؛ CI checks |

المصادر [package.json](<E:/future-kid-main/future-kid-main/package.json:6>) و[apps/web/package.json](<E:/future-kid-main/future-kid-main/apps/web/package.json:1>) و[apps/api/package.json](<E:/future-kid-main/future-kid-main/apps/api/package.json:1>) و[docker-compose.yml](<E:/future-kid-main/future-kid-main/docker-compose.yml:1>). أرقام الإصدارات من manifest المحلي وقت الفحص؛ لا يُدّعى أنها أحدث الإصدارات عالمياً.

## 4. Current Architecture

تتكون البنية الحالية من **modular monolith** للـ API، وNext.js للموقع والواجهات، وworker منفصل للملفات والإشعارات، وPostgres/RLS كحد لحماية البيانات، وshared contracts بين التطبيقات والحزم.

```mermaid
flowchart LR
  B[Public / Staff / Parent browser] --> W[Next.js web / same-origin proxy]
  W --> A[Express API: auth + permission + validation]
  A --> D[withTenant transaction / PgBouncer / PostgreSQL FORCE RLS]
  A --> R[Redis: limits + session markers + BullMQ]
  R --> J[Worker: files + notifications]
  A --> S[Private storage: quarantine / signed access]
  J --> S
  J --> E[SMTP / approved delivery]
```

تجمع routers الحالية منطق HTTP وvalidation وSQL وأوامر الحفظ والتدقيق حسب المجال. تُنفذ عمليات البيانات عبر معاملات withTenant، وتوجد قيود وعلاقات وصلاحيات RLS في PostgreSQL. يستخدم الويب عقود endpoints مشتركة وحالة queries عبر React Query؛ ويستخدم API وworker خدمات Redis للمجالات الموضحة في الرسم. migrations من نوع forward-only/checksummed، مع فصل owner/migrator عن app_user. endpoints الخاصة بـ health/readiness موجودة، لكنها لا تثبت وحدها جاهزية الإطلاق.

الموقع العام يعتمد CMS → public API؛ ويشترك staff/portal في typed API client مع same-origin proxy. يُحفظ access JWT في الذاكرة وrefresh في HttpOnly cookie، وتضبط معاملة request سياق tenant/actor/role/class/guardian من DB. الصلاحية لا تعتمد على إخفاء القائمة. يستخدم worker نطاق system محدوداً ومراجعات ملفات/notifications، مع metadata للملف في PG ومحتواه في private object storage. انظر [ARCHITECTURE_REVIEW.md](<C:/Users/hossa/.codex/visualizations/2026/10/05/01a10ca2-b608-73f3-be66-2909752d867d/ARCHITECTURE_REVIEW.md>).

## 5. Overall Score

**76/100**؛ المتوسط الحسابي المتساوي للـ 16 محوراً هو 75.75، ويقرب إلى 76. الدرجة حكم مراجعة وفق جودة التنفيذ والعيوب والأدلة المتاحة، وليست قياساً آلياً أو نسبة إنجاز/coverage/امتثال. لا تُحسب عيوب legacy في الدرجة الحالية.

تعكس درجات البنية 84 والقاعدة 82 والأمن 80 قرارات جيدة؛ وتتأثر UX 71 والتوسع 68 والمنافسة 63 بالحفظ المتكرر، والتاريخ المحدود، وfamily communication، وقلة أدلة الحمل. Performance 71 درجة لجودة patterns مع حدود القياس، وليست Core Web Vitals score. ارتفعت الثقة في المراجعة المرئية بعد دخول Chrome؛ ولم يتغير نطاق parent وحالات الفشل والتزامن والإنتاج غير المقاس.

## 6. Scorecard

| المحور | /100 | سبب الدرجة |
|---|---:|---|
| UI Design | 82 | الموقع واللوحة المرئيان متسقان واحترافيان؛ محتوى البرنامج وبعض تفاصيل العمليات يحتاجان تطويراً. |
| UX | 71 | الحالات الأساسية واضحة؛ فقد المسودات والنجاح الجزئي والحدود الصامتة تعرقل العمل اليومي. |
| Frontend Code | 75 | strict TypeScript ومكونات مشتركة جيدة؛ إدارة النطاق والأخطاء وإبطال cache غير متسقة. |
| Backend Code | 78 | عقود ومدخلات وأخطاء وصلاحيات قوية؛ إجماليات الكشوف و cursor المصروفات وحدود إنتاج jobs تحتاج إصلاحاً. |
| Database | 82 | FORCE RLS و composite FKs و ledger و partitions ؛ invariant الفاتورة الشهرية والتاريخ المالي غير مكتملين. |
| Architecture | 84 | فصل web/API/worker/database مع shared contracts مناسب؛ استخراج منطق المجالات تدريجياً أفضل من إعادة البناء. |
| Security | 80 | حماية متعددة الطبقات دون Critical مثبت؛ دورة المفاتيح و revocation والتليمترية وسياق البناء تحتاج معالجة. |
| Performance | 71 | صور وخطوط محسّنة و paging ؛ DOM مزدوج و uploads buffered وتصدير synchronous. الأداء الإنتاجي غير مقاس. |
| Accessibility | 81 | 40 فحص axe للحالات الأساسية بلا مخالفات؛ عيوب أسماء إجراءات داخل حالات أخرى وتباين focus وتنقل radio. |
| Responsive Design | 83 | 44 حالة عرض عامة وداخلية دون overflow ؛ card view يفقد بعض المعلومات وتبقى النوافذ والأدوار الأخرى غير مقاسة. |
| Maintainability | 74 | أدوات CI ووثائق وعقود مشتركة؛ ملفات كبيرة و validation/cache logic متكرر ونسخة قديمة تحتاج عزل توثيقي. |
| Scalability | 68 | PgBouncer و replicas و queues و partitions أسس جيدة؛ لا load evidence والبحث وبعض التقارير غير مهيأة لأحجام ضخمة. |
| Testing | 77 | اختبارات تكامل وأمان و E2E موجودة و 32 unit نجحت الآن؛ guard القاعدة و coverage و WebKit وحالات الفشل تحتاج تقوية. |
| Dashboard Quality | 75 | KPIs و alerts و RTL وجوال جيد؛ تقارير جزئية وفلاتر غير محفوظة وروابط تنبيه غير موجهة مباشرة. |
| Educational Features | 68 | مناسب للحضانة في الحضور والتقييم والمنهج؛ التواصل واليوميات وتسليم الطفل تحتاج workflows إضافية. |
| Global Competitiveness | 63 | توطين عربي جيد وبنية صلبة؛ فجوات ملموسة أمام حلول الحضانة في التواصل والأتمتة واليوميات. |

هذا هو المرجع الموحد للدرجات في جميع ملفات التسليم. الثقة جيدة في مراجعات الكود والبنية ضمن المسارات المقروءة؛ أما الأداء والسعة وUI للأدوار الأخرى وامتثال AA، فتتضمن أجزاء غير مقاسة لا يُستنتج نجاحها أو فشلها.

## 7. What Is Already Good

- **Data isolation:** معاملات withTenant، وrestrictive tenant policy، وFORCE RLS، ومفاتيح مركبة؛ احتفظ بها عند أي service extraction. [packages/db/src/database.ts](<E:/future-kid-main/future-kid-main/packages/db/src/database.ts:1>).
- **Authentication:** memory JWT/HttpOnly refresh، وTOTP للإدارة، وArgon2id، وCSRF/Origin، وpermission layer، وقراءة scope من القاعدة؛ UI ليس حد الأمان.
- **Finance:** bigint minor units، وappend-only ledger، وقيود عكسية، وaudit، وtransaction locks؛ أصلح invariants بدلاً من تحويله إلى mutable balances.
- **UI:** هوية عربية واضحة، وRTL/bilingual، ومدخلات 44px، وRadix modals، وskip link، وmobile bottom nav، وجدول نصي للرسم، وfield labels/errors مشتركة. [packages/ui/src/field.tsx](<E:/future-kid-main/future-kid-main/packages/ui/src/field.tsx:55>) و[packages/ui/src/overlay.tsx](<E:/future-kid-main/future-kid-main/packages/ui/src/overlay.tsx:31>).
- **Contracts/tooling:** schemas مشتركة، وstrict TS، ومفاتيح query، وحزم files/node/db واضحة؛ نجحت 8 typechecks و8 lint. يتضمن CI اختبارات real PG/Redis/RLS/E2E/Compose مع 2 replicas، وgitleaks/CodeQL/Dependabot.
- **Files/operations:** private access، وquarantine/sanitize/scan، وقواعد formula-safe Excel، وrunbooks للتفعيل والملفات والنشر والاستعادة؛ توثيق حدود readiness قرار جيد.

## 8. Website UI Review

التصنيف **Professional** في المشاهد العامة. خط IBM Plex Arabic والعناوين والـ spacing والـ cards والـ buttons والـ header/footer وnav ثنائية اللغة تعطي هوية متماسكة؛ يساعد استعمال next/image والأبعاد المحددة على ثبات layout. الموقع لا يحتاج إلى استبدال visual system.

لم تظهر صور غير صالحة أو روابط لمسارات رئيسية تعيد 404 غير مقصود في العينة. تفتح mobile menu؛ ولا يغلق Esc عنصر disclosure. إضافة الإغلاق مع إرجاع focus تحسين بسيط، وليست WCAG failure مثبتة. حالات التحميل والفراغ والخطأ المشتركة جيدة حين يُستعمل QueryState؛ ويجب ألا يصنف CMS fallback الانقطاع على أنه حذف صفحة، كما في SEO-001.

تطوير المحتوى: صفحات برامج تشرح العمر واليوم والمخرجات وخطة الزيارة، مع صور معتمدة، أفضل من زيادة الزينة. هذه Recommendation تحتاج إلى اختبار المحتوى مع الأهل، وليست bug. عدم الاعتماد على hover في الجوال أساسي؛ وتُراجع dark theme والرسائل الفعلية وvalidation يدوياً. [UI_UX_AUDIT.md](<C:/Users/hossa/.codex/visualizations/2026/10/05/01a10ca2-b608-73f3-be66-2909752d867d/UI_UX_AUDIT.md>).

## 9. Dashboard UI Review

الشكل **Professional**، ولا يوصف بأنه Enterprise-grade تشغيلياً حتى تُصحح دقة النتائج وحالات الحفظ. يوجد sidebar واضح مع تنقل يراعي الصلاحيات والحالة النشطة، وKPIs وتنبيهات ورسم بجدول بديل، وtoolbar وتجميع مالي، وجداول/cards للجوال، وحساب وسجل عمليات.

فُحصت /app وstudents/attendance/finance/payroll/classes/lms/users/branches/transport/meetings/reports/audit/cms/enquiries/account بالحساب المتاح: 16 واجهة بلا runtime error أو طلب API فاشل ظاهر. ساعد وجود سجلات حقيقية في الفحص، ولا يتضمن التقرير بياناتها.

الأولوية: FE-003 لغياب paging في meeting/payroll/history/candidate pickers؛ وUX-001 لتقرير 300 صف؛ وUX-004 لفقد حقول في الجوال؛ وUX-002 للبحث والفلاتر غير المحفوظة؛ وUX-005 لأن تنبيه late invoice ينقل إلى finance summary ثم tab ثم filter، بدلاً من deep link واحد. يعرض dashboard تنبيهات، لكن لا يوجد inbox موحد للأسرة والموظفين أو عرض لحالة delivery workflow. تنبيهات absent attendance/overdue/pending files ومهام إكمال onboarding ضمن النطاق إضافات مفيدة عند وجود البيانات؛ لا يُفترض أنها جميعاً بلا واجهة.

## 10. UX Review

الحالات الأساسية قابلة للتعلم؛ bulk attendance والنموذج المقسم للتسجيل وdrawer/dialog والأوامر المالية العكسية أنماط جيدة. تتركز العيوب في العمليات الحساسة والمعلومات التي تُعرض للمستخدم:

| الرحلة | العيب / Impact | Severity | التوصية / نتيجة متوقعة |
|---|---|---|---|
| Save riders | FE-001؛ الحفظ أثناء GET pending/error قد يمحو links | High | disable حتى تحميل أساس موثوق؛ confirm للتفريغ المقصود؛ لا PUT مع failure |
| اختيار الفرع | FE-002؛ class من الفرع السابق | High | validate class membership؛ العنوان وquery وeditor في نطاق واحد |
| تسجيل حضور طويل | FE-004؛ تفقد dirty marks عند selector/refetch | High | Save/Discard/Stay؛ يحافظ stay/reconnect على 10 marks |
| Save class/guardian | FE-009؛ فشل طلب ثانٍ بعد نجاح الأول | High potential | compound transaction أو توضيح partial success مع invalidate فوري |
| User/detail/back | UX-002؛ تكرار search/filter | Medium | URL filters/return context؛ Back يحافظ على الفلتر |
| خطأ بيانات | FE-006/007/008/011؛ empty/spinner أو field غير مربوط | High/Medium | حالات pending/error/empty/invalid منفصلة؛ Retry ورسالة حقل صحيحة |
| حذف/Cancel | UX-003/FE-012؛ حذف عرضي وبقاء draft ملغى | Medium | Confirm/Undo حسب السياسة؛ Cancel يعيد القيمة المحفوظة |

ترد النتيجة المتوقعة في معايير القبول داخل backlog؛ وليست قياساً لـ click time لدى مجموعة مستخدمين. اختبر النجاح والفشل وoffline وdouble-submit وسياق multisite ببيانات مصطنعة قبل تنفيذ إضافات UI واسعة.

## 11. Responsive Review

**44 حالة عرض مختبرة بلا overflow أفقي فعلي**: 20 عامة لـ home/en/visit/login عند 1440/1366/768/390/320؛ و24 داخلية لـ dashboard/students/attendance/finance/transport/reports عند 1366/768/390/320. تغطي هذه أحجام desktop وlaptop وtablet وmobile عبر browser automation؛ ولا تمثل أجهزة حقيقية أو تغطية لجميع modals.

وجدت أدوات القياس بعض honeypot/sr-only children خارج width، لكنها عناصر مخفية لا تسبب scroll؛ لذلك لم تُسجل كـ overflow bugs. المدخلات بارتفاع 44px، وشريط الجوال مع safe-area، وbottom sheet/max height أسس جيدة.

UX-004: يحذف DataTable أعمدة secondary من card view، فلا توجد وسيلة بديلة للوصول إلى guardian/status في بعض التقارير. أضف expanded details مع name/id/class/status/actions الأساسية، وإمكانية عرض جميع الحقول الثانوية. بقي فحص student wizard/financial modals/parent/long names/dark keyboard وWebKit ضمن QA-003؛ لا يُدّعى أنها كسرت layout.

## 12. Accessibility Review

المرجع [WCAG2.2 Understanding](https://www.w3.org/WAI/WCAG22/Understanding/)؛ الهدف AA، والفحص الآلي لـ 40 base states بلا violations لا يثبت الامتثال الكامل: 24 حالة عامة عند 1440/390 في light/dark، و16 حالة admin desktop. labels/aria-describedby/error alerts، وcaption/scope، وskip link، وRadix focus management، وعناصر close المسماة، ومدخلات 44px نقاط قوية.

| ID | السيناريو والدليل | Severity | المطلوب |
|---|---|---|---|
| A11Y-001 | أيقونة حساب parent على mobile بلا name؛ وأيقونة حذف مادة LMS بلا aria-label عند وجود subject rows؛ لم تظهر الحالات في baselines | High | name لكل link/button؛ أعِد axe بحساب parent على mobile وsubjects fixtures، مع قارئ شاشة |
| A11Y-002 | orange focus على white ≈ 2.59:1 وعلى cream ≈ 2.30؛ حد input ≈ 1.27؛ حساب tokens | Medium | indicator ضروري ≥ 3:1 على الخلفيات المستعملة؛ لا يُدّعى أن جميع النصوص منخفضة التباين |
| A11Y-003 | 6 عناصر role=radio، كلها tab stops، بلا roving/arrow؛ Tab+Space يعمل | Medium recommendation | Radix/native RadioGroup؛ محطة Tab واحدة، وأسهم وroving focus |

يلزم فحص يدوي بقارئ شاشة NVDA/VoiceOver، وkeyboard form validation، وdialog trap/return focus، وerror announcement، وzoom 200/400% وreflow وtouch-target spacing. أساس modal جيد، لكن لم تُختبر جميع financial/parent error states يدوياً. تُدرج هذه الفحوص في QA-003، ولا يوجد مبرر لشهادة AA حالياً.

## 13. Frontend Code Audit

App Router ومكونات ui وعقود Zod/API client وتقسيم server/client قرارات مناسبة. يقلل query caching وstaleTime/clear account وrefresh المشترك الازدواج؛ وتوجد RHF validation في النماذج، وتدعم اختبارات الأنواع جودة typing.

الديون المثبتة: عدم التحقق من class scope في FE-002؛ وتصنيف query errors كـ empty في FE-006؛ وdisabled query pending في FE-008؛ وmoney format دون valid date في FE-005؛ وعدم تطابق server errors مع form keys في FE-011؛ وCancel draft في FE-012؛ وquery invalidation في FE-013؛ وReact key غير فريد مبني على الاسم في FE-014؛ ودعم AbortSignal دون تمريره في FE-015. لا يُدّعى أن query keys تسمح باستبدال النتائج باستجابة قديمة، لأنها معزولة.

صفحات student wizard/finance/care والـ routers كبيرة، وتجمع state/render/commands؛ يقترح ARC-001 استخراج services/hooks/form adapters تدريجياً. لا يُعد كل prop drilling أو مكون طويل bug؛ وأصلح المشكلات الصغيرة قبل refactor. يركب PERF-002 كلاً من desktop rows وmobile cards معاً، مع إخفاء إحدى النسختين بـ CSS؛ أثر INP غير مقاس. لا يوجد انعدام لـ state architecture أوtype-safety؛ المطلوب تحسين اتساق الاستخدام.

## 14. Backend Code Audit

Express routers منظمة حسب المجالات، مع validation ومعالجة أخطاء موحدة وparameterized SQL، والتحقق من HTTP permissions ثم withTenant. تُحفظ أرقام المال بوحدات minor units، وتمنع بعض advisory locks حالات over-allocation. يجري audit داخل transaction؛ وتعمل validation وauthorization وRLS في أكثر من طبقة.

يجب نقل invariant المال إلى commands + DB، مع lock قبل قراءة current balance وحماية period key uniqueness. تسربت limits إلى totals في FIN-001؛ وترتيب cursor ناقص في FIN-005. يرث producer queue في BE-001 سياسة retry غير محدودة داخل HTTP؛ المطلوب producer fail-fast وdeadline ≤ 5sec، مع outbox/reconciliation. حالة manual delivery في BE-002 بلا توضيح كافٍ في dashboard؛ CLI activation/reset صالح، فلا يعني ذلك استحالة تفعيل الحساب.

حفظ class/guardian aggregate يستحق endpoint بحد transaction واحد، أو partial success واضحاً في FE-009. احتفظ بالـ modular monolith؛ SQL ليس سيئاً لكونه خارج ORM repository، لكن query/command extraction يسهل مراجعة المعادلات والصلاحيات. [ARCHITECTURE_REVIEW.md](<C:/Users/hossa/.codex/visualizations/2026/10/05/01a10ca2-b608-73f3-be66-2909752d867d/ARCHITECTURE_REVIEW.md>).

## 15. Database Audit

المخطط relational مناسب؛ يعالج FORCE RLS وorganization composite FKs العلاقات العابرة للمؤسسات. تحمي constraints وأرقام bigint والـ audit ledger أساس البيانات. توجد جداول مؤرخة لـ attendance/evaluations/behavior، وsearch normalization عربي، وفهارس ومخطط partitions، وآليات forward migrations/checksum/advisory lock. لم يُجرَ data-quality scan للقاعدة الحية أو قياس فعلي لـ duplicates/N+1/EXPLAIN.

**FIN-002:** invoice PK ليس unique دلالياً للرسم الشهري. المطلوب explicit billing_period/source + partial unique (org,student,fee_type,period) للرسوم الدورية، مع مراجعة duplicates التاريخية قبل migration. **FIN-003:** يتحقق credit + allocated ≤ original تحت invoice lock؛ لا تكتفِ بـ credit ≤ original. **DB-001:** تستخدم بعض المالية current_date العام مقابل organization-local day في aging؛ وحّد calendar على timezone المؤسسة، مع بقاء timestamps بصيغة UTC. **DB-002:** صلاحية app_user EXECUTE لدالة SECURITY DEFINER الخاصة بـ partition DDL أوسع من الحاجة؛ المطلوب dedicated maintenance role وallowlist وspan limits.

عند النمو إلى مليون سجل: aggregate totals SQL مستقل عن latest 200؛ وkeyset predicate يطابق ORDER BY tuple؛ ومراجعة read plans على organization/branch/status/date؛ وarchives/retention وpartition pruning ومراقبة default partitions. لا يبرر ذلك sharding قبل قياس load وquery plans. انظر [packages/db/migrations/0005_finance.sql](<E:/future-kid-main/future-kid-main/packages/db/migrations/0005_finance.sql:10>) و[packages/db/migrations/0001_extensions_and_helpers.sql](<E:/future-kid-main/future-kid-main/packages/db/migrations/0001_extensions_and_helpers.sql:170>).

## 16. APIs Audit

توجد مسارات حسب المجالات: /api/auth/students/classes/attendance/lms/finance/payroll/reports/portal/public/files/users؛ وDTO Zod مشترك، وصلاحيات ورموز أخطاء، وcursor في قوائم كثيرة. نجح تحقق GET private resources بإجابة 401 دون auth، وhealth/public بإجابة 200. public site cache مدته 30sec، وhealth من نوع no-store، وprivate financial downloads من نوع no-store، وخلايا Excel من نوع formula-safe.

| API / contract | النتيجة | التوصية |
|---|---|---|
| GET finance/student/statement | FIN-001؛ latest 200 تتحكم في totals | totals aggregate مستقلة، وrows cursor + count/truncated |
| GET finance/expenses | FIN-005؛ cursor(created,id) مقابل order(spent,created,id) | tuple cursor مطابق، و400 للمشوه |
| POST invoice generate | FIN-002؛ concurrent NOT EXISTS | period unique + ON CONFLICT، وعقود created/skipped واضحة |
| POST payment/expense/payout | FIN-004؛ لا idempotency | same key/same hash يعيد response نفسه؛ different hash يعيد 409 |
| user link reissue | BE-002؛ expiresAt فقط | delivery queued/emailed/manual + instruction وفق الصلاحية |
| class/guardian multiwrite | FE-009؛ requests منفصلة | aggregate command transaction أو partial status مفصل |
| transport PUT studentIds | FE-001؛ empty صالح | UI لا يبني list على GET failure؛ intent/version guard للتفريغ |
| meetings/payroll/candidates | FE-003؛ وجود API paging لا يكفي | كل UI يستعمل nextCursor/search picker؛ لا first 100 صامتة |

الحجوم والـ validation والـ methods الحالية مناسبة عموماً؛ لم يثبت SQLi أو خلل شامل في HTTP methods. داخل monorepo، عدم إصدار version خارجي للـ API ليس bug بحد ذاته؛ ثبّت contract tests، وعند external integration قدم عقد v1 وسياسة deprecation بدلاً من rename لكل endpoint للتجميل. لا تضف global API يلغي حدود الدور والنطاق من أجل بحث موحد.

## 17. Security Audit

**80/100؛ لا Critical exploit مثبت.** دفاع معماري جيد: Argon2id/TOTP/refresh rotation/CSRF Origin/permission/forced RLS/scope context/private files/AV sanitization/rate limits/audit. لا توجد secrets أو بيانات شخصية مدرجة، ولم تحاول المراجعة تغيير حقائق أو إتلاف بيانات أو تخمين credentials.

الأولوية لفجوة keyring rotation في SEC-001، وDB/Redis revocation recovery في SEC-002، واستثناءات البيانات من Docker context في SEC-004؛ ثم scrub للـ contract token في Sentry paths/breadcrumbs/spans ضمن SEC-003، وleast privilege في DB-002. DX-001 خطر في اختبارات المطور قبل DB tests، وPERF-001/BE-001 متعلقان بالإتاحة. في جانب XSS، يعرض CMS نص React ولا يحقن HTML؛ وSQL من نوع parameterized. لا يوجد proof لـ IDOR في API الحالية، ولا يعني ذلك اختبار كل combination للدور والفرع.

ظهر CSP unsafe-eval/ws على **dev** localhost مع HMR؛ لا يُسجل كثغرة production دون قياس production build. لم يُجرَ dependency CVE scan جديد أو تحقق من remote CI history؛ وجود audit/CodeQL/gitleaks لا يعني خلو dependencies من العيوب. اتبع [OWASP ASVS](https://owasp.org/www-project-application-security-verification-standard/) كـ checklist دفاعية، و[Session Management](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html) و[Key Management](https://cheatsheetseries.owasp.org/cheatsheets/Key_Management_Cheat_Sheet.html) و[File Upload](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html)؛ لم تُعد شهادة ASVS maturity. التقرير المتخصص [SECURITY_AUDIT.md](<C:/Users/hossa/.codex/visualizations/2026/10/05/01a10ca2-b608-73f3-be66-2909752d867d/SECURITY_AUDIT.md>).

## 18. Performance Audit

next/font/image والـ SSR للموقع والـ cursor lists وقلة مكتبات الرسم أسس جيدة. القياس الاستكشافي للصفحة الرئيسية **dev local/unthrottled/single sample**: LCP ≈ 604ms، وCLS 0، وTTFB ≈ 272ms، وJavaScript transferred ≈ 1,197,273 bytes. يتضمن القياس HMR/next-devtools، فلا يُعد production bundle أو CWV pass. **INP غير مقاس**؛ نتائج Lighthouse التاريخية ليست نتائج هذا التشغيل.

PERF-001: upload buffer بحجم 15MiB وgetBuffer وhash backlog دون aggregate admission limit؛ 100 طلب متوازٍ يعني ≥ 1.5GiB نظرياً قبل copies، وليس استهلاكاً مقاساً. يضاعف queue hang في BE-001 الاحتجاز. PERF-002: يعرض تقرير 5000 students كلاً من 5000 desktop rows و5000 mobile cards دون windowing؛ CSS hidden لا يلغي DOM. PERF-003: Providers/session في public routes، و25 refresh calls حظرها readonly browser؛ API بلا cookie يجيب 204، وهذا ليس auth bug.

قِس production قبل تغيير providers: 3 runs لكل من mobile/desktop، وتسجيل p75 field CWV عند توفر traffic؛ bounded DOM وcursor/summaries/async exports، وmemory budget/inflight limits مع 503/Retry-After للتشبع؛ ومراجعة SQL aggregate plans وPgBouncer pool واستقلال worker. يُحدد معيار قبول p95/error/CPU/RSS وفق حمل المؤسسة الحقيقي؛ لا تدّعِ دعم 10k/100k استناداً إلى المعمارية وحدها.

## 19. SEO Audit

توجد public titles/descriptions/h1/canonical/hreflang/OG/sitemap/robots وURLs، مع تمييز العربية والإنجليزية؛ عمل GET لـ robots/sitemap في العينة. يطبق SEO هنا على الموقع العام، دون JSON-LD أو فهرسة /app أو /portal. تظل صلاحية الدخول حد الأمان؛ ولا يوفر robots حماية للبيانات الخاصة.

SEO-001: يحول getPublicSite الفشل إلى null؛ ويتوقف إثبات وجود custom slug على CMS قبل fallback، فيصبح 404 عند الانقطاع. قد تعيد known pages تحذير محتوى بإجابة 200، ويسقط sitemap الروابط المخصصة. يدل الكود على هذا السلوك دون fault injection؛ لوحظ fallback مؤقت في عينة واحدة، ولا يثبت تعطل خدمة بعينها. الأفضل last-good server cache أو 503 مع Retry-After للخطأ المؤقت، و404 للسجل غير الموجود فقط.

SEO-002 توصية: EducationalOrganization/LocalBusiness JSON-LD ببيانات مؤسسة معتمدة وصورة OG/Twitter متوافقة؛ دون reviews/awards مختلقة أو بيانات طفل/صحة. محتوى برامج واضح حسب العمر، وتفاصيل زيارة وalt وصور معتمدة؛ production page speed وcrawl indexability يحتاجان إلى staging proof. SEO metadata الجيد لا يضمن ترتيباً في البحث.

## 20. QA & Testing Audit

| تحقق جديد | النتيجة | حد الدليل |
|---|---|---|
| TypeScript مع noEmit ودون ذاكرة incremental | نجاح 8 تطبيقات/حزم نشطة | لا يثبت صحة منطق المال أو الصلاحيات |
| ESLint دون fix أو cache | نجاح 8 تطبيقات/حزم | لم يُشغّل formatter ولم يتغير المصدر |
| اختبارات وحدة مستقلة | نجاح 32 اختبارًا: 21 في shared موزعة على 4 ملفات، و11 في files داخل ملف واحد | لا تعادل مجموعة الاختبارات الكاملة أو قياس التغطية |
| الموقع العام | 18 مسارًا؛ لا أخطاء تشغيل أو صور غير صالحة في العينة | استجابة 404 المقصودة وتحويل المسارات الخاصة إلى الدخول سلوك متوقع |
| واجهات موظفين مصادق عليها | 16 شاشة أساسية؛ لا طلبات API فاشلة أو أخطاء تشغيل ظاهرة | حساب الإدارة الحالي؛ لا يشمل كل دور أو نافذة أو شاشة تفاصيل |
| التجاوب مع أحجام الشاشة | 44 حالة عرض: 20 عامة و24 داخلية؛ لا تجاوز أفقي فعلي | عامة: 1440/1366/768/390/320؛ داخلية: 1366/768/390/320؛ لا يشمل كل حوار |
| axe 4.13 | 40 حالة أساسية بلا مخالفات: 24 عامة و16 إدارية | قواعد WCAG 2/2.1/2.2 A/AA الآلية فقط؛ لا يثبت توافق AA كاملًا |
| طلبات API للقراءة دون مصادقة | health live/ready: 200؛ students/users/dashboard: 401؛ الموقع العام: 200 | لم تُجرّب عمليات تعديل أو محاولات تجاوز نشطة على بيانات المؤسسة |



الجرد الساكن لملفات الاختبار: API: 20، وDB: 14، وshared: 4، وfiles: 1، وworker: 4، وlegacy: 5، وsetup: 1. توجد 5 ملفات Playwright تتضمن 22 تعريف اختبار. تشمل الاختبارات المصادقة وRLS وتجمع اتصالات المؤسسات والمالية والمرتبات والسباقات والملفات والبوابة ومصفوفة الصلاحيات. يشغّل CI خدمات PostgreSQL وRedis، وبناء الإنتاج لاختبارات E2E، ونسختين من API عبر Compose، ويجمع آثار التشغيل. عدم إعادة تشغيل المجموعة الكاملة أثناء AUDIT MODE لا يعني فشلها.

توضح DX-001 أن بعض مساعدات الاختبار تستخدم DATABASE_URL كبديل، وأن إعادة التهيئة تتضمن DROP دون حاجز فعلي يثبت أن القاعدة مخصصة للاختبار؛ يوجد تحقق من لاحقة اسم القاعدة في مسار E2E. لهذا لم نعد تشغيل الاختبارات الكاملة. وتوضح QA-003 أن Lighthouse يغطي 7 مسارات عامة أو مسارات حساب على سطح المكتب، بتشغيل واحد، وأن إعداد المتصفح يقتصر على Chromium/Edge. حد الأداء 85 يولّد تحذيرًا، بينما الإتاحة وأفضل الممارسات لهما حد قبول 95. لم تُستكمل مراجعة الحوارات والأدوار يدويًا أو القياس على WebKit. أما QA-004 فتشير إلى غياب إعداد فعلي لمزود تغطية الأسطر والفروع وحدود قبولها، وغياب اختبارات وحدة لمكونات الويب. العدد التاريخي 555 ونسبة الاكتمال الوظيفي 95% لا يمثلان تغطية الاختبارات.

ابدأ باختبار حاجز أمان قاعدة الاختبار قبل إنشاء أي اتصال، ثم اختبارات تمنع تكرار النتائج المثبتة في الحدود المالية والترقيم والتنسيق والتحميل والحفظ الجزئي. سجّل خط أساس للتغطية لكل حزمة وللفروع المنطقية الحرجة، وحدد الهدف بناءً على المخاطر. أضف بيانات وهمية للأدوار واختبارات للمتصفحات المختلفة وحالات لوحة المفاتيح الحرجة. راجع [.github/workflows/ci.yml](<E:/future-kid-main/future-kid-main/.github/workflows/ci.yml:15>) و[apps/web/playwright.config.ts](<E:/future-kid-main/future-kid-main/apps/web/playwright.config.ts:30>) و[apps/web/lighthouserc.cjs](<E:/future-kid-main/future-kid-main/apps/web/lighthouserc.cjs:10>).

## 21. Architecture Review

تتمثل قوة المعمارية في حدود الويب وAPI والعامل والبيانات، والعقود المشتركة، ومعاملات المؤسسة، وعزل أدوار قاعدة البيانات، وتدقيق العمليات. المخاطر محددة: منطق الأوامر والاستعلامات داخل routers؛ عمليات موزعة بين قاعدة البيانات وRedis والطابور والتخزين لا تشترك في معاملة ذرية وتحتاج مطابقة؛ وعدم اتساق الحفظ المتعدد ومفاتيح الاستعلام ومعالجة الأخطاء على العميل. توجد إمكانات إصدار مفتاح التشفير، لكنها غير موصولة بمسار التشغيل الحالي.

يرتبط الدين التقني بـ ARC-001، وبالتعليق القديم المشار إليه في DX-006. تبدأ زيادة السعة بتحسين الفهارس والتجميع وضبط ضغط الطوابير، ثم توسيع API والعامل الموجودين. لا تتوفر أدلة تبرر إعادة البناء إلى microservices أو منصة أحداث، أو استبدال PostgreSQL بـ MongoDB. التفاصيل وحدود الأدلة في [ARCHITECTURE_REVIEW.md](<C:/Users/hossa/.codex/visualizations/2026/10/05/01a10ca2-b608-73f3-be66-2909752d867d/ARCHITECTURE_REVIEW.md>).

## 22. Maintainability Assessment

**74/100**. إصدار pnpm مثبت، ومتطلب Node هو >=24، ويستخدم CI ملف القفل مع frozen install. تجمع packages/config إعدادات ESLint وTypeScript وPrettier، وتوجد .editorconfig وREADME وأدلة تشغيل وأوامر إعداد ومهاجرات واضحة. يختبر setup منع تدوير المفاتيح بالخطأ. احتوت نسخة العمل على تغييرات سابقة كثيرة؛ لم تُنسب إلى التدقيق ولم تُعكس أو تُحذف.

المصادر الحالية واضحة، لكن أسماء مجلدات legacy والتعليق القديم لخطة الانتقال في pnpm-workspace قد تربك المطور؛ تغطي DX-006 وLEG-001 هذه النقطة. أضف تنبيهًا واضحًا واستبعد legacy من مسار العمل الافتراضي. وتقترح ARC-001 استخراج وحدات محدودة من ملفات المالية والطلاب ومعالج إنشاء الطالب، مع توحيد مفاتيح الاستعلام وأخطاء النماذج المالية وسلوك الإلغاء. يساعد ذلك في مراجعة التغييرات؛ عدد الأسطر مؤشر للمراجعة، ولا يكفي وحده لتبرير إعادة البناء.

يُقاس التحسن بوجود مسار واحد لمنطق كل أمر، والحفاظ على العقود وRLS، واختبارات قبول تمنع تكرار العيوب، ودليل إعداد موحد للمطور الجديد، وتغييرات تركز كل منها على موضوع واحد. تثبيت GitHub Actions على SHA محدد توصية لتحسين أمن سلسلة التوريد بأولوية P3، مع Dependabot؛ ليست نتيجة استغلال مثبت.

## 23. Scalability Assessment

**68/100؛ السعة غير مثبتة بالقياس.** عدد المستخدمين المسجلين يختلف عن عدد المستخدمين المتزامنين فعليًا. تسمح PostgreSQL وPgBouncer والنسخ المتعددة وBullMQ وتقسيم الجداول بتوسع تدريجي. وقد تحد التقارير والتصدير وعدد عناصر DOM والرفع ونطاق تحديث البيانات وترقيم قوائم المرشحين من السعة قبل استهلاك CPU.

| السيناريو | المخاطر الحالية | المطلوب لإثبات السعة |
|---|---|---|
| 10,000 مستخدم | ذروة الدخول وطابور تجزئة كلمات المرور، واستعلامات النطاق، وحدود 100 مرشح و300 سجل حضور | خطة تجريبية لـ 20/50/100 مستخدم متزامن حسب الاستخدام؛ قياس p95 والأخطاء وRSS والاتصالات وانتظار الطوابير؛ بيانات وهمية تختبر الحدود |
| 100,000 مستخدم | استعلامات الفروع والتقارير وحجم الملفات وسقف تصدير 20 ألف صف؛ العدد لا يعني تزامن الجميع | حمل متزايد واختبار ضغط وتعافٍ على staging؛ مراجعة EXPLAIN وفهارس البحث؛ حدود لحجم الوظائف وميزانية الاتصالات |
| 1,000,000+ سجل | إجماليات مقيدة خطأً بأحدث 200 سجل، وDOM بحجم 5000×2، وترقيم keyset، والقسم الافتراضي وسياسة الاحتفاظ | تجميع صحيح وترقيم كامل؛ مراجعة خطط الاستعلام واستبعاد أقسام الجداول؛ تصدير خلفي ببيانات وهمية من 100 ألف صف؛ صيانة وأرشفة وتجربة استعادة |

اتفق مع المؤسسة على SLO وRPO وRTO وتوزيع رحلات المستخدمين، ثم اختبر البداية الباردة والتشغيل المستقر والذروة والانقطاع والتعافي. يحتاج إعلان سعة 100 ألف مستخدم أو جاهزية التعامل مع مليون سجل إلى بيئة ممثلة وحمل فعلي. السعة الحالية غير محسومة؛ تقدم OPS-001/005 بوابات لإثباتها، وتحدد PERF-001/002 حدود الذاكرة وDOM المطلوب تحسينها.

## 24. Comparison With Global Platforms

أقرب ثلاثة منتجات إلى نطاق إدارة الحضانة ومتابعة الأسرة هي **brightwheel وFamly وProcare**. راجعنا مصادرها الرسمية في 5–6 أكتوبر 2026، وقد تختلف إتاحة الخصائص حسب الخطة والبلد. لم ندخل إلى منتجات المنافسين أو نقس سهولة واجهاتها أو أداءها أو أمنها أو توافقها الفعلي مع WCAG. يقارن الجدول أدناه سير العمل الموثق، وتبقى الجوانب غير المقاسة مجهولة.

| المحور | Future Kid: ما يؤكده الكود | brightwheel: الموثق رسمياً | Famly: الموثق رسمياً | Procare: الموثق رسمياً | الفجوة أو القرار المطلوب |
|---|---|---|---|---|---|
| **1. UI و UX والتنقل** | موقع ثنائي اللغة، شاشات عربية RTL ، تنقل حسب صلاحيات الدور، قوائم هاتف مختصرة، وبوابة تبدأ بأطفال الأسرة | أدلة منفصلة للويب والهاتف وأجهزة الغرفة وسير عمل المعلمة. [دليل المعلمة](https://help.mybrightwheel.com/en/articles/6236909-teacher-training-overview) | سياقات تشغيل وتواصل وفواتير داخل التطبيق. [نطاق المنتج](https://www.famly.co/us/us-solutions/customizable-childcare-software) | إدارة المركز وبوابات الأسرة ضمن المنتج. [إدارة الحضانات](https://www.procaresoftware.com/solutions/child-care-centers/) | التوطين العربي ميزة فعلية. لا نحكم بأن واجهة منافس أسهل دون تجربة؛ قِس إنجاز تسجيل طفل وتسجيل حضور والوصول لتقرير لدى أدوار حقيقية |
| **2. الإدارة و Dashboard و Analytics** | فروع وفصول، KPI ، اتجاه حضور، مالية ومرتبات، وتنبيهات عن حضور غير مسجل وفواتير متأخرة | تقارير عبر الفروع، وجدولة موظفين ونسب إشراف للغرف. [التقارير](https://help.mybrightwheel.com/en/collections/1888162-reporting)، [الجدولة](https://mybrightwheel.com/childcare-staff-scheduling-software/) | نسب إشراف، عمليات تسجيل دخول، فوترة وتوقع مالي. [نطاق المنتج](https://www.famly.co/us/us-solutions/customizable-childcare-software) | سجلات عائلات وحضور ومالية وتشغيل مركز. [إدارة الحضانات](https://www.procaresoftware.com/solutions/child-care-centers/) | إضافة إشغال اليوم ومهام المتابعة حسب الدور؛ عدد المسجلين في الفصل لا يساوي عدد الموجودين الآن |
| **3. تجربة المعلمة** | حضور جماعي، ملاحظات سلوك، تقييم شهري بمعايير، وإدارة دروس | تسجيل أنشطة يومية وملاحظات مرتبطة بمعايير التعلم المبكر. [دليل المعلمة](https://help.mybrightwheel.com/en/articles/6236909-teacher-training-overview) | ملاحظات آنية بصور ومجالات تعلم، تقييمات وخطوات تالية. [Learning journals](https://www.famly.co/platform/child-development/online-learning-journals) | مشاركة مراحل النمو والأنشطة وربطها بمعايير تعلم. [Parent engagement](https://www.procaresoftware.com/parent-engagement-quiz/) | journal سريع مناسب للعمر أعلى قيمة من إضافة اختبارات رسمية لمجرد وجود وحدة LMS |
| **4. تجربة ولي الأمر والطفل** | قراءة الحضور والتقييمات والسلوك والمنهج والاجتماعات؛ التعديل عبر الإدارة؛ لا رسوم في البوابة بقرار ADR-038 | تقارير يومية وصور وأنشطة مع فوترة للأسر. [الخصائص](https://mybrightwheel.com/features/)، [الفوترة](https://mybrightwheel.com/features/billing) | رسائل، ملاحظات الأسرة، وفواتير حسب صفة المستلم. [التواصل](https://help.famly.co/en/collections/18529668-communication)، [دليل فواتير الأهل](https://help.famly.co/en/articles/4912438-parents-invoices-for-your-child-s-fees) | تواصل وصور ومراحل نمو ودفع من الهاتف. [Parent engagement](https://www.procaresoftware.com/parent-engagement-quiz/)، [المدفوعات](https://www.procaresoftware.com/capabilities/payment-processing/) | التواصل وسياق يوم الطفل أهم فجوة. عرض الرسوم قرار اختياري يحتاج payer authorization ؛ لا يفتح تلقائياً لكل guardian |
| **5. التقارير والبحث** | بحث بالأسماء العربية والهاتف، تقارير طلاب وحضور ومالية، Excel ، وسقف 20 ألف صف للتصدير المباشر | تقارير مخصصة، متعددة الفروع، حضور ونسب إشراف وصحة وتعلم. [مركز التقارير](https://help.mybrightwheel.com/en/collections/1888162-reporting) | تقارير تقدم الطفل والتقييمات. [Learning journals](https://www.famly.co/platform/child-development/online-learning-journals) | تقارير تشغيلية ومالية ضمن إدارة المركز. [إدارة الحضانات](https://www.procaresoftware.com/solutions/child-care-centers/) | حفظ المرشحات، روابط تقارير بتاريخ محدد، ثم exports غير متزامنة عند الحاجة. البحث الشامل داخل منتجات المنافسين غير متحقق هنا |
| **6. التواصل والإشعارات** | بريد روابط تفعيل وإعادة كلمة مرور فقط، وتنبيهات داخل Dashboard ؛ لا inbox للأهل أو newsfeed | تدريب موثق على مراسلة الأهل والموظفين. [دليل المعلمة](https://help.mybrightwheel.com/en/articles/6236909-teacher-training-overview) | inbox ورسائل خاصة و newsfeed وترجمة وتقويم. [مركز التواصل](https://help.famly.co/en/collections/18529668-communication) | مشاركة الصور والأحداث والنشرات مع الأسرة. [Parent engagement](https://www.procaresoftware.com/parent-engagement-quiz/) | محادثات مرتبطة بالطفل وصلاحيات الأسرة والفصل، ثم تفضيلات إشعار وحالة قراءة؛ وجود queue حالية لا يعني وجود تنبيهات تعليمية |
| **7. الفوترة والمدفوعات والأتمتة** | ledger ، فواتير، تسجيل نقد/بطاقة/تحويل، allocations و reversals ؛ لا دليل gateway للدفع عبر الإنترنت | خطط فوترة وفواتير آلية ودافعون متعددون وتقارير دفع. [الفوترة](https://mybrightwheel.com/features/billing) | فوترة آلية و batch billing ووصول الدافع. [نطاق المنتج](https://www.famly.co/us/us-solutions/customizable-childcare-software)، [الفواتير](https://help.famly.co/en/articles/4912438-parents-invoices-for-your-child-s-fees) | recurring payments ، دفع من الهاتف، statements و receipts. [Payment processing](https://www.procaresoftware.com/capabilities/payment-processing/) | احتفظ بالبنية المالية الحالية. افصل reminders وتوليد الفواتير عن gateway محلية ومطابقة التحويلات؛ اختيار card في نموذج ليس معالجة بطاقة |
| **8. المنهج وتوثيق النمو** | subjects و PDF و video URL و quiz URL وواجب، تقييم شهري 0–5 وملاحظات سلوك | ملاحظات مرتبطة بمعايير تعلم مبكر. [دليل المعلمة](https://help.mybrightwheel.com/en/articles/6236909-teacher-training-overview) | learning areas و assessments و next steps وملاحظات الأسرة. [Learning journals](https://www.famly.co/platform/child-development/online-learning-journals) | milestones وأنشطة مرتبطة بمعايير محلية أو Montessori. [Parent engagement](https://www.procaresoftware.com/parent-engagement-quiz/) | ملاحظة غنية مرتبطة بهدف تعلم وخطوة تالية ومراجعة معلمة؛ لا تشخيص آلي ولا ترتيب تنافسي للأطفال |
| **9. Accessibility** | أسس مشتركة و Radix ، labels و RTL ؛ 40 فحص axe عام وداخلي بلا مخالفات في الحالات الأساسية؛ مراجعة AA اليدوية وبوابة ولي الأمر وحالات النوافذ غير مكتملة | تصريح رسمي **بالتوافق الجزئي مع WCAG 2.1 AA**، وليس شهادة WCAG 2.2 AA كاملة. [Security FAQs](https://help.mybrightwheel.com/en/articles/6363539-brightwheel-security-faqs) | لم نجد إثباتاً مناسباً لـ WCAG 2.2 AA في المصادر المراجعة | لم نجد إثباتاً مناسباً لـ WCAG 2.2 AA في المصادر المراجعة | Unknown لا يعني failure. اختبر keyboard و focus و screen reader و errors في الشاشات الحساسة؛ المنافس ليس بديلاً عن فحص المنتج |
| **10. الهاتف والأجهزة** | responsive web ؛ Playwright يحدد Chromium/Edge و Pixel 7 ؛ لا تنفيذ native app أو offline sync مثبت | web/mobile وأجهزة غرفة و kiosk. [دليل المعلمة](https://help.mybrightwheel.com/en/articles/6236909-teacher-training-overview) | فواتير و balance داخل تطبيق الأهل. [دليل الفواتير](https://help.famly.co/en/articles/4912438-parents-invoices-for-your-child-s-fees) | تطبيق للأسرة ومدفوعات هاتف. [Parent engagement](https://www.procaresoftware.com/parent-engagement-quiz/)، [المدفوعات](https://www.procaresoftware.com/capabilities/payment-processing/) | اختبر Safari/WebKit والهاتف والتابلت للمهام الأساسية أولاً. native app و offline ليستا شرط إطلاق تلقائياً |
| **11. الأداء والتوسع** | PgBouncer و API replicas و queues و partitions ؛ لا قياس حمل جديد يثبت 100k مستخدم أو 1M سجل | وظائف متعددة الفروع موثقة. [التقارير](https://help.mybrightwheel.com/en/collections/1888162-reporting) | نطاق إدارة وتشغيل عبر المنتج موثق. [نطاق المنتج](https://www.famly.co/us/us-solutions/customizable-childcare-software) | نطاق مؤسسات ومراكز متعدد الأحجام موثق. [إدارة الحضانات](https://www.procaresoftware.com/solutions/child-care-centers/) | أداء المنافسين ومعمارياتهم الداخلية **غير مقاسة**. حدد active concurrency وحجم البيانات و p95/errors/resources قبل ضمان السعة |
| **12. مفاهيم الأمن والخصوصية** | صلاحيات API ، forced RLS ، refresh cookie و access token في الذاكرة، TOTP للإدارة، ملفات خاصة وتشفير حقول حساسة؛ التشغيل الإنتاجي يحتاج تحقق | توثيق MFA والتشفير ومعالج دفع؛ يوضح أن brightwheel لا يحمل SOC2 وأن شهادات AWS لا تغطي التطبيق. [Security FAQs](https://help.mybrightwheel.com/en/articles/6363539-brightwheel-security-faqs) | توثيق permissions و 2FA و auto logout وإمكان staff SSO. [Security best practices](https://help.famly.co/en/articles/12429211-famly-security-best-practices) | معالجة دفع مدمجة موثقة؛ تفاصيل app security architecture غير متحققة في نطاق البحث. [Payment processing](https://www.procaresoftware.com/capabilities/payment-processing/) | لا comparative pentest أو تصنيف «الأكثر أماناً». راجع recovery و access lifecycle و monitoring و private storage واقعياً؛ شهادة المنافس لا تنقل امتثالاً لمشروعنا |

توجد المصادر الرسمية بجوار كل ادعاء، والتفصيل في [GLOBAL_BENCHMARK.md](<C:/Users/hossa/.codex/visualizations/2026/10/05/01a10ca2-b608-73f3-be66-2909752d867d/GLOBAL_BENCHMARK.md>). أعداد مستخدمي المنافسين أو شهادات AWS لا تثبت امتثال تطبيقاتهم أو سعة منصتنا. لم نتحقق من توافق Famly وProcare مع WCAG في المصادر المراجعة. توثيق ACH أو الفوترة الأمريكية لا يكفي لاختيار بوابة دفع مصرية.

## 25. Product Gap Analysis

تتميز المنصة بالتوطين العربي وRTL، ودعم لغتين، ونموذج بيانات الطفل وولي الأمر والفصل والفرع، ودفتر الحسابات وإدارة الموظفين. أكبر فجوة منتج هي رحلة الأسرة والمعلمة: لا توجد محادثات مع حالة قراءة وتفضيلات إشعار، أو يوميات تعلم ورعاية تجمع الملاحظات اليومية. يقتصر بريد الحسابات على إجراءات الحساب، ولا تمثل تنبيهات لوحة الإدارة مركز إشعارات لولي الأمر.

يتضمن attendanceDTO وقتَي الدخول والخروج، لكن الواجهة ترسل الحالة والملاحظة. تسجل صلاحيات الاستلام قائمة المفوضين، دون سير عمل يسجل من سلّم الطفل ومن استلمه ووقت الحدث. لا تحسب سعة الفصل عدد الأطفال والمعلمات الموجودين فعليًا. وحالات الاستفسار new/contacted/closed لا تغطي مسار قبول وقائمة انتظار. التقارير محددة، وللتصدير المباشر سقف 20 ألف صف. هذه فجوات تشغيلية وتعليمية مرتبطة بالحضانة؛ لا يستدعي نطاقها إضافة اختبارات أو درجات جامعية.

**رسوم الأهل:** يحجبها ADR-038 عمدًا لحماية الخصوصية. تبقى PROD-004 مغلقة افتراضيًا، وتحتاج قرار منتج جديدًا وصلاحية منفصلة للدافع واختبارات عزل قبل التنفيذ؛ لا تُفتح المالية تلقائيًا لكل ولي أمر. تُرتب الميزات حسب سياسة المؤسسة وعمر الأطفال وعبء التواصل الفعلي.

## 26. Missing Features

### Must Have — شروط الإطلاق الفعلي

| المقترح | القيمة للمؤسسة | نطاق التنفيذ ومعيار القبول |
|---|---|---|
| إثبات خدمات الإنتاج والتعافي | منع فقد الصور والملفات أو تعذر تفعيل الحسابات رغم عمل الموقع محلياً | بيئة staging مع HTTPS وتخزين خاص دائم، وبريد فعلي أو تسليم يدوي موثق. تجربة استعادة قاعدة البيانات ومفتاح التشفير وملفات التخزين، مع تسجيل RTO/RPO وتنبيهات التشغيل. يقر [دليل النشر](E:/future-kid-main/future-kid-main/docs/runbooks/deploy.md:102) بأن readiness لا تثبت هذه الجوانب |

هذه الشروط لا تعني تنفيذ تغييرات أثناء AUDIT MODE. يعتمد اختيار أسلوب الاستلام الرقمي على إجراءات المؤسسة؛ يمكن أن يبدأ بتسجيل الموظف قبل إضافة كشك أو تطبيق مستقل.

### Should Have — أثر واضح على الإدارة والمعلمة والأسرة

| Feature | القيمة | النطاق والأولوية المقترحة |
|---|---|---|
| تسجيل الدخول والخروج والاستلام عند اعتماد استلام رقمي | معرفة وقت وجود الطفل ومن استلمه؛ تقليل غموض المسؤولية اليومية | صلاحية مستلم نافذة، وقت وفاعل وتدقيق، منع تكرار الحدث، استثناء بسبب مسجل، وعرض للأسرة ضمن نطاقها؛ P2/L. هذه إضافة منتج مشروطة بسياسة المؤسسة، وليست خللاً أمنياً مؤكداً. [brightwheel](https://help.mybrightwheel.com/en/articles/6236909-teacher-training-overview)، [Procare](https://www.procaresoftware.com/parent-engagement-quiz/) |
| تواصل مرتبط بالطفل وإشعارات قابلة للتحكم | تقليل المتابعة المتناثرة خارج النظام وإيصال الدروس والاجتماعات وطلبات المتابعة | صلاحيات حسب الأسرة والفصل والفرع، حالة قراءة، تفضيلات قنوات، إعادة محاولة وسياسة احتفاظ؛ P2/L |
| رعاية يومية وسجل تعلم مناسب للعمر | الأسرة تفهم يوم الطفل؛ المعلمة تحفظ ملاحظة وخطوة تعليمية قابلة للمراجعة | أنواع السجلات المطلوبة حسب العمر فقط؛ مسودة ومراجعة ونشر؛ موافقة وسائط؛ حوادث بصلاحيات مستقلة؛ P2/L |
| إشغال حي ونسب إشراف وجدول نوبات | إدارة توزيع الموظفين والغرف وفق الموجودين فعلياً | حضور الموظف والطفل وأحداث نقل الغرفة؛ قواعد محلية قابلة للتهيئة، دون ادعاء امتثال قانوني عام؛ P2/L |
| كشف رسوم وتنبيهات استحقاق اختيارية للدافع | تقليل استفسارات الرسوم والاتصالات اليدوية | يبقى سلوك ADR-038 الافتراضي؛ قرار إتاحة وصلاحيات منفصلة للدافع؛ لا تعرض بيانات الهوية أو الصحة معها؛ P2/M |
| قائمة انتظار ومسار قبول | تحويل طلب الزيارة إلى طلب التحاق وعرض مقعد ثم تسجيل، مع حفظ سياق المتابعة | حالات وأسباب ومسؤول متابعة وتوقع سعة؛ P2/M |
| حفظ مرشحات التقارير وتصدير غير متزامن | تقارير قابلة لإعادة الاستخدام دون تجميد API عند حجم كبير | مرشحات محفوظة، حالة مهمة، تنزيل موقّع، انتهاء صلاحية وسجل عمليات؛ P2/M |

### Nice To Have — بعد إثبات الحاجة

| Feature | القيمة | الحدود |
|---|---|---|
| طلب تعديل بيانات من ولي الأمر | تقليل مكالمات التصحيح وعبء الإدارة | طلب مسودة ثم موافقة موظف؛ لا تعديل تلقائي للحضانة القانونية أو الصلاحيات؛ P3/M |
| مستندات وموافقات بإصدار وتوقيع | تقليل الطباعة وإعادة إدخال الاستمارات | إصدارات النماذج وصفة الموقّع وإتاحة النسخة وسجل عمليات؛ قبول التوقيع يتوقف على سياسة المؤسسة؛ P3/M |
| بحث سياقي ومساعدة أثناء العمل | تقليل وقت العثور على الطفل أو الفصل أو التقرير | نتائج حسب الدور، إجراءات حديثة وتعليمات خطأ مفيدة؛ P3/M |

### Future / Advanced — مرتبط بالحجم والتكلفة

| Feature | القيمة | شروط البدء |
|---|---|---|
| بوابة دفع مصرية ومطابقة التحصيل | تقليل إدخال المدفوعات ووقت المطابقة | مزود مناسب، تحقق webhook ، منع تنفيذ الدفع مرتين، مطابقة، رد مبالغ ومراقبة؛ P3/XL |
| تسجيل دون اتصال أو PWA/تطبيق مستقل | استمرار المهام عند ضعف الاتصال وتحسين استخدام الكاميرا والتنبيهات | إثبات الحاجة أولاً؛ حل تعارض التزامن، خصوصية الجهاز، انتهاء البيانات المحفوظة محلياً وحدود الاستلام؛ P3/XL |
| توقع إشغال وتخطيط موارد | متابعة قائمة الانتظار وتوزيع الموظفين مسبقاً | بيانات نظيفة للجداول والحضور والقبول، وقواعد أساسية للمقارنة؛ القرار النهائي للمدير؛ P3/L |

**حجم الجهد:** S صغير، M متوسط، L كبير، XL متعدد المراحل. الأولويات هنا لترتيب العمل، وليست تصنيفاً لثغرات أمنية.

تتضمن التذاكر PROD-001..005 في قائمة العمل معايير قبول للتوصيات. الاستلام الرقمي إضافة منتج بأولوية P2، ويتوقف اعتماده على سياسة المؤسسة؛ إذا اختير، تصبح سلامة إجراءاته شرطًا لإطلاقه. إثبات التخزين ومزود التسليم والاستعادة بوابات تشغيل حالية. يبدأ العمل دون اتصال أو التطبيق المستقل بعد إثبات حاجة الأجهزة والاتصال والمهام.

## 27. AI Opportunities

لم يثبت وجود وظائف AI منفذة في المنتج الحالي. يتضمن الجدول توصيات مرتبطة بالبيانات والعمليات المتاحة أو المقترحة، ولا يبرر إرسال ملفات الأطفال إلى مساعد عام.

| Use Case | المستخدم | Benefit | Complexity | Priority | معايير القبول وحدود الخصوصية |
|---|---|---|---|---|---|
| مسودة تقرير شهري من معايير التقييم والملاحظات المراجعة | المعلمة والمديرة | تقليل وقت الكتابة المتكررة | M | P3 بعد سجل التعلم | دليل لكل جملة؛ مراجعة بشرية قبل النشر؛ لا إضافة وقائع غير مسجلة أو استنتاج تشخيص؛ قياس الوقت ومعدل التصحيح |
| ترجمة وصياغة رسالة | الموظف المخوّل | وضوح العربية والإنجليزية للأهل | S/M | P3 بعد التواصل | الأصل محفوظ؛ موافقة قبل النشر؛ تقليل بيانات الهوية والصحة؛ اختبار جودة العربية والأسماء |
| اقتراح نشاط عمري من مكتبة معتمدة | المعلمة | تحويل مجال تعلم إلى خطوة تالية | M | P3 | مصادر مراجعة؛ عمر وإشراف ومواد مناسبة؛ لا تشخيص أو تصنيف تأخر نمو |
| سؤال بلغة طبيعية عن مقاييس الحضور والمالية | مدير الفرع أو المحاسب | وصول أسرع إلى مؤشرات مجمعة مسموحة | L | P3 | واجهات تقارير محددة فقط؛ لا تنفيذ SQL مولد؛ تطابق الأرقام مع الحساب الحالي؛ صلاحيات قبل استرجاع البيانات |
| تلخيص وتصنيف طلب تواصل | مدير الموقع | ترتيب طلبات المتابعة | S/M | P3 | مراجعة بشرية؛ أقل قدر من بيانات الاتصال؛ عرض النص الأصلي؛ لا رد أو إرسال رسالة آلي بلا صلاحية واضحة |
| إشارات متابعة تكرار الغياب | مدير الفرع | اكتشاف حالة تحتاج اتصالاً بالأسرة | S للقواعد؛ M/L للنموذج | P2 للقواعد ثم P3 للنموذج | ابدأ بقاعدة واضحة قبل ML ؛ سبب ظاهر وقابل للتصحيح؛ لا عقاب أو تشخيص آلي |

**ضوابط مشتركة:** طبّق نطاق المؤسسة والفرع والفصل قبل استرجاع البيانات؛ لا تخلط أسرتين في سياق واحد. استبعد الصحة والهوية والحضانة القانونية والصور من الطلبات الخارجية العامة. أي استثناء يحتاج حالة محددة واعتماداً واضحاً. اتفق على احتفاظ البيانات ومعالجة المزود، ولا تستخدم بيانات الأطفال لتدريب النماذج. لا تنفذ تغييرات آلية في الصلاحيات أو الحسابات المالية. تقاس الفائدة بوقت المهمة ودقة المخرجات ومعدل قبولها بعد المراجعة، لا بمجرد وجود chatbot.

أولوية AI-001 في قائمة العمل الموحدة هي P3، بعد PROD-003 واعتماد المراجعة البشرية وسياسة الخصوصية ومعالجة المزود. تبقى الفائدة مفترضة حتى قياس تجربة محدودة. ابدأ بقواعد واضحة لمتابعة الحضور؛ لا تشخيص أو تقييم آلي للأطفال أو اعتماد آلي للعمليات المالية. قِس وقت الكتابة ودقة عينة من 100 تقرير.

## 28. Top 10 Critical Issues

يقصد عنوان هذا القسم أعلى عشر أولويات للمراجعة. شدة هذه النتائج هي High، ولم يثبت استغلال بدرجة Critical. يوضح القسم 30 حالة كل نتيجة، سواء كانت Confirmed أو Potential، ومعيار قبول إصلاحها.

| الترتيب | ID | لماذا يبدأ الفريق بها | Severity / Priority / Effort |
|---:|---|---|---|
| 1 | DX-001 | حاجز أمان للمطور: إعداد غير مخصص للاختبار يمكن أن يوجه DROP/reset أو كتابة الاختبارات إلى قاعدة حقيقية. لم يحدث حذف في التدقيق. | High / P0 / S |
| 2 | FE-001 | الحفظ عند بطء GET أو فشله قد يفرغ قائمة ركاب الحافلة؛ نمط الواجهة وقبول PUT الفارغ مثبتان. | High / P1 / S |
| 3 | FIN-002 | غياب قيد فريد لفترة الفوترة يسمح بتكرار الفاتورة بطلبين متزامنين؛ لم نختبر السباق فعليًا. | High / P1 / M |
| 4 | FIN-003 | القفل لا يعيد فحص تخصيصات الدفع عند credit note؛ قد يصبح مبلغ الفوترة أقل من المبلغ المدفوع في السباق الموضح. | High / P1 / M |
| 5 | FIN-001 | إجمالي كشف الطفل يصبح جزئيًا بعد 200 سجل؛ يجب أن يشمل الإجمالي كامل التاريخ، بصرف النظر عن سقف العرض. | High / P1 / M |
| 6 | FIN-004 | إعادة محاولة POST مالي بعد commit قد تكرر القيد؛ قفل الرصيد لا يمنع إعادة تنفيذ الأمر نفسه. | High / P1 / M |
| 7 | SEC-004 | يسمح سياق البناء لـ Docker COPY بنقل ملفات خاصة غير مستبعدة إلى builder/cache؛ لا يمنعها gitignore. | High / P1 / S |
| 8 | SEC-001 | استبدال مفتاح البيئة دون keyring يفقد قراءة البيانات المشفرة سابقًا؛ مكتبة إصدارات المفاتيح موجودة لكنها غير موصولة. | High / P1 / M |
| 9 | SEC-002 | إلغاء الجلسة في DB وعلامته في Redis غير ذريين؛ فقد العلامة بعد التعافي قد يعيد قبول JWT حتى انتهاء TTL. | High / P1 / M |
| 10 | FE-002 | اختيار الفرع B مع بقاء الفصل A يجعل عرض الحضور والمنهج أو حفظهما في نطاق يختلف عما يقصده المستخدم. | High / P1 / S |

## 29. Top 20 Quick Wins

الترتيب تقريبي وفق الأثر مقسومًا على تكلفة الجهد. يتدرج الأثر من 1 للأثر المنخفض إلى 5 للمال أو البيانات أو التشغيل الحساس. أوزان الجهد: XS=1 وS=2 وM=4 وL=8 وXL=16. يظل حاجز P0 وترتيب الإطلاق مقدمين على هذه النسبة؛ قد تتقدم مهمة XS هنا على مهمة مالية M رغم أن المالية أعلى أولوية. البنود العشرون مقدرة بـ XS/S؛ منع النقر المتكرر في FE-010 سريع، بينما منع تكرار الأمر على الخادم في FIN-004 عمل منفصل بجهد M.

| Rank | ID | التنفيذ المباشر | Impact1–5 | Effort / cost | Impact÷cost |
|---:|---|---|---:|---|---:|
| 1 | A11Y-001 | إضافة accessible name لرابط حساب الأسرة وزر حذف المادة، ثم فحص DOM للحالتين. | 4 | XS / 1 | 4.00 |
| 2 | FE-007 | عرض error وRetry عند فشل الدرس بدل Spinner الدائم، مع تمييز404. | 3 | XS / 1 | 3.00 |
| 3 | FE-001 | تعطيل Save حتى نجاح GET وتهيئة المسودة منه؛ تأكيد تفريغ حافلة لها ركاب. optimistic version يمكن لاحقًا. | 5 | S / 2 | 2.50 |
| 4 | DX-001 | guard موحد يرفض target غير disposable قبل إنشاء أي connection؛ إزالة fallback إلى DATABASE_URL في الاختبارات. | 5 | S / 2 | 2.50 |
| 5 | SEC-004 | إضافة استثناءات .data وe2e/.auth وbackups/dumps وtest artifacts إلى .dockerignore والتحقق بmarkers وهمية. | 5 | S / 2 | 2.50 |
| 6 | FIN-005 | تضمين spentOn في cursor/predicate مع createdAt/id وإعادة traversal fixture؛ اختيار index وفق EXPLAIN عمل لاحق عند الحاجة. | 5 | S / 2 | 2.50 |
| 7 | FE-005 | فحص صلاحية month قبل formatter، ورسالة حقل وتعطيل إصدار الفاتورة إذا كان الشهر فارغًا. | 4 | S / 2 | 2.00 |
| 8 | FE-002 | reset/validate classId عند تبديل branch؛ منع أي request أو Save بنطاق الفصل السابق. | 4 | S / 2 | 2.00 |
| 9 | FE-006 | QueryState في queries المتأثرة؛ منع إنشاء staff editor إذا فشل تحميل saved attendance؛ Retry. | 4 | S / 2 | 2.00 |
| 10 | FE-010 | تعطيل أزرار bonus/payout أثناء pending ومنع double-click؛ حماية retry بالخادم مهمة FIN-004 المستقلة بجهدM. | 4 | S / 2 | 2.00 |
| 11 | BE-001 | producer bounded retries/deadline≤5s مع نتيجة failure قابلة للاسترداد؛ تحقق سياق compensation. outbox كامل لاحق إذا احتاجه التصميم. | 4 | S / 2 | 2.00 |
| 12 | FE-008 | required/range validation قبل QueryState؛ عرض inline error وتعطيل export إذا from>to أو أحد الطرفين فارغ. | 3 | S / 2 | 1.50 |
| 13 | FE-012 | إرجاع draft إلى saved values عند Cancel وإعادة الفتح؛ عدم حفظ قيمة يعتقد المستخدم أنه ألغاها. | 3 | S / 2 | 1.50 |
| 14 | FE-013 | invalidate مفاتيح dashboard/finance summary/student بعد mutations المعنية؛ query-key registry الكبير ليس prerequisite. | 3 | S / 2 | 1.50 |
| 15 | UX-003 | Confirm أوUndo مناسب لحذف lesson/behavior/pickup-link مع تسمية العنصر؛ لا ادعاء أن الحذف دائم. | 3 | S / 2 | 1.50 |
| 16 | DB-001 | استخدام organization-local day في overdue/default dates وaging؛ frozen-clock tests حول منتصف الليل. | 3 | S / 2 | 1.50 |
| 17 | SEC-003 | حجب contract bearer token في request.url وbreadcrumbs/spans بمساعد scrub واحد؛ envelope synthetic لا يتضمن token. | 3 | S / 2 | 1.50 |
| 18 | BE-002 | إرجاع delivery status وعرض queued/emailed/manual مع CLI fallback وتعليمات صحيحة؛ قناة handover جديدة بحدودها عمل أوسع. | 3 | S / 2 | 1.50 |
| 19 | FE-014 | إرجاع studentId في attendance report واستعماله مع date كمفتاح، بدل الاسم الذي يمكن أن يتكرر. | 2 | S / 2 | 1.00 |
| 20 | A11Y-002 | تغيير focus/border tokens الضرورية حتى تبلغ3:1 على الخلفيات المستعملة والتحقق اليدوي في light/dark. | 2 | S / 2 | 1.00 |

## 30. Complete Issues List

**Confirmed Issue**: سلوك أو غياب آلية ثابت بالكود أو إعادة آمنة؛ قد يكون أثره مشروطًا بحجم أو تفاعل. **Potential Risk**: أثر يتطلب تزامنًا أو outage أو deployment ولم ينفذ على البيانات الحية. **Recommendation**: تحسين وليس عيبًا مثبتًا. توجد 31 نتيجة Confirmed Issue و 13 Potential Risk و 5 Recommendation. لا توجد Critical مثبتة.

Severity تقيس الأثر؛ Priority ترتيب العمل. P0 هنا للـ DX-001 كحاجز قبل أي اختبار يمس قاعدة، وليس ادعاء وقوع حذف. P1 قبل توسعة الاستخدام/الإطلاق، P2 دورة التحسين التالية، P3 بعد قياس الحاجة. الجهد XS أقل من نصف يوم، S1–2 يوم، M3–5 أيام، L1–2 أسبوع، XL3 أسابيع فأكثر، تقديرات لمطور متمكن قبل مراجعة تفاصيل التنفيذ؛ QA والتصميم والتنسيق قد يزيدان المدة.

| ID | النتيجة | النوع | Severity | Priority | Effort |
|---|---|---|---|---|---|
| FE-001 | حفظ ركاب الحافلة قبل تحميل القائمة قد يمسح جميع الروابط | Confirmed Issue | High | P1 | S |
| FE-002 | تغيير الفرع يبقي الفصل القديم مختاراً في الحضور والمنهج والفلاتر | Confirmed Issue | High | P1 | S |
| FE-003 | شاشات مهمة لا تتبع nextCursor وتخفي بقية السجلات | Confirmed Issue | High | P1 | M |
| FE-004 | تبديل يوم/فصل الحضور يفقد التغييرات غير المحفوظة بلا تنبيه | Confirmed Issue | High | P1 | M |
| FE-005 | مسح حقل الشهر في إصدار الفواتير يسبب RangeError أثناء render | Confirmed Issue | High | P1 | S |
| FE-006 | فشل تحميل بيانات الحضور والمنهج يُعرض كفراغ حقيقي | Confirmed Issue | High | P1 | S |
| FE-007 | فشل فتح درس ولي الأمر يبقي Spinner إلى الأبد | Confirmed Issue | Medium | P2 | XS |
| FE-008 | نطاق تاريخ عكسي يوقف query لكنه يعرض loading دائم | Confirmed Issue | Medium | P2 | S |
| FE-009 | حفظ الفصل/ولي الأمر في طلبين يمكنه النجاح الجزئي | Potential Risk | High | P1 | M |
| FE-010 | أزرار مكافأة/صرف مرتب لا تُقفل أثناء mutation | Confirmed Issue | High | P1 | S |
| FE-011 | رسائل بعض أخطاء التسجيل تُربط بمفاتيح غير موجودة في النموذج | Confirmed Issue | Medium | P2 | S |
| FE-012 | إلغاء تعديل الصحة/الراتب لا يعيد المسودة للقيم المحفوظة | Confirmed Issue | Medium | P2 | S |
| FE-013 | فواتير الشهر وتغيير حالة الطالب لا يبطلان KPIs المرتبطة | Confirmed Issue | Medium | P2 | S |
| UX-001 | إتاحة تقرير الحضور بعد الصف 300 وإظهار حدود النتائج | Confirmed Issue | Medium | P2 | M |
| FE-014 | مفتاح صف تقرير الحضور يعتمد على الاسم القابل للتكرار | Confirmed Issue | Medium | P2 | S |
| UX-002 | فتح ملف طالب والعودة يعيدان البحث/الفلاتر إلى البداية | Confirmed Issue | Medium | P2 | M |
| UX-003 | حذف درس/ملاحظة سلوك/مسموح له بالاستلام مباشر بلا تأكيد | Confirmed Issue | Medium | P2 | S |
| A11Y-001 | إجراءات بأيقونة فقط تفتقد accessible name | Confirmed Issue | High | P1 | XS |
| A11Y-002 | حلقة التركيز وحدود المدخلات منخفضة التباين | Confirmed Issue | Medium | P2 | S |
| A11Y-003 | radio تقييم الطفل لا يطبق تنقل radiogroup المعتاد | Recommendation | Medium | P2 | S |
| UX-004 | Card view يخفي أعمدة التقارير بلا بديل للوصول | Confirmed Issue | Medium | P2 | S |
| PERF-002 | تقليل DOM التقارير وإلغاء تركيب العرضين معاً | Confirmed Issue | Medium | P2 | M |
| FE-015 | طبقة API تدعم AbortSignal ولا تمرره queries | Confirmed Issue | Low | P3 | S |
| SEO-001 | تمييز تعطل CMS عن اختفاء الصفحة والحفاظ على آخر محتوى صالح | Confirmed Issue | Medium | P2 | M |
| FIN-001 | إجماليات كشف الطالب محسوبة من أحدث 200 صف فقط | Confirmed Issue | High | P1 | M |
| FIN-002 | توليد الفاتورة الشهرية يعتمد على NOT EXISTS دون uniqueness | Potential Risk | High | P1 | M |
| FIN-005 | cursor المصروفات لا يطابق ترتيب القائمة، فتُتخطى سجلات صحيحة | Confirmed Issue | High | P1 | S |
| FIN-003 | race بين credit note وتسوية invoice | Potential Risk | High | P1 | M |
| FIN-004 | أوامر قبض/مصروف/payout بلا idempotency key | Potential Risk | High | P1 | M |
| BE-001 | enqueue ملف قد ينتظر Redis بلا حد في request path | Potential Risk | High | P1 | S |
| SEC-001 | دعم key versions موجود في المكتبة لكنه غير موصل إلى API/worker | Confirmed Issue | High | P1 | M |
| BE-002 | handover اليدوي للحساب يحتاج CLI وحالة التسليم مخفية في إعادة الإصدار | Confirmed Issue | Medium | P2 | S |
| SEC-002 | سلطة revocation موزعة بين PostgreSQL و Redis دون fallback موثوق | Potential Risk | High | P1 | M |
| SEC-003 | contract bearer token في path غير محجوب صراحةً في Sentry | Potential Risk | Medium | P2 | S |
| PERF-001 | uploads buffered في RAM دون حد aggregate concurrency | Potential Risk | Medium | P2 | M |
| DB-001 | اليوم المالي لا يستخدم timezone المؤسسة في جميع المسارات | Confirmed Issue | Medium | P2 | S |
| DB-002 | runtime app_user مُنح partition DDL عبر SECURITY DEFINER | Potential Risk | Medium | P2 | S |
| DX-001 | منع الاختبارات من الاتصال بقاعدة غير مخصصة للاختبار | Confirmed Issue | High | P0 | S |
| SEC-004 | استبعاد البيانات الخاصة وملفات الدخول من Docker build context | Potential Risk | High | P1 | S |
| QA-003 | نجاح صفحات عامة لا يثبت جودة الشاشات الحساسة | Confirmed Issue | Medium | P2 | M |
| QA-004 | لا توجد Coverage نسبة مقاسة أو اختبارات UI component مستقلة | Confirmed Issue | Medium | P2 | M |
| OPS-005 | Production readiness غير مثبتة لخدمات المزود والتعافي والحمل | Potential Risk | High | P1 | M |
| DX-006 | تعليق Workspace من خطة migration ملغاة | Confirmed Issue | Low | P3 | XS |
| UX-005 | توجيه تنبيهات اللوحة إلى السجلات المطلوبة مباشرة | Recommendation | Medium | P2 | S |
| ARC-001 | استخراج منطق المجالات ومفاتيح query من الملفات الكبيرة تدريجياً | Recommendation | Medium | P2 | L |
| PERF-003 | عزل Session و React Query عن الصفحات العامة عند إثبات كلفة الإنتاج | Recommendation | Low | P3 | M |
| SEO-002 | إضافة structured data وصورة مشاركة معتمدة للموقع العام | Recommendation | Low | P3 | S |
| OPS-001 | إثبات صيانة partitions و retention وتنظيف الملفات اليتيمة | Potential Risk | Medium | P2 | M |
| LEG-001 | عزل النسخة القديمة وعدم نشرها بحدود أمان المنصة الحالية | Potential Risk | High | P3 | M |

### FE-001 — حفظ ركاب الحافلة قبل تحميل القائمة قد يمسح جميع الروابط

- **Category:** Integrity + UX
- **Classification:** Confirmed Issue. Confirmed Issue (النمط وقبول API مثبتان؛ لم ننفّذ mutation).
- **Severity / Priority / Development Effort:** High / P1 / S
- **Location / File / Component:** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/transport/page.tsx:305](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/transport/page.tsx:305>) و`:328`؛ API [E:/future-kid-main/future-kid-main/apps/api/src/modules/transport.ts:198](<E:/future-kid-main/future-kid-main/apps/api/src/modules/transport.ts:198>) و`:209`.
- **Description:** حفظ ركاب الحافلة قبل تحميل القائمة قد يمسح جميع الروابط. current = picked ?? detail.data?.riders... ?? []، و Save لا disabled وقت تحميل GET أو خطئه. يرسل PUT studentIds=current. الخادم يقبل المصفوفة الفارغة ويحذف كل الروابط غير الموجودة فيها.
- **Evidence:** current = picked ?? detail.data?.riders... ?? []، و Save لا disabled وقت تحميل GET أو خطئه. يرسل PUT studentIds=current. الخادم يقبل المصفوفة الفارغة ويحذف كل الروابط غير الموجودة فيها.
- **Impact:** ضغط حفظ أثناء الشبكة البطيئة/فشل التحميل يستطيع إفراغ خط قائم، مع رسالة نجاح؛ هذا مرتبط بسلامة استلام/نقل أطفال المؤسسة.
- **Recommended Fix:** لا تهيئة المسودة حتى نجاح detail ؛ disable الحفظ حتى اكتمال GET والخيارات ووجود تعديل؛ error/retry ؛ تأكيد صريح لتفريغ خط يحمل أطفالاً؛ optional optimistic version للمقارنة.
- **Acceptance Criteria:** تأخير/failure GET في اختبار mocked يمنع كل PUT ؛ إفراغ مقصود يتطلب تأكيداً؛ تغير طفل واحد يحافظ على بقية الركاب.

### FE-002 — تغيير الفرع يبقي الفصل القديم مختاراً في الحضور والمنهج والفلاتر

- **Category:** State + UX
- **Classification:** Confirmed Issue. Confirmed Issue ؛ integrity impact within authorized branches ، ليس تجاوز RBAC مثبتاً.
- **Severity / Priority / Development Effort:** High / P1 / S
- **Location / File / Component:** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/attendance/page.tsx:102](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/attendance/page.tsx:102>)–`:110`؛ [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/lms/page.tsx:57](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/lms/page.tsx:57>)–`:69`؛ students/page.tsx:43 و reports/page.tsx:111.
- **Description:** تغيير الفرع يبقي الفصل القديم مختاراً في الحضور والمنهج والفلاتر. classId local state ؛ selected=classId || classes[0].id. classes يتغير مع branchId بينما classId لا reset ولا فحص membership. requests للحضور والمنهج تستخدم selected فقط.
- **Evidence:** classId local state ؛ selected=classId || classes[0].id. classes يتغير مع branchId بينما classId لا reset ولا فحص membership. requests للحضور والمنهج تستخدم selected فقط.
- **Impact:** مدير له عدة فروع يرى شريط الفرع B بينما بيانات/حفظ الفصل A تستمر؛ قوائم الطلاب والتقارير قد تظهر «لا نتائج» بسبب فرع وفصل متعارضين.
- **Recommended Fix:** selectedClass لا يقبل ID غير موجود في نتيجة الفرع الحالية؛ reset subject/drafts بشكل محكوم؛ disable mutation أثناء تبديل scope.
- **Acceptance Criteria:** اختيار فصل A ثم الفرع B لا يرسل أي طلب roster/subjects يحمل ID من A ؛ Select/query وسياق عنوان المحرر متطابقة.

### FE-003 — شاشات مهمة لا تتبع nextCursor وتخفي بقية السجلات

- **Category:** Pagination
- **Classification:** Confirmed Issue. Confirmed Issue ؛ يبدأ الأثر بعد الحدود المحددة.
- **Severity / Priority / Development Effort:** High / P1 / M
- **Location / File / Component:** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/meetings/page.tsx:51](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/meetings/page.tsx:51>) ثم`:137`–`:141`؛ payroll/page.tsx:69–75 ،:143–179 ؛ classes/page.tsx:188–194 ؛ attendance/page.tsx:308–322 ؛ transport/page.tsx:298–303 ؛ students/[id]/care-tabs.tsx:108 ،:303 ؛ account/page.tsx:22.
- **Description:** شاشات مهمة لا تتبع nextCursor وتخفي بقية السجلات. meetings يستعمل usePagedList الافتراضي 30 دون أي fetchNextPage UI ؛ payroll يعرض first100 فقط؛ teachers/staff/rider candidates first100 فقط؛ تقييمات الطفل first24 والسلوك first50 ؛ mine first12 دون notice/history. الـ API يعيد nextCursor بالفعل (meetings.ts:79 ، payroll.ts:165 ، teachers.ts:64 ، students.ts:312). لا ينطبق هذا النقد على classes endpoint غير paginated.
- **Evidence:** meetings يستعمل usePagedList الافتراضي 30 دون أي fetchNextPage UI ؛ payroll يعرض first100 فقط؛ teachers/staff/rider candidates first100 فقط؛ تقييمات الطفل first24 والسلوك first50 ؛ mine first12 دون notice/history. الـ API يعيد nextCursor بالفعل (meetings.ts:79 ، payroll.ts:165 ، teachers.ts:64 ، students.ts:312). لا ينطبق هذا النقد على classes endpoint غير paginated.
- **Impact:** لا يمكن اختيار الطفل 101 للحافلة/المعلم 101 لفصل؛ بعض رواتب الموظفين غير قابلة للوصول؛ الاجتماعات بعد الصفحة الأولى مخفية.
- **Recommended Fix:** Load More للمجموعات التاريخية؛ searchable server-paginated pickers للمرشحين؛ bulk roster endpoint كامل أو pages مع إجمالي واضح؛ عرض حدود التاريخ صراحة.
- **Acceptance Criteria:** fixtures 31 meeting و 101 staff/teacher/student تجعل آخر سجل قابلاً للوصول؛ لا تتوقف الواجهة إن nextCursor != null ؛ لا duplicate rows.

### FE-004 — تبديل يوم/فصل الحضور يفقد التغييرات غير المحفوظة بلا تنبيه

- **Category:** Draft handling
- **Classification:** Confirmed Issue. Confirmed Issue.
- **Severity / Priority / Development Effort:** High / P1 / M
- **Location / File / Component:** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/attendance/page.tsx:124](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/attendance/page.tsx:124>)،`:140`،`:169`،`:189`،`:290`؛ تسجيل الطفل new/page.tsx:556.
- **Description:** تبديل يوم/فصل الحضور يفقد التغييرات غير المحفوظة بلا تنبيه. تغيير selector/date فوري، ومحرر roster keyed على class/date/dataUpdatedAt ؛ marks محلية. لا guard مع changed.length. التنقل/تبديل tab/إلغاء تسجيل الطفل كذلك فوري.
- **Evidence:** تغيير selector/date فوري، ومحرر roster keyed على class/date/dataUpdatedAt ؛ marks محلية. لا guard مع changed.length. التنقل/تبديل tab/إلغاء تسجيل الطفل كذلك فوري.
- **Impact:** المعلم يغير يوم/فصل بالخطأ فيفقد العمل رغم أن الصفحة تعرض «تغيير غير محفوظ»؛ refetch نتيجة reconnect يمكنه إعادة mount وتصفير draft أيضاً.
- **Recommended Fix:** dirty confirmation Save/Discard/Stay للفصل/اليوم والتنقل؛ merge fresh server rows مع draft أو banner version conflict ؛ لا تخزن بيانات صحية في localStorage كحل سريع.
- **Acceptance Criteria:** draft عشر علامات يبقى عند اختيار Stay ؛ Discard يمسحه فقط بعد الموافقة؛ network reconnect لا يلغي draft ؛ Save يعرض نجاح قبل الانتقال.

### FE-005 — مسح حقل الشهر في إصدار الفواتير يسبب RangeError أثناء render

- **Category:** Crash + validation
- **Classification:** Confirmed Issue. Confirmed Issue ؛ pure Node reproduction أعطى `RangeError: Invalid time value` دون API/DB.
- **Severity / Priority / Development Effort:** High / P1 / S
- **Location / File / Component:** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/finance/page.tsx:371](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/finance/page.tsx:371>) و`:386`؛ [E:/future-kid-main/future-kid-main/apps/web/src/lib/format.ts:46](<E:/future-kid-main/future-kid-main/apps/web/src/lib/format.ts:46>).
- **Description:** مسح حقل الشهر في إصدار الفواتير يسبب RangeError أثناء render. onChange يقبل ''؛ JSX دائماً formatMonth(`${month}-01`)؛ formatMonth يمرر Date('-01T12:00:00Z') إلى Intl.format. لا يوجد app error.tsx/global-error.tsx مخصص.
- **Evidence:** onChange يقبل ''؛ JSX دائماً formatMonth(`${month}-01`)؛ formatMonth يمرر Date('-01T12:00:00Z') إلى Intl.format. لا يوجد app error.tsx/global-error.tsx مخصص.
- **Impact:** تفاعل إدخال عادي يستطيع إسقاط نافذة/شاشة الحسابات؛ disabled issuance لا يشترط month أصلاً (:348).
- **Recommended Fix:** guard formatter على valid calendar date ؛ Field error للشهر و disable إصدار حتى month/dueOn صالحين؛ route boundary قابل للاسترداد.
- **Acceptance Criteria:** مسح month لا يولد console/page error ؛ زر إصدار disabled ؛ كتابة YYYY-MM الصحيح تستعيد preview والإصدار.

### FE-006 — فشل تحميل بيانات الحضور والمنهج يُعرض كفراغ حقيقي

- **Category:** Error-state accuracy
- **Classification:** Confirmed Issue. Confirmed Issue.
- **Severity / Priority / Development Effort:** High / P1 / S
- **Location / File / Component:** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/attendance/page.tsx:114](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/attendance/page.tsx:114>)–`:117` و`:356`–`:366`؛ lms/page.tsx:91–99 ،:130–149 ،:183–227 ؛ account/page.tsx:36–55 ؛ classes/page.tsx:321–341.
- **Description:** فشل تحميل بيانات الحضور والمنهج يُعرض كفراغ حقيقي. absence of isError checks ؛ classes failure => «لا فصول»؛ subjects failure => «لا مواد»؛ lessons error => «لا دروس»؛ staff failure => «لا موظفين»؛ existing staff error ينتقل إلى StaffEditor saved=[]؛ salary error => «لا كشوف».
- **Evidence:** absence of isError checks ؛ classes failure => «لا فصول»؛ subjects failure => «لا مواد»؛ lessons error => «لا دروس»؛ staff failure => «لا موظفين»؛ existing staff error ينتقل إلى StaffEditor saved=[]؛ salary error => «لا كشوف».
- **Impact:** يظن الموظف أن بيانات المؤسسة غير موجودة ويعيد إنشاء/تسجيل بيانات؛ أخطر حالة تحرير حضور الموظفين من أساس فارغ رغم فشل تحميل المحفوظ.
- **Recommended Fix:** QueryState في جميع queries ، إبقاء data القديمة مع تحذير stale ؛ لا إنشاء محرر write حتى نجاح saved query ؛ Retry.
- **Acceptance Criteria:** 403/500/offline لكل query لا يظهر EmptyState ؛ staff editor/save غائبان عند saved GET failure ؛ Retry يعيد العمل.

### FE-007 — فشل فتح درس ولي الأمر يبقي Spinner إلى الأبد

- **Category:** Error state
- **Classification:** Confirmed Issue. Confirmed Issue.
- **Severity / Priority / Development Effort:** Medium / P2 / XS
- **Location / File / Component:** [E:/future-kid-main/future-kid-main/apps/web/src/app/(portal)/portal/children/[id]/page.tsx:359](<E:/future-kid-main/future-kid-main/apps/web/src/app/(portal)/portal/children/[id]/page.tsx:359>)–`:363`.
- **Description:** فشل فتح درس ولي الأمر يبقي Spinner إلى الأبد. !lesson.data يختار Spinner بدون lesson.isError ؛ فشل 401/404/500 بعد retry لا يغير هذا الفرع.
- **Evidence:** !lesson.data يختار Spinner بدون lesson.isError ؛ فشل 401/404/500 بعد retry لا يغير هذا الفرع.
- **Impact:** الأسرة لا تعرف أن الدرس غير متاح وتنتظر بلا نهاية.
- **Recommended Fix:** QueryState أو errorMessage+Retry داخل dialog ؛ تحذير مناسب 404 مع back.
- **Acceptance Criteria:** mocked failed GET يستبدل loading برسالة خلال retry budget ؛ Retry يفتح المحتوى بعد recovery.

### FE-008 — نطاق تاريخ عكسي يوقف query لكنه يعرض loading دائم

- **Category:** Validation + states
- **Classification:** Confirmed Issue. Confirmed Issue (React Query disabled fresh query يبقى pending).
- **Severity / Priority / Development Effort:** Medium / P2 / S
- **Location / File / Component:** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/reports/page.tsx:218](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/reports/page.tsx:218>) و`:235`،`:299` و`:323`؛ finance/page.tsx:98 ،:137 ؛ `components/query-state.tsx:18`.
- **Description:** نطاق تاريخ عكسي يوقف query لكنه يعرض loading دائم. enabled=from<=to ؛ Inputs في التقارير بلا min/max وتقبل empty ؛ QueryState يختار Spinner إذا isPending. ExportButton يبقى enabled للنطاق غير الصالح.
- **Evidence:** enabled=from<=to ؛ Inputs في التقارير بلا min/max وتقبل empty ؛ QueryState يختار Spinner إذا isPending. ExportButton يبقى enabled للنطاق غير الصالح.
- **Impact:** نطاق مُدخل بالخطأ يبدو تحميل لا ينتهي؛ Excel يعيد خطأ منفصلاً بلا توجيه حقل.
- **Recommended Fix:** range schema + inline error ، required guards ؛ render invalid state قبل QueryState و disable export.
- **Acceptance Criteria:** from>to/empty يطلق zero requests ويعرض خطأ على الحقل؛ لا spinner ؛ تصحيح range يعيد fetch مرة واحدة.

### FE-009 — حفظ الفصل/ولي الأمر في طلبين يمكنه النجاح الجزئي

- **Category:** Transaction boundary
- **Classification:** Potential Risk. Potential Risk ؛ تسلسل منفصل مثبت، لم ننفّذ فشلاً متعمداً.
- **Severity / Priority / Development Effort:** High / P1 / M
- **Location / File / Component:** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/classes/page.tsx:203](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/classes/page.tsx:203>)–`:208`؛ students/[id]/guardians-tab.tsx:318–331.
- **Description:** حفظ الفصل/ولي الأمر في طلبين يمكنه النجاح الجزئي. PATCH class ثم PUT teachers ؛ PATCH guardian details ثم PATCH student link ، كل طلب مستقل. onError toast فقط؛ invalidation تحصل في onSuccess بعد نجاح الاثنين.
- **Evidence:** PATCH class ثم PUT teachers ؛ PATCH guardian details ثم PATCH student link ، كل طلب مستقل. onError toast فقط؛ invalidation تحصل في onSuccess بعد نجاح الاثنين.
- **Impact:** انقطاع/validation في الطلب الثاني يعني الجزء الأول محفوظ بينما UI يقول خطأ ويحتفظ بصورة قديمة؛ حالة صلاحية الاستلام حساسة.
- **Recommended Fix:** composite API transaction للعمليات ذات معنى حفظ واحد؛ أو عرض نتائج كل خطوة و invalidate للنجاح الجزئي وحالة recovery واضحة.
- **Acceptance Criteria:** forced failure للخطوة الثانية في isolated test يجعل العملية atomic أو يقدم نجاحاً جزئياً صريحاً وتحديثاً صحيحاً؛ retry لا يعيد إنشاء duplicate.

### FE-010 — أزرار مكافأة/صرف مرتب لا تُقفل أثناء mutation

- **Category:** Double-submit
- **Classification:** Confirmed Issue. Confirmed Issue للطلبات المتكررة؛ تكرار القيد المالي Potential Risk يتأكد مع backend idempotency.
- **Severity / Priority / Development Effort:** High / P1 / S
- **Location / File / Component:** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/payroll/page.tsx:199](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/payroll/page.tsx:199>)،`:314`–`:333`،`:400`–`:417`.
- **Description:** أزرار مكافأة/صرف مرتب لا تُقفل أثناء mutation. mutation run مشتركة؛ Add disabled فقط ب Number(amount)>0 ، Payout لا loading/disabled ؛ field clear بعد success. Button primitive يقفل عندما loading لكن هؤلاء لا يمررونه.
- **Evidence:** mutation run مشتركة؛ Add disabled فقط ب Number(amount)>0 ، Payout لا loading/disabled ؛ field clear بعد success. Button primitive يقفل عندما loading لكن هؤلاء لا يمررونه.
- **Impact:** double-click يطلق عدة POST بنفس amount ؛ يمكن إضافة المكافأة مرتين أو صرف دفعة جزئية مرتين إذا لم يُستخدم idempotency.
- **Recommended Fix:** loading/disabled لكل action group و valid amount/remaining ؛ command idempotencyKey على الخادم؛ disable finalize/delete concurrent.
- **Acceptance Criteria:** خمس clicks سريعة تنتج طلباً واحداً؛ إعادة إرسال نفس command key تعيد نفس نتيجة/قيد؛ المبلغ الأكبر من المتبقي خطأ inline.

### FE-011 — رسائل بعض أخطاء التسجيل تُربط بمفاتيح غير موجودة في النموذج

- **Category:** Form feedback
- **Classification:** Confirmed Issue. Confirmed Issue.
- **Severity / Priority / Development Effort:** Medium / P2 / S
- **Location / File / Component:** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/students/new/page.tsx:189](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/students/new/page.tsx:189>)–`:204`؛`:440`،`:451`؛ shared/students.ts:93 ،:108.
- **Description:** رسائل بعض أخطاء التسجيل تُربط بمفاتيح غير موجودة في النموذج. mapping يزيل enrollment./health. فقط؛ enrollment.monthlyFeeMinor تصبح monthlyFeeMinor رغم UI errors.monthlyFee ؛ annual كذلك. root guardians error لتكرار phone لا يُعرض في section ؛ errors.pickups root max10 لا عرض له؛ mapped=true حتى المسار غير مرئي.
- **Evidence:** mapping يزيل enrollment./health. فقط؛ enrollment.monthlyFeeMinor تصبح monthlyFeeMinor رغم UI errors.monthlyFee ؛ annual كذلك. root guardians error لتكرار phone لا يُعرض في section ؛ errors.pickups root max10 لا عرض له؛ mapped=true حتى المسار غير مرئي.
- **Impact:** المستخدم يتلقى «تحقق من الحقول المظللة» بينما لا يوجد حقل مظلل أو شرح للخطأ الحقيقي.
- **Recommended Fix:** explicit API-to-form map وتحويل money minor paths ، section errors لقوائم guardians/pickups ، unmapped messages في summary وروابط focus ؛ reuse schema constraints phone/email/dob.
- **Acceptance Criteria:** duplicate guardian phone ،>10 pickups ، invalid fee تظهر كل واحدة برسالة مرتبطة بالحقل/القسم؛ لا يظهر وعد ب highlight دون موضع؛ focus يصل للمشكلة الأولى.

### FE-012 — إلغاء تعديل الصحة/الراتب لا يعيد المسودة للقيم المحفوظة

- **Category:** Cancel semantics
- **Classification:** Confirmed Issue. Confirmed Issue.
- **Severity / Priority / Development Effort:** Medium / P2 / S
- **Location / File / Component:** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/students/[id]/health-tab.tsx:16](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/students/[id]/health-tab.tsx:16>)،`:37`،`:80`؛ users/[id]/page.tsx:355–358 ،:378 ،:411.
- **Description:** إلغاء تعديل الصحة/الراتب لا يعيد المسودة للقيم المحفوظة. state initialise من props مرة واحدة؛ Cancel يغير editing=false فقط؛ Edit يغير true فقط. تعديل غير محفوظ ثم إلغاء ثم Edit يعيد التعديل الملغى.
- **Evidence:** state initialise من props مرة واحدة؛ Cancel يغير editing=false فقط؛ Edit يغير true فقط. تعديل غير محفوظ ثم إلغاء ثم Edit يعيد التعديل الملغى.
- **Impact:** يمكن حفظ قيمة صحية/راتب اعتقد المستخدم أنه ألغاه؛ props refreshed من مستخدم آخر لا تزامن draft.
- **Recommended Fix:** initialise snapshot عند بداية edit ، reset عند cancel ، dirty/version protection.
- **Acceptance Criteria:** كتابة قيمة ثم Cancel ثم Edit يعرض latest saved values ؛ تحديث server أثناء closed لا يعيد القديمة؛ editing dirty يعرض conflict بدل overwrite.

### FE-013 — فواتير الشهر وتغيير حالة الطالب لا يبطلان KPIs المرتبطة

- **Category:** Cache consistency
- **Classification:** Confirmed Issue. Confirmed Issue ؛ فترة stale تعتمد على mount/30sec default.
- **Severity / Priority / Development Effort:** Medium / P2 / S
- **Location / File / Component:** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/finance/page.tsx:332](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/finance/page.tsx:332>)–`:337`؛ students/[id]/actions.tsx:290–294 ؛ providers.tsx:15–16.
- **Description:** فواتير الشهر وتغيير حالة الطالب لا يبطلان KPIs المرتبطة. Generate invalidates invoices فقط؛ status change invalidates student/students فقط؛ dashboard/finance-summary/report-finance لا invalidation. بقية shared PaymentDialog لديه refresh domains أوسع.
- **Evidence:** Generate invalidates invoices فقط؛ status change invalidates student/students فقط؛ dashboard/finance-summary/report-finance لا invalidation. بقية shared PaymentDialog لديه refresh domains أوسع.
- **Impact:** بعد إجراء ناجح تعرض الرئيسية/الملخص رصيداً أو عدد نشطين قديماً داخل staleTime ؛ ومع فتح dashboard من مستخدم آخر لا يوجد interval/manual-refresh و window focus false فتظل KPIs قديمة حتى remount.
- **Recommended Fix:** query-key registry/domain invalidation map ؛ timestamp+manual refresh ؛ dashboard light interval/SSE حسب احتياج التشغيل.
- **Acceptance Criteria:** العودة للملخص بعد الإصدار مباشرة تُحدّث outstanding ؛ withdrawal يحدث activeStudents ؛ عرض lastUpdated ؛ mock تغيير خارج التبويب يظهر خلال SLA معلن دون إعادة دخول.

### UX-001 — إتاحة تقرير الحضور بعد الصف 300 وإظهار حدود النتائج

- **Category:** Reporting accuracy
- **Classification:** Confirmed Issue. Confirmed Issue.
- **Severity / Priority / Development Effort:** Medium / P2 / M
- **Location / File / Component:** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/reports/page.tsx:264](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/reports/page.tsx:264>)؛ API reports.ts:265–266 يعيد truncated.
- **Description:** تقرير الحضور يعرض أول 300 صف بلا توضيح أو تنقل. rows=data.rows.slice(0,300)؛ response frontend type لا يتضمن truncated ولا توجد رسالة limit. Summary يحسب النطاق كله.
- **Evidence:** rows=data.rows.slice(0,300)؛ response frontend type لا يتضمن truncated ولا توجد رسالة limit. Summary يحسب النطاق كله.
- **Impact:** لا يستطيع المدير معرفة أن تفاصيلها أقصر من summary أو الوصول للصف 301 ؛ تقرير قد يبدو كاملاً وهو جزئي.
- **Recommended Fix:** server pagination ، display «عرض X من Y» و paging ؛ واضح caps/export ؛ لا تحميل آلاف ثم slice في المتصفح.
- **Acceptance Criteria:** dataset301 يجعل row301 قابل الوصول ويبين count ؛ summary=all / page labels=visible ؛ truncated cap موضح قبل التصدير.

### FE-014 — مفتاح صف تقرير الحضور يعتمد على الاسم القابل للتكرار

- **Category:** Rendering identity
- **Classification:** Confirmed Issue. Confirmed Issue للهوية غير الفريدة؛ duplicate output risk عند تطابق أسماء.
- **Severity / Priority / Development Effort:** Medium / P2 / S
- **Location / File / Component:** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/reports/page.tsx:265](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/reports/page.tsx:265>)؛ API [E:/future-kid-main/future-kid-main/apps/api/src/modules/reports.ts:48](<E:/future-kid-main/future-kid-main/apps/api/src/modules/reports.ts:48>).
- **Description:** مفتاح صف تقرير الحضور يعتمد على الاسم القابل للتكرار. key=`${date}-${student}` حيث student اسم؛ API لا يرجع attendanceId/studentId لهذا التقرير. طفلان بنفس الاسم واليوم يتشاركان key عبر classes/branches.
- **Evidence:** key=`${date}-${student}` حيث student اسم؛ API لا يرجع attendanceId/studentId لهذا التقرير. طفلان بنفس الاسم واليوم يتشاركان key عبر classes/branches.
- **Impact:** React warning وقد reuse خطأ عند filter/refetch ؛ ملائمة name لتحديد الهوية غير صحيحة.
- **Recommended Fix:** return attendanceId/studentId واستخدام attendanceId أو date+studentId ؛ لا index كحل للهوية.
- **Acceptance Criteria:** طفلان بنفس الاسم والتاريخ يظهران distinct rows عند reorder/filter ، zero duplicate-key console warnings.

### UX-002 — فتح ملف طالب والعودة يعيدان البحث/الفلاتر إلى البداية

- **Category:** Navigation continuity
- **Classification:** Confirmed Issue. Confirmed Issue.
- **Severity / Priority / Development Effort:** Medium / P2 / M
- **Location / File / Component:** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/students/page.tsx:41](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/students/page.tsx:41>)–`:44`،`:129`؛ students/[id]/page.tsx:57–62 ؛ users/page.tsx:44–48 ،:121.
- **Description:** فتح ملف طالب والعودة يعيدان البحث/الفلاتر إلى البداية. search/status محلية فقط، classId قراءة URL أولية لا تحديث URL ؛ ملف الطالب back Link ثابت /app/students ؛ pagination loaded pages ليست موثقة URL.
- **Evidence:** search/status محلية فقط، classId قراءة URL أولية لا تحديث URL ؛ ملف الطالب back Link ثابت /app/students ؛ pagination loaded pages ليست موثقة URL.
- **Impact:** المستخدم يعيد كتابة search وإعادة اختيار filters بعد كل طفل؛ رحلة roster->detail->roster أكثر clicks بشكل متكرر.
- **Recommended Fix:** query params لل q/status/classId/cursor أو returnTo نسبي آمن؛ حفظ scroll/page UX في cache ؛ breadcrumb يعود للسياق الصحيح.
- **Acceptance Criteria:** search+filters+page ثم open student ثم back يحافظ على جميع القيم والصف المرئي؛ reload/share URL يستعيد الفلاتر.

### UX-003 — حذف درس/ملاحظة سلوك/مسموح له بالاستلام مباشر بلا تأكيد

- **Category:** Destructive action UX
- **Classification:** Confirmed Issue. Confirmed Issue (missing error prevention ؛ لا ادعاء فقد دائم لأن backend قد soft-delete).
- **Severity / Priority / Development Effort:** Medium / P2 / S
- **Location / File / Component:** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/lms/page.tsx:379](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/lms/page.tsx:379>)–`:385`؛ care-tabs.tsx:354–360 ؛ details-tab.tsx:143–148.
- **Description:** حذف درس/ملاحظة سلوك/مسموح له بالاستلام مباشر بلا تأكيد. onClick=remove.mutate فوراً؛ بينما classes/branches/meetings لديها ConfirmDialog ؛ لا undo UI في هذه الشاشات.
- **Evidence:** onClick=remove.mutate فوراً؛ بينما classes/branches/meetings لديها ConfirmDialog ؛ لا undo UI في هذه الشاشات.
- **Impact:** لمس عرضي يحذف محتوى/حدث سلوك أو رابط استلام الطفل من العرض؛ عدم تناسق واضح بين العمليات.
- **Recommended Fix:** confirmation بالاسم/التبعات للمحتوى وروابط الاستلام؛ undo لل notes حيث مناسب؛ pending lock.
- **Acceptance Criteria:** first click لا يرسل DELETE ؛ Cancel zero requests ؛ Confirm one request ؛ undo يعيد note إذا تم تبني الخيار.

### A11Y-001 — إجراءات بأيقونة فقط تفتقد accessible name

- **Category:** Accessibility
- **Classification:** Confirmed Issue. Confirmed Issue من شروط DOM ؛ رابط الأسرة لم يُفحص بحساب parent ، وزر المادة يظهر فقط عند وجود صفوف مواد. هذه الحالات لم تظهر في فحوص axe للشاشات الأساسية الحالية؛ تحقق WCAG2.4.4/4.1.2 النهائي يتطلب السيناريوهات المحددة.
- **Severity / Priority / Development Effort:** High / P1 / XS
- **Location / File / Component:** [E:/future-kid-main/future-kid-main/apps/web/src/app/(portal)/portal/layout.tsx:23](<E:/future-kid-main/future-kid-main/apps/web/src/app/(portal)/portal/layout.tsx:23>)–`:29`؛ lms/page.tsx:168–175.
- **Description:** إجراءات بأيقونة فقط تفتقد accessible name. account link: CircleUser aria-hidden و name hidden تحت sm ،ولا aria-label => فارغ في شجرة accessibility على mobile. subject delete button يحتوي Trash2 aria-hidden فقط ولا اسم بكل الأحجام.
- **Evidence:** account link: CircleUser aria-hidden و name hidden تحت sm ،ولا aria-label => فارغ في شجرة accessibility على mobile. subject delete button يحتوي Trash2 aria-hidden فقط ولا اسم بكل الأحجام.
- **Impact:** قارئ الشاشة لا يحدد الوجهة/الحذف؛ التحذير متعلق بإجراءات فعلية لا مجرد ديكور.
- **Recommended Fix:** aria-label «حسابي» و«حذف مادة [اسم]»، icons decorative ؛ تقرير buttons/links name audit.
- **Acceptance Criteria:** accessibility tree يعطي اسماً غير فارغ عند 320px و desktop ؛ getByRole(link,{name:'حسابي'})؛ automated axe zero button-name/link-name لهذه الحالات.

### A11Y-002 — حلقة التركيز وحدود المدخلات منخفضة التباين

- **Category:** Accessibility contrast
- **Classification:** Confirmed Issue. Confirmed token contrast ؛ تقييم WCAG1.4.11 يتضمن أسلوب العرض النهائي.
- **Severity / Priority / Development Effort:** Medium / P2 / S
- **Location / File / Component:** [E:/future-kid-main/future-kid-main/packages/ui/src/tokens.css:45](<E:/future-kid-main/future-kid-main/packages/ui/src/tokens.css:45>)–`:46`،`:98`–`:100`؛ field.tsx:11–14.
- **Description:** حلقة التركيز وحدود المدخلات منخفضة التباين. 
- **Evidence:** إعدادات الاختبار والمصادر المرتبطة في Location هي دليل هذه الفجوة؛ لم يثبت أثر تشغيلي إضافي.
- **Impact:** صعوبة رؤية keyboard focus/محيط input لدى ضعيف البصر على light theme ؛ لا ادعاء أن النص الأساسي كله منخفض التباين.
- **Recommended Fix:** accessible focus token مستقل داكن (مثال link color بعد قياس) و control border3:1 ؛ إبقاء decorative borders الحالية إن لم تحدد control ؛ hover/dark تحقق منفصل.
- **Acceptance Criteria:** ratio≥3 ring vs adjacent surfaces في light/dark ؛ controls ذات حدود لازمة≥3 ؛ keyboard tab focus واضح على جميع templates.

### A11Y-003 — radio تقييم الطفل لا يطبق تنقل radiogroup المعتاد

- **Category:** Keyboard efficiency
- **Classification:** Recommendation. Confirmed radio implementation gap ؛ Tab+Space يعملان، والتحسين هو تنقل الأسهم المعتاد.
- **Severity / Priority / Development Effort:** Medium / P2 / S
- **Location / File / Component:** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/students/[id]/care-tabs.tsx:262](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/students/[id]/care-tabs.tsx:262>)–`:274`؛ new/page.tsx:367–374.
- **Description:** radio تقييم الطفل لا يطبق تنقل radiogroup المعتاد. `role=radio` على ستة أزرار، كلها محطات Tab ، بلا معالجات الأسهم أو roving tabindex ؛ مدخلات اختيار ولي الأمر الأساسي بلا `name` مشترك. عشرة معايير تُضيف ستين محطة Tab.
- **Evidence:** `role=radio` على ستة أزرار، كلها محطات Tab ، بلا معالجات الأسهم أو roving tabindex ؛ مدخلات اختيار ولي الأمر الأساسي بلا `name` مشترك. عشرة معايير تُضيف ستين محطة Tab.
- **Impact:** تعبئة التقييم أطول؛ سلوك المجموعة لا يوافق توقع المستخدم من دلالة radio.
- **Recommended Fix:** native radio group مع name و legend ، أو Radix RadioGroup يدعم RTL ؛ محطة Tab واحدة لكل معيار و Space للاختيار.
- **Acceptance Criteria:** Tab يدخل المجموعة ويخرجها مرة واحدة؛ الأسهم تنتقل وتختار وفق RTL ؛ قارئ الشاشة يعلن اسم المعيار والدرجة «1 من 6»؛ مجموعات عشرة معايير لا تضيف أكثر من عشر محطات Tab.

### UX-004 — Card view يخفي أعمدة التقارير بلا بديل للوصول

- **Category:** Mobile information parity
- **Classification:** Confirmed Issue. Confirmed rendering behavior ؛ حجم/وضوح النص يحتاج فحص مرئي.
- **Severity / Priority / Development Effort:** Medium / P2 / S
- **Location / File / Component:** [E:/future-kid-main/future-kid-main/packages/ui/src/table.tsx:89](<E:/future-kid-main/future-kid-main/packages/ui/src/table.tsx:89>)–`:94`؛ reports/page.tsx:170–185 ؛ users/page.tsx:135–139.
- **Description:** Card view يخفي أعمدة التقارير بلا بديل للوصول. أعمدة `secondary` لا تُركّب في بطاقة الجوال؛ `dd` يستخدم truncate. تقرير الطلاب يجعل guardian و status ثانويين، والصفوف بلا onRowClick أو رابط تفاصيل؛ لا يمكن قراءة هذين الحقلين داخل التقرير المحمول.
- **Evidence:** أعمدة `secondary` لا تُركّب في بطاقة الجوال؛ `dd` يستخدم truncate. تقرير الطلاب يجعل guardian و status ثانويين، والصفوف بلا onRowClick أو رابط تفاصيل؛ لا يمكن قراءة هذين الحقلين داخل التقرير المحمول.
- **Impact:** يفقد التقرير حقولاً عملية على الجوال؛ النصوص الطويلة تُختصر بلا وسيلة كشف داخل البطاقة.
- **Recommended Fix:** قسم «تفاصيل» قابل للفتح في البطاقة؛ إبقاء الحالة ظاهرة؛ السماح بلف النصوص الأساسية، أو إجراء يفتح تفاصيل كاملة.
- **Acceptance Criteria:** عند 320px يمكن قراءة جميع قيم تقرير سطح المكتب بلمسة واحدة إضافية لكل بطاقة كحد أقصى؛ يمكن كشف الأسماء والأرقام كاملة دون overflow أفقي.

### PERF-002 — تقليل DOM التقارير وإلغاء تركيب العرضين معاً

- **Category:** Rendering scalability
- **Classification:** Confirmed Issue. Confirmed rendering pattern / Potential performance impact ؛ لم ننفذ benchmark أو نقس INP لهذه الصفحة.
- **Severity / Priority / Development Effort:** Medium / P2 / M
- **Location / File / Component:** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/reports/page.tsx:158](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/reports/page.tsx:158>)–`:189`؛ [E:/future-kid-main/future-kid-main/packages/ui/src/table.tsx:50](<E:/future-kid-main/future-kid-main/packages/ui/src/table.tsx:50>) و`:84`.
- **Description:** تقرير 5000 طفل يُركّب جدولاً وقوائم جوال معاً. DataTable ينفذ rows.map مرتين؛ إحدى النسختين مخفية بـ CSS فقط. عند حد التقرير البالغ 5000 صف، تُركّب 5000 tr و 5000 بطاقة، إضافة إلى الخلايا وعناصر الوصف، دون pagination أو virtualization.
- **Evidence:** DataTable ينفذ rows.map مرتين؛ إحدى النسختين مخفية بـ CSS فقط. عند حد التقرير البالغ 5000 صف، تُركّب 5000 tr و 5000 بطاقة، إضافة إلى الخلايا وعناصر الوصف، دون pagination أو virtualization.
- **Impact:** تكلفة render و DOM وذاكرة مرتفعة على الجوال والحاسوب حتى مع إخفاء النسخة الأخرى؛ الأثر الفعلي على INP يحتاج قياساً في production build.
- **Recommended Fix:** server pagination من 50 إلى 100 صف؛ تركيب عرض واحد متجاوب أو virtualization عند الحاجة؛ تصدير Excel يستعمل جميع الصفوف خارج DOM.
- **Acceptance Criteria:** بيانات 5000 طفل لا تُركّب أكثر من 200 صف منطقي في DOM ؛ تسجيل profile على جهاز متوسط، مع هدف INP لا يزيد عن 200ms وعدم نمو الذاكرة بلا حدود عند التنقل بين الصفحات.

### FE-015 — طبقة API تدعم AbortSignal ولا تمرره queries

- **Category:** Request lifecycle
- **Classification:** Confirmed Issue. Confirmed implementation omission / Potential wasted network ؛ لا يُثبت سباقاً يستبدل نتائج البحث لأن React Query يفصل query keys.
- **Severity / Priority / Development Effort:** Low / P3 / S
- **Location / File / Component:** [E:/future-kid-main/future-kid-main/apps/web/src/lib/hooks.ts:24](<E:/future-kid-main/future-kid-main/apps/web/src/lib/hooks.ts:24>)–`:25`؛ api.ts:105 ،:124 ؛ session.tsx:86.
- **Description:** طبقة API تدعم AbortSignal ولا تمرره queries. queryFn يتلقى pageParam فقط؛ api يدعم signal ، لكن context.signal لا يُمرر. غالبية useQuery بالصفحات تتبع النمط نفسه.
- **Evidence:** queryFn يتلقى pageParam فقط؛ api يدعم signal ، لكن context.signal لا يُمرر. غالبية useQuery بالصفحات تتبع النمط نفسه.
- **Impact:** طلبات الفلاتر والتنقل وتغيير الحساب تستمر على الشبكة والخادم بعد انتفاء الحاجة إليها، حتى عندما يلغي التطبيق queries.
- **Recommended Fix:** تمرير signal من queryFn إلى api لطلبات القراءة؛ لا اعتماد إلغاء المتصفح كوسيلة لإلغاء mutation مالي على الخادم.
- **Acceptance Criteria:** إلغاء البحث أو التنقل يوقف طلب القراءة السابق؛ لا يظهر toast لـ AbortError ؛ تبقى نتائج آخر query صحيحة.

### SEO-001 — تمييز تعطل CMS عن اختفاء الصفحة والحفاظ على آخر محتوى صالح

- **Category:** Reliability + SEO
- **Classification:** Confirmed Issue. Confirmed code behavior ؛ لم ننفذ انقطاعاً حياً للخدمة.
- **Severity / Priority / Development Effort:** Medium / P2 / M
- **Location / File / Component:** [E:/future-kid-main/future-kid-main/apps/web/src/lib/public-site.ts:17](<E:/future-kid-main/future-kid-main/apps/web/src/lib/public-site.ts:17>)–`:20`؛ site-page.tsx:108–124 ؛ sitemap.ts:12–32.
- **Description:** انقطاع CMS يعيد 200 لمحتوى غير متاح و 404 للصفحات المخصصة. getPublicSite يحول فشل fetch إلى null ؛ معرفة slug المخصص تتطلب site.content قبل فرع عرض التحذير؛ عند تعطل المصدر يُستدعى notFound لصفحة مخصصة. المسارات المعروفة تعرض تحذيراً في استجابة 200 ؛ sitemap يفقد الصفحات المخصصة إذا فشل المصدر.
- **Evidence:** getPublicSite يحول فشل fetch إلى null ؛ معرفة slug المخصص تتطلب site.content قبل فرع عرض التحذير؛ عند تعطل المصدر يُستدعى notFound لصفحة مخصصة. المسارات المعروفة تعرض تحذيراً في استجابة 200 ؛ sitemap يفقد الصفحات المخصصة إذا فشل المصدر.
- **Impact:** انقطاع مؤقت قد يبدو حذفاً للصفحات المخصصة للزائر ومحرك البحث؛ يمكن فهرسة صفحة التحذير مكان المحتوى.
- **Recommended Fix:** الاحتفاظ بآخر public snapshot صالح مع سياسة stale-on-error ؛ تمييز تعطل المصدر عن عدم وجود الصفحة؛ 503 و Retry-After عند تعطل المصدر دون snapshot ؛ منع نشر sitemap مبتور.
- **Acceptance Criteria:** محاكاة CMS offline في بيئة معزولة لا تحول published custom URL إلى 404 ؛ يعود محتوى سابق محدد الصلاحية أو 503 ؛ يحافظ sitemap على آخر عناوين سليمة.

### FIN-001 — إجماليات كشف الطالب محسوبة من أحدث 200 صف فقط

- **Category:** Financial correctness / API / Scalability
- **Classification:** Confirmed Issue. **Confirmed Issue (static)**
- **Severity / Priority / Development Effort:** High / P1 / M
- **Location / File / Component:** `GET /api/finance/students/:studentId/statement`، [finance.ts](E:/future-kid-main/future-kid-main/apps/api/src/modules/finance.ts:141) و[aggregation](E:/future-kid-main/future-kid-main/apps/api/src/modules/finance.ts:734).
- **Description:** إجماليات كشف الطالب محسوبة من أحدث 200 صف فقط. queries invoices/payments تحمل `LIMIT 200` مستقلين؛ billed/paid/outstanding/received/unallocated كلها `.reduce()` على هذه القوائم فقط، بدون `truncated` أو cursor. حد القوائم يُطبَّق أيضًا على totals.
- **Evidence:** queries invoices/payments تحمل `LIMIT 200` مستقلين؛ billed/paid/outstanding/received/unallocated كلها `.reduce()` على هذه القوائم فقط، بدون `truncated` أو cursor. حد القوائم يُطبَّق أيضًا على totals.
- **Impact:** بعد 201+ invoice أو payment يصبح إجمالي الالتزامات/القبض غير شامل؛ reversal في أحدث القائمة قد لا يقابله original payment الذي خرج منها، فتتأثر unallocated. ليس ادعاء أن بيانات اليوم تجاوزت 200.
- **Recommended Fix:** SQL aggregate شامل لنفس نطاق المؤسسة/الطفل منفصل عن pagination ؛ أضف `nextCursor`/count لقوائم التاريخ؛ لا تستخدم capped rows لحساب totals.
- **Acceptance Criteria:** fixture مع 250 invoices و 250 payments/reversals يعطي نفس إجمالي ledger SQL ؛ paging لا يغير totals ؛ لا توجد صفوف مكررة/مفقودة بين الصفحات.

### FIN-002 — توليد الفاتورة الشهرية يعتمد على NOT EXISTS دون uniqueness

- **Category:** Billing / Concurrency
- **Classification:** Potential Risk. **Potential Risk (concurrency; missing invariant confirmed statically)**
- **Severity / Priority / Development Effort:** High / P1 / M
- **Location / File / Component:** `POST /api/finance/invoices/generate`، [finance.ts](E:/future-kid-main/future-kid-main/apps/api/src/modules/finance.ts:132)، [route](E:/future-kid-main/future-kid-main/apps/api/src/modules/finance.ts:285)، [schema](E:/future-kid-main/future-kid-main/packages/db/migrations/0005_finance.sql:10).
- **Description:** توليد الفاتورة الشهرية يعتمد على NOT EXISTS دون uniqueness. `INSERT … SELECT … NOT EXISTS` يختبر `fee_type='tuition' AND description=$3`، بدون row/advisory lock أو billing-period UNIQUE index. invoices لها PK و`UNIQUE(organization_id,id)` فقط. التكرار المتسلسل يتجنب الإضافة؛ التزامن غير محمي بالـ NOT EXISTS وحدها في READ COMMITTED.
- **Evidence:** `INSERT … SELECT … NOT EXISTS` يختبر `fee_type='tuition' AND description=$3`، بدون row/advisory lock أو billing-period UNIQUE index. invoices لها PK و`UNIQUE(organization_id,id)` فقط. التكرار المتسلسل يتجنب الإضافة؛ التزامن غير محمي بالـ NOT EXISTS وحدها في READ COMMITTED.
- **Impact:** طلبا generate متزامنان قد يريان غياب الفواتير ويصدران فاتورتين للطفل/الشهر.
- **Recommended Fix:** explicit billing_period + invoice source ؛ UNIQUE partial key `(organization_id,student_id,fee_type,billing_period)` للتوليد الدوري، `ON CONFLICT DO NOTHING`؛ migration مدروسة للبيانات الحالية؛ lock branch+month يمكن أن يكون دعمًا إضافيًا.
- **Acceptance Criteria:** 10 concurrent generates على test DB مخصصة لاحقًا → فاتورة واحدة لكل طالب وفترة؛ إعادة الطلب ترجع created=0 ؛ فواتير يدوية مستقلة لا تتعطل.

### FIN-005 — cursor المصروفات لا يطابق ترتيب القائمة، فتُتخطى سجلات صحيحة

- **Category:** Financial list / Pagination
- **Classification:** Confirmed Issue. **Confirmed Issue (static + pure in-memory reproduction)**
- **Severity / Priority / Development Effort:** High / P1 / S
- **Location / File / Component:** `GET /api/finance/expenses`، [query](E:/future-kid-main/future-kid-main/apps/api/src/modules/finance.ts:89) و[cursor](E:/future-kid-main/future-kid-main/apps/api/src/modules/finance.ts:558).
- **Description:** cursor المصروفات لا يطابق ترتيب القائمة، فتُتخطى سجلات صحيحة. `ORDER BY spent_on DESC, created_at DESC, id DESC`، بينما cursor يحمل `(created_at,id)` فقط و WHERE يقارن هذا الزوج. لا يحمل `spent_on`، وهو أول مفتاح ترتيب.
- **Evidence:** `ORDER BY spent_on DESC, created_at DESC, id DESC`، بينما cursor يحمل `(created_at,id)` فقط و WHERE يقارن هذا الزوج. لا يحمل `spent_on`، وهو أول مفتاح ترتيب. مثال ذاكرة فقط: A(spent 5 أكتوبر، created 1 أكتوبر)، B(spent 4 أكتوبر، created 5 أكتوبر)، C(spent 3 أكتوبر، created 30 سبتمبر). الترتيب الصحيح A ثم B ثم C. صفحة بحجم 1 تعيد A ، لكن created_at < created(A) يعيد C ويتخطى B. لم يُكتب هذا المثال إلى قاعدة البيانات.
- **Impact:** المحاسب قد لا يرى مصروفًا عبر pagination عند إدخال مصروف بتاريخ قديم/مختلف عن يوم التسجيل؛ financial summary المنفصل لا يتأثر بهذا المثال، لكن القائمة لا تعرض كل ledger entries.
- **Recommended Fix:** cursor مشفر/validated يحمل `(spentOn,createdAt,id)`؛ predicate tuple وترتيب ORDER BY مطابقان بالكامل؛ index يتبع نفس أعمدة order وفق EXPLAIN.
- **Acceptance Criteria:** fixture مع 20 backdated expenses ، تواريخ متساوية و IDs مختلفة؛ traversal بكل page sizes1/2/5 يعيد نفس full sorted IDs مرة واحدة، بلا skip/duplicate ؛ رفض malformed cursor400.

### FIN-003 — race بين credit note وتسوية invoice

- **Category:** Financial invariant / DB
- **Classification:** Potential Risk. **Potential Risk (concurrency; code path documented)**
- **Severity / Priority / Development Effort:** High / P1 / M
- **Location / File / Component:** [credit note route](E:/future-kid-main/future-kid-main/apps/api/src/modules/finance.ts:315)، [DB reversal trigger](E:/future-kid-main/future-kid-main/packages/db/migrations/0005_finance.sql:115)، [allocation lock](E:/future-kid-main/future-kid-main/packages/db/migrations/0005_finance.sql:202).
- **Description:** race بين credit note وتسوية invoice. API يقرأ outstanding ثم يقارنه قبل `INSERT`. DB invoice reversal acquires invoice lock لكنه يفحص `Σcredit ≤ original amount` فقط، ولا يعيد فحص paid allocations/outstanding. Allocation trigger يفحص billed/paid تحت نفس invoice lock.
- **Evidence:** API يقرأ outstanding ثم يقارنه قبل `INSERT`. DB invoice reversal acquires invoice lock لكنه يفحص `Σcredit ≤ original amount` فقط، ولا يعيد فحص paid allocations/outstanding. Allocation trigger يفحص billed/paid تحت نفس invoice lock.
- **Impact:** سيناريو محتمل لم يُنفذ: credit note يقرأ 100 غير مسددة؛ payment يسدد 100 ويعمل commit ؛ credit INSERT يأخذ القفل بعد ذلك ويقبل-100 لأن trigger يقارن الائتمان بأصل الفاتورة فقط. يصبح billed=0 و paid=100. القفل يأتي بعد precheck ولا يعيد فحص الرصيد الحالي.
- **Recommended Fix:** تحقق DB invariant `credited + allocated ≤ original invoice amount` داخل trigger بعد نفس lock ، أو acquire invoice lock قبل قراءة الرصيد مع invariant DB كدفاع إضافي.
- **Acceptance Criteria:** concurrent payment/credit في الاتجاهين لا يسمح ب negative outstanding ؛ طلب زائد يعيد 409/422 ؛ query invariant على test ledger تعيد صفر مخالفات. لا يُشغَّل هذا الاختبار على DB الحالية أثناء audit.

### FIN-004 — أوامر قبض/مصروف/payout بلا idempotency key

- **Category:** API design / Finance
- **Classification:** Potential Risk. **Potential Risk (retry failure mode; API contract gap confirmed)**
- **Severity / Priority / Development Effort:** High / P1 / M
- **Location / File / Component:** [payment creation](E:/future-kid-main/future-kid-main/apps/api/src/modules/finance.ts:405)، [expense creation](E:/future-kid-main/future-kid-main/apps/api/src/modules/finance.ts:585)، [payout](E:/future-kid-main/future-kid-main/apps/api/src/modules/payroll.ts:339)، [payment schema](E:/future-kid-main/future-kid-main/packages/shared/src/finance.ts:79).
- **Description:** أوامر قبض/مصروف/payout بلا idempotency key. كل POST ينشئ UUID جديدًا؛ لا Idempotency-Key header/store/request hash أو unique operation key. `reference` نص افتراضي فارغ وغير unique. advisory locks تمنع over-allocation لكنها لا تمنع تكرار إدخال القبض غير الموزع أو مصروف.
- **Evidence:** كل POST ينشئ UUID جديدًا؛ لا Idempotency-Key header/store/request hash أو unique operation key. `reference` نص افتراضي فارغ وغير unique. advisory locks تمنع over-allocation لكنها لا تمنع تكرار إدخال القبض غير الموزع أو مصروف.
- **Impact:** timeout بعد commit ثم إعادة المحاولة قد يكرر سجل المال أو يترك credit زائد. هذه ليست gateway double-charge مثبتة؛ التطبيق يسجل payments.
- **Recommended Fix:** idempotency على كتابة الأموال scoped organization+actor+operation ؛ hash canonical payload ؛ persistence في نفس transaction ، ترجع response السابق؛ conflicting same-key payload →409.
- **Acceptance Criteria:** 20 إعادة لنفس المفتاح ومنها concurrent → transaction واحدة ونفس ID ؛ payload مختلف لنفس المفتاح 409 ؛ audit entry واحدة؛ مفتاح جديد يسمح بعملية مقصودة جديدة.

### BE-001 — enqueue ملف قد ينتظر Redis بلا حد في request path

- **Category:** Background jobs / Resilience
- **Classification:** Potential Risk. **Potential Risk (availability; configuration gap confirmed)**
- **Severity / Priority / Development Effort:** High / P1 / S
- **Location / File / Component:** [queue.ts](E:/future-kid-main/future-kid-main/apps/api/src/files/queue.ts:14)، [upload waits](E:/future-kid-main/future-kid-main/apps/api/src/modules/files.ts:141).
- **Description:** enqueue ملف قد ينتظر Redis بلا حد في request path. queue producer نفسه `maxRetriesPerRequest:null` ثم `await queue.add()` دون timeout/abort ؛ BullMQ worker يحتاج unlimited retries ، producer داخل HTTP لا يحتاجها. توجد آلية notification queue ذات maxRetries=1/deadline5s لكنها غير مستخدمة هنا.
- **Evidence:** queue producer نفسه `maxRetriesPerRequest:null` ثم `await queue.add()` دون timeout/abort ؛ BullMQ worker يحتاج unlimited retries ، producer داخل HTTP لا يحتاجها. توجد آلية notification queue ذات maxRetries=1/deadline5s لكنها غير مستخدمة هنا.
- **Impact:** انقطاع Redis بين rate-limit/upload/enqueue يحتجز الطلب وال buffer ؛ catch الذي يغير scan_status قد لا يصل إليه بسرعة، ويتبعه orphan/pending behavior.
- **Recommended Fix:** producer fail-fast ب connectTimeout/maxRetries bounded و enqueue deadline ؛ outbox أو compensation/reconciliation للملف وال job ؛ تحقق أن status compensation يتم بسياق يسمح بـ UPDATE ، لأن teacher/accountant upload policies لا تمنحهما UPDATE files.
- **Acceptance Criteria:** Redis غير متاح أثناء enqueue → جواب 503 خلال≤5 ث مع status قابل للاسترداد؛ عودة Redis تعالج/تعيد scan مرة واحدة؛ لا pending صامتة ولا promises غير محدودة.

### SEC-001 — دعم key versions موجود في المكتبة لكنه غير موصل إلى API/worker

- **Category:** Cryptographic lifecycle
- **Classification:** Confirmed Issue. **Confirmed Issue (rotation capability gap); consequence conditional on key replacement**
- **Severity / Priority / Development Effort:** High / P1 / M
- **Location / File / Component:** [app.ts](E:/future-kid-main/future-kid-main/apps/api/src/app.ts:62)، [worker](E:/future-kid-main/future-kid-main/apps/worker/src/main.ts:29)، [cipher](E:/future-kid-main/future-kid-main/packages/db/src/crypto.ts:38).
- **Description:** دعم key versions موجود في المكتبة لكنه غير موصل إلى API/worker. كلاهما `currentVersion:1, keys:{1:keyFromBase64(DATA_ENCRYPTION_KEY)}`؛ لا keyring configuration أو re-encryption job ؛ `needsRotation` غير مستخدم في callers المقروءين.
- **Evidence:** كلاهما `currentVersion:1, keys:{1:keyFromBase64(DATA_ENCRYPTION_KEY)}`؛ لا keyring configuration أو re-encryption job ؛ `needsRotation` غير مستخدم في callers المقروءين.
- **Impact:** تغيير env key مباشرة يبقي ciphertext معلّمًا v1 ويجعل health/national IDs/TOTP/queued emails القديمة غير قابلة للفك بالمفتاح الجديد؛ إبقاء المفتاح بلا خطة يصعّب التعامل مع compromise.
- **Recommended Fix:** KEYRING متوافق API/worker مع current version configurable ، old versions read-only ، migration worker resumable يغير row ciphertext/AAD بأمان؛ backup keys و rotation runbook.
- **Acceptance Criteria:** v1 data تُقرأ بعد تفعيل v2 ؛ كل write جديد v2 ؛ batch rotation idempotent وقابل للاستئناف؛ count(v1)=0 ثم retirer v1 بعد queue/backup retention ؛ TOTP/رسائل قديمة لا تنقطع. يتفق ذلك مع [OWASP Key Management](https://cheatsheetseries.owasp.org/cheatsheets/Key_Management_Cheat_Sheet.html).

### BE-002 — handover اليدوي للحساب يحتاج CLI وحالة التسليم مخفية في إعادة الإصدار

- **Category:** Account onboarding / API
- **Classification:** Confirmed Issue. **Confirmed Issue (workflow/API feedback gap)**
- **Severity / Priority / Development Effort:** Medium / P2 / S
- **Location / File / Component:** [notifier](E:/future-kid-main/future-kid-main/apps/api/src/notify.ts:38)، [no email fallback](E:/future-kid-main/future-kid-main/apps/api/src/notify.ts:92)، [queue fallback](E:/future-kid-main/future-kid-main/apps/api/src/notify.ts:115)، [user links response](E:/future-kid-main/future-kid-main/apps/api/src/modules/users.ts:390).
- **Description:** handover اليدوي للحساب يحتاج CLI وحالة التسليم مخفية في إعادة الإصدار. manual/no-email/queue-failure تُرجع manual بلا handover URL في dashboard ؛ raw token لا يُحفظ خارج الاختبار. `/users/:id/links` يعيد expiresAt فقط رغم أن service يعيد delivery. يوجد CLI صالح `activation-link` و`password-reset-link` في [cli.ts](E:/future-kid-main/future-kid-main/apps/api/src/cli.ts:144)، يعيد إصدار رابط جديد؛ لذلك ليست استحالة تفعيل الحساب.
- **Evidence:** manual/no-email/queue-failure تُرجع manual بلا handover URL في dashboard ؛ raw token لا يُحفظ خارج الاختبار. `/users/:id/links` يعيد expiresAt فقط رغم أن service يعيد delivery. يوجد CLI صالح `activation-link` و`password-reset-link` في [cli.ts](E:/future-kid-main/future-kid-main/apps/api/src/cli.ts:144)، يعيد إصدار رابط جديد؛ لذلك ليست استحالة تفعيل الحساب.
- **Impact:** الإدارة تحتاج تدخل operator للوصول إلى CLI ، والـ reissue screen لا تميز emailed/queued/manual ؛ مستخدم phone-only ليس لديه رحلة مكتملة ذاتيًا من dashboard.
- **Recommended Fix:** أعِد delivery بكل endpoints ؛ handover مع authorization/re-auth/session audit ومرة واحدة أو قناة OTP/رسالة آمنة؛ وضح CLI fallback عندما لا تتوفر قناة، ولا تعرض URLs داخل logs.
- **Acceptance Criteria:** manual result يبين instruction/action قابلة للتنفيذ؛ staff يعرف عدم إرسال بريد؛ إعادة الإصدار لا توحي email sent ؛ token لا يُعرض ل role غير مخول ولا يُنسخ في logs.

### SEC-002 — سلطة revocation موزعة بين PostgreSQL و Redis دون fallback موثوق

- **Category:** Session lifecycle
- **Classification:** Potential Risk. **Potential Risk (partial failure/recovery)**
- **Severity / Priority / Development Effort:** High / P1 / M
- **Location / File / Component:** [logout](E:/future-kid-main/future-kid-main/apps/api/src/auth/service.ts:524)، [password change](E:/future-kid-main/future-kid-main/apps/api/src/auth/service.ts:573)، [revocation store](E:/future-kid-main/future-kid-main/apps/api/src/auth/revocation.ts:23)، [request authentication](E:/future-kid-main/future-kid-main/apps/api/src/auth/middleware.ts:58).
- **Description:** سلطة revocation موزعة بين PostgreSQL و Redis دون fallback موثوق. DB sessions revoke commits أولًا ثم Redis marker ؛ authenticate checks Redis marker فقط ثم active user context ، ولا يقرأ session family DB. Redis `multi().exec()` results لا تُفحص للأخطاء الفردية.
- **Evidence:** DB sessions revoke commits أولًا ثم Redis marker ؛ authenticate checks Redis marker فقط ثم active user context ، ولا يقرأ session family DB. Redis `multi().exec()` results لا تُفحص للأخطاء الفردية.
- **Impact:** إذا فشل وضع marker بعد DB commit أو فقد Redis marker ثم عاد متاحًا، يمكن JWT قديم لحساب ما زال active العمل حتى انتهاء access TTL (الافتراضي 600 ث) رغم logout/password reset. أثناء outage نفسه الطلبات fail closed ، وهذه نقطة جيدة. Compose AOF يقلل loss risk لكنه لا يجعل commit بين المخزنين atomic.
- **Recommended Fix:** DB-authoritative session version/family validity check أو durable outbox لمؤشرات invalidation مع fallback DB عند الشك؛ تحقق exec result ؛ لا تعتبر missing Redis marker دائمًا دليل valid بعد recovery.
- **Acceptance Criteria:** injected marker-write failure + Redis restart ثم recovery لا يقبل revoked access token ؛ logout/password-reset response يصف النتيجة بدقة؛ لا يعود token للعمل بعد الخدمة. مرجع [OWASP Session Management](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html).

### SEC-003 — contract bearer token في path غير محجوب صراحةً في Sentry

- **Category:** Sensitive token exposure
- **Classification:** Potential Risk. **Potential Risk (deployment/integration; no telemetry captured)**
- **Severity / Priority / Development Effort:** Medium / P2 / S
- **Location / File / Component:** [contract URL](E:/future-kid-main/future-kid-main/apps/api/src/modules/contracts.ts:160)، [Sentry scrub](E:/future-kid-main/future-kid-main/packages/node/src/sentry.ts:31).
- **Description:** contract bearer token في path غير محجوب صراحةً في Sentry. public contract URL يحمل raw token في path `/api/public/contracts/:token`. request logger يحجبه عبر `maskUrl`، بينما beforeSend يحذف query_string/cookies/data لكن لا يحجب request.url path ؛ تعطيل `urlQueryParams` لا يعبر عن path token.
- **Evidence:** public contract URL يحمل raw token في path `/api/public/contracts/:token`. request logger يحجبه عبر `maskUrl`، بينما beforeSend يحذف query_string/cookies/data لكن لا يحجب request.url path ؛ تعطيل `urlQueryParams` لا يعبر عن path token.
- **Impact:** عند تفعيل Sentry وتسجيل error متعلق بمسار share contract ، integration قد يلحق URL يحوي bearer link. لا توجد DSN/production telemetry راجَعناها ولا يُعلن أنه تسرب فعلي.
- **Recommended Fix:** scrub event.request.url و breadcrumbs/spans/exception URL strings بنفس helper مع allowlist ؛ synthetic telemetry regression test دون outbound transport.
- **Acceptance Criteria:** synthetic error على contract route ب token وهمي لا يحتوي envelope النهائي على token في أي field ؛ requestId والمسار normalized يبقيان صالحين للتشخيص.

### PERF-001 — uploads buffered في RAM دون حد aggregate concurrency

- **Category:** Upload performance / Availability
- **Classification:** Potential Risk. **Potential Risk (capacity)**
- **Severity / Priority / Development Effort:** Medium / P2 / M
- **Location / File / Component:** [multer](E:/future-kid-main/future-kid-main/apps/api/src/modules/files.ts:30)، [S3 buffering](E:/future-kid-main/future-kid-main/packages/files/src/storage.ts:86)، [password wait queue](E:/future-kid-main/future-kid-main/apps/api/src/auth/password.ts:29).
- **Description:** uploads buffered في RAM دون حد aggregate concurrency. كل upload يصل إلى 15MiB داخل memoryStorage ؛ storage.get يعيد كامل Buffer ؛ لا semaphore لل uploads/inflight aggregate bytes. Global IP request rate هو عدد طلبات وليس memory admission control. hash concurrency محدود لكن انتظار hashes array بلا max backlog.
- **Evidence:** كل upload يصل إلى 15MiB داخل memoryStorage ؛ storage.get يعيد كامل Buffer ؛ لا semaphore لل uploads/inflight aggregate bytes. Global IP request rate هو عدد طلبات وليس memory admission control. hash concurrency محدود لكن انتظار hashes array بلا max backlog.
- **Impact:** 100 uploads عند الحجم الأقصى تحتاج نظريًا≥1.5GiB قبل copies/processing ؛ النتيجة الفعلية تعتمد replica memory/traffic ولم تُقَس. queue stall يضاعف أثر الطلبات المحتجزة.
- **Recommended Fix:** bounded per-actor+replica inflight uploads ، streaming quarantine/direct signed upload عبر bucket محدد مع finalization checks ، max queue depth لل hash jobs مع 503/Retry-After ؛ retain existing MIME/sanitization checks.
- **Acceptance Criteria:** load test آمن على fixture لاحقًا (مثلاً 50 parallel15MiB) لا يتجاوز memory budget المحدد ولا يؤثر p95 read API فوق budget ؛ saturation returns429/503 ؛ orphan quarantine cleanup موثق.

### DB-001 — اليوم المالي لا يستخدم timezone المؤسسة في جميع المسارات

- **Category:** Financial dates / Reports
- **Classification:** Confirmed Issue. **Confirmed Issue (inconsistent implementation); runtime effect conditional on DB timezone**
- **Severity / Priority / Development Effort:** Medium / P2 / S
- **Location / File / Component:** [invoice overdue view](E:/future-kid-main/future-kid-main/packages/db/migrations/0005_finance.sql:244)، [org day helper](E:/future-kid-main/future-kid-main/apps/api/src/http/kit.ts:63)، [finance defaults](E:/future-kid-main/future-kid-main/apps/api/src/modules/finance.ts:601).
- **Description:** اليوم المالي لا يستخدم timezone المؤسسة في جميع المسارات. `invoice_balances.overdue = due_on < current_date`، بينما attendance/report aging يستخدم `(now() AT TIME ZONE organization.timezone)::date`؛ expense/credit note default dates أيضًا current_date. provisioning default Africa/Cairo ؛ لم يُفحص timezone الحي للـ DB.
- **Evidence:** `invoice_balances.overdue = due_on < current_date`، بينما attendance/report aging يستخدم `(now() AT TIME ZONE organization.timezone)::date`؛ expense/credit note default dates أيضًا current_date. provisioning default Africa/Cairo ؛ لم يُفحص timezone الحي للـ DB.
- **Impact:** إذا DB UTC ، الفترة بين منتصف ليل القاهرة ومنتصف ليل UTC قد تختلف overdue counts/aging وتاريخ expense الافتراضي. في multi-timezone organizations لا يمكن DB global timezone أن يلائم الكل.
- **Recommended Fix:** موحد organization-local calendar date في views/defaults/API ؛ احتفظ timestampsUTC للأحداث مع display المحلي.
- **Acceptance Criteria:** frozen clocks حول Cairo midnight و DST boundaries تعطي نفس overdue state في dashboard/list/aging ؛ expense date=org-local date ؛ مؤسسة ثانية timezone مختلفة تعمل بنفس DB.

### DB-002 — runtime app_user مُنح partition DDL عبر SECURITY DEFINER

- **Category:** DB privilege boundaries
- **Classification:** Potential Risk. **Potential Risk (least privilege; grant confirmed)**
- **Severity / Priority / Development Effort:** Medium / P2 / S
- **Location / File / Component:** [partition helper](E:/future-kid-main/future-kid-main/packages/db/migrations/0001_extensions_and_helpers.sql:170)، [grant](E:/future-kid-main/future-kid-main/packages/db/migrations/0001_extensions_and_helpers.sql:222).
- **Description:** runtime app_user مُنح partition DDL عبر SECURITY DEFINER. SECURITY DEFINER function ينشئ partitions لأي passed partitioned table ؛ `app_user` له EXECUTE ، بينما deploy runbook يصف owner-only maintenance. فحص الفترة يقيد `p_to ≤ now+5years` و`to≥from` لكنه لا يقيد lower bound أو span/max number of partitions.
- **Evidence:** SECURITY DEFINER function ينشئ partitions لأي passed partitioned table ؛ `app_user` له EXECUTE ، بينما deploy runbook يصف owner-only maintenance. فحص الفترة يقيد `p_to ≤ now+5years` و`to≥from` لكنه لا يقيد lower bound أو span/max number of partitions.
- **Impact:** من يحمل runtime DB credentials لديه indirect DDL وتأثير availability يتجاوز CRUD ؛ ليس exploit HTTP مثبتًا ولا SQLi مثبتًا. طلب from قديم جدًا يوسع loops/DDL.
- **Recommended Fix:** grant فقط dedicated maintenance role/owner ، allowlist four known parent tables ، bounded span/count ، owner-safe search_path كما هو؛ أبقِ runtime DB role بلا DDL.
- **Acceptance Criteria:** استدعاء app_user يرجع permission denied ؛ دور الصيانة ينشئ partitions للجداول المعتمدة فقط، ضمن الحد المسموح للفترة؛ المدى التاريخي المفرط مرفوض؛ migrations الحالية تعمل.

### DX-001 — منع الاختبارات من الاتصال بقاعدة غير مخصصة للاختبار

- **Category:** QA / Developer Experience / Data safety
- **Classification:** Confirmed Issue. Confirmed Issue (غياب guard ثابت)؛ فقدان بيانات فعلي لم يُختبر ولم يُلاحظ.
- **Severity / Priority / Development Effort:** High / P0 / S
- **Location / File / Component:** [packages/db/test/global-setup.ts:9–12](<E:/future-kid-main/future-kid-main/packages/db/test/global-setup.ts:9>)؛ [packages/db/src/migrate.ts:159–167](<E:/future-kid-main/future-kid-main/packages/db/src/migrate.ts:159>)؛ [apps/api/test/helpers.ts:15–21](<E:/future-kid-main/future-kid-main/apps/api/test/helpers.ts:15>)؛ [apps/worker/test/worker.test.ts:12](<E:/future-kid-main/future-kid-main/apps/worker/test/worker.test.ts:12>)؛ [packages/db/src/cli.ts:15–22,49–51](<E:/future-kid-main/future-kid-main/packages/db/src/cli.ts:15>).
- **Description:** أدوات الاختبار لا تضمن أن قاعدة البيانات Disposable. global setup يمرر TEST_MIGRATION_DATABASE_URL مباشرة إلى resetDatabase الذي ينفذ DROP SCHEMA public/app CASCADE بلا تحقق اسم القاعدة. API و worker helpers يقبلان DATABASE_URL العادي fallback إذا TEST_DATABASE_URL غائب. CLI يكتفي APP_ENV local/test. بالمقابل e2e-prepare.ts:37–38 يتحقق suffix _e2e ؛ الفجوة ليست افتراضاً عامًا.
- **Evidence:** global setup يمرر TEST_MIGRATION_DATABASE_URL مباشرة إلى resetDatabase الذي ينفذ DROP SCHEMA public/app CASCADE بلا تحقق اسم القاعدة. API و worker helpers يقبلان DATABASE_URL العادي fallback إذا TEST_DATABASE_URL غائب. CLI يكتفي APP_ENV local/test. بالمقابل e2e-prepare.ts:37–38 يتحقق suffix _e2e ؛ الفجوة ليست افتراضاً عامًا.
- **Impact:** خطأ إعداد أو تشغيل pnpm test من shell له env مختلفة قد يمحو أو يلوث قاعدة حقيقية. setup الحالي يولد futurekid_test كما يجب، لكنه ليس barrier عند env custom.
- **Recommended Fix:** shared test-target guard قبل إنشاء connection: أسماء قواعد allowlisted _test/_e2e ، رفض DATABASE_URL fallback ، التأكد runtime و migration URL لنفس disposable host/database وال role المتوقع؛ اجعل resetDatabase يتطلب purpose/explicit allowed target للـ test path. CLI local reset يملك آلية منفصلة واضحة لا تُستعمل تلقائياً في tests.
- **Acceptance Criteria:** مع missing TEST_DATABASE_URL أو URL مستقبلية/production-like يفشل test bootstrap قبل استدعاء pg ؛ مع owner/runtime mismatch يفشل؛ unit regressions تثبت no connect/no DROP ؛ المسارات السليمة تعمل على قاعدة disposable. لا تختبر الرفض بالاتصال بقاعدة إنتاج.

### SEC-004 — استبعاد البيانات الخاصة وملفات الدخول من Docker build context

- **Category:** Security / Deployment
- **Classification:** Potential Risk. Confirmed configuration gap; exposure potential. لم يثبت تسريب في runtime image.
- **Severity / Priority / Development Effort:** High / P1 / S
- **Location / File / Component:** [.dockerignore:1–12](<E:/future-kid-main/future-kid-main/.dockerignore:1>)؛ [infra/docker/web.Dockerfile:11](<E:/future-kid-main/future-kid-main/infra/docker/web.Dockerfile:11>)؛ [infra/docker/node-service.Dockerfile:16,23](<E:/future-kid-main/future-kid-main/infra/docker/node-service.Dockerfile:16>)؛ [infra/docker/migrate.Dockerfile:14,20](<E:/future-kid-main/future-kid-main/infra/docker/migrate.Dockerfile:14>)؛ [.gitignore:67,71,79–80](<E:/future-kid-main/future-kid-main/.gitignore:67>).
- **Description:** البيانات المحلية الخاصة تدخل Docker build context/cache. COPY . . مع تجاهل env ولكن بلا **/.data أو e2e/.auth أو backups/*.dump أو test-results. وجود .data و apps/api/.data و apps/web/e2e/.auth و test-results تحقق بالأسماء فقط؛ محتواها لم يُفتح. README/docs يحددان .data لتخزين خاص/activation instructions و.auth ل credentials synthetic.
- **Evidence:** COPY . . مع تجاهل env ولكن بلا **/.data أو e2e/.auth أو backups/*.dump أو test-results. وجود .data و apps/api/.data و apps/web/e2e/.auth و test-results تحقق بالأسماء فقط؛ محتواها لم يُفتح. README/docs يحددان .data لتخزين خاص/activation instructions و.auth ل credentials synthetic.
- **Impact:** build محلي/remote يرسل ملفات خاصة إلى daemon/builder وتدخل cached intermediate layers ؛ gitignore لا يحمي Docker context.
- **Recommended Fix:** استبعاد **/.data ، **/e2e/.auth ، **/test-results ، **/playwright-report ، backups ، **/*.dump ، lighthouse و capture artifacts ؛ يفضل COPY allowlist أو build context مصغر.
- **Acceptance Criteria:** ملفات marker وهمية داخل تلك المجلدات لا تدخل context/intermediate/runtime images ؛ source/public/migrations لا تزال تصل ويجتاز Compose smoke.

### QA-003 — نجاح صفحات عامة لا يثبت جودة الشاشات الحساسة

- **Category:** QA / Accessibility / Responsive / Performance
- **Classification:** Confirmed Issue. Confirmed test-scope gap ؛ جودة السيناريوهات غير المختبرة ليست فاشلة بالافتراض.
- **Severity / Priority / Development Effort:** Medium / P2 / M
- **Location / File / Component:** [apps/web/lighthouserc.cjs:10–35](<E:/future-kid-main/future-kid-main/apps/web/lighthouserc.cjs:10>)؛ [apps/web/playwright.config.ts:30–40](<E:/future-kid-main/future-kid-main/apps/web/playwright.config.ts:30>)؛ [apps/web/e2e/mobile.spec.ts:4–39](<E:/future-kid-main/future-kid-main/apps/web/e2e/mobile.spec.ts:4>)؛ [apps/web/e2e/site.spec.ts:3–19](<E:/future-kid-main/future-kid-main/apps/web/e2e/site.spec.ts:3>).
- **Description:** Lighthouse desktop واحد ل public/login ؛ browser engine واحد؛ mobile smoke محدود. اختبار اسمه accessible لا يقيس سوى lang/dir/H1/nav/no pageerror.
- **Evidence:** Lighthouse desktop واحد ل public/login ؛ browser engine واحد؛ mobile smoke محدود. اختبار اسمه accessible لا يقيس سوى lang/dir/H1/nav/no pageerror.
- **Impact:** regressions في keyboard/focus/modal/error announcement/finance forms/Safari أو performance signed-in قد تمر CI.
- **Recommended Fix:** role fixtures production build لشاشات student wizard/attendance/finance/payroll و portal child ؛ axe automated + keyboard focus/Tab/Escape وال screen-reader manual ؛ mobile/tablet matrix (320/390/768/1280)، WebKit للمسارات الرئيسية؛ signed-in Lighthouse أو synthetic traces ببيانات وهمية.
- **Acceptance Criteria:** صفر serious/critical axe violations على المسارات المحددة؛ كل modal keyboard reachable/trap/return focus ؛ form errors announced ؛ لا overflow عند عروض matrix ؛ critical journey يعمل Chromium و WebKit. لا تعد ذلك شهادة WCAG كاملة.

### QA-004 — لا توجد Coverage نسبة مقاسة أو اختبارات UI component مستقلة

- **Category:** QA / Maintainability
- **Classification:** Confirmed Issue. Confirmed coverage measurement gap ؛ الاختبارات الموجودة ليست غائبة.
- **Severity / Priority / Development Effort:** Medium / P2 / M
- **Location / File / Component:** [apps/api/vitest.config.ts:3–8](<E:/future-kid-main/future-kid-main/apps/api/vitest.config.ts:3>)؛ [packages/db/vitest.config.ts:3–12](<E:/future-kid-main/future-kid-main/packages/db/vitest.config.ts:3>)؛ [apps/web/package.json:6–15](<E:/future-kid-main/future-kid-main/apps/web/package.json:6>)؛ [.github/workflows/ci.yml:66](<E:/future-kid-main/future-kid-main/.github/workflows/ci.yml:66>).
- **Description:** لا توجد Coverage نسبة مقاسة أو اختبارات UI component مستقلة. 
- **Evidence:** إعدادات الاختبار والمصادر المرتبطة في Location هي دليل هذه الفجوة؛ لم يثبت أثر تشغيلي إضافي.
- **Impact:** عدد الاختبارات الكبير لا يبين branch gaps أو تغطية money/session/retry ؛ form logic أصعب في regression isolation.
- **Recommended Fix:** baseline V8 coverage لـ logic القابلة للعزل، branch metrics للمكونات الحرجة API auth/finance/files/shared ؛ اختبارات behavior صغيرة لل forms/hooks ذات bugs فعلية. لا تكتب اختبارات تعكس implementation ولا تستخدم 95% arbitrary whole-repo.
- **Acceptance Criteria:** تقرير branch/line/function by package محفوظ CI ، threshold يحدد بعد baseline لمنع decline ، سيناريوهات boundary/retry/concurrency/errors واضحة. لا نحول functional completion إلى coverage.

### OPS-005 — Production readiness غير مثبتة لخدمات المزود والتعافي والحمل

- **Category:** Deployment / Operations / Scalability
- **Classification:** Potential Risk. Potential Risk / release gate (ليس absent architecture أو bug مؤكد).
- **Severity / Priority / Development Effort:** High / P1 / M
- **Location / File / Component:** [docs/completion-report.md:134–142](<E:/future-kid-main/future-kid-main/docs/completion-report.md:134>)؛ `docker-compose.yml:18–23,93–95`؛ [docs/runbooks/deploy.md:31–43,102–105,128–155](<E:/future-kid-main/future-kid-main/docs/runbooks/deploy.md:31>).
- **Description:** Production readiness غير مثبتة لخدمات المزود والتعافي والحمل. default S3 stand-in وقيم local ، manual email defaults ، docs تقول Docker غير متاح لل run التاريخي وخدمات SMTP/HTTPS/bucket provider لم تُختبر؛ CI smoke موجود لكنه لا يثبت configuration staging الحالي.
- **Evidence:** default S3 stand-in وقيم local ، manual email defaults ، docs تقول Docker غير متاح لل run التاريخي وخدمات SMTP/HTTPS/bucket provider لم تُختبر؛ CI smoke موجود لكنه لا يثبت configuration staging الحالي.
- **Impact:** التطبيق المحلي العامل يمكن أن يفشل في استرجاع الصور أو account delivery/restore في production. دعم مليون سجل أو 100k users غير مثبت بال design فقط.
- **Recommended Fix:** staging release evidence commit/image revision ، real HTTPS/private durable bucket/SMTP أو verified operator delivery ، complete DB+bucket+key restore drill ، SLO/RTO/RPO وال alert ownership ، workload load plan حسب active concurrency لا user count وحده.
- **Acceptance Criteria:** failed queues/5xx/dependency alarms تصل operator ، signed private links تعمل/revoke ، SMTP أو manual recovery demonstrable ، restore drill يعيد encryption/TOTP/statement/sample bucket ، p95/errors/resources measured at agreed concurrent workload. لا نطالب نشر/تغيير configs خلال AUDIT MODE.

### DX-006 — تعليق Workspace من خطة migration ملغاة

- **Category:** Documentation / DX
- **Classification:** Confirmed Issue. 
- **Severity / Priority / Development Effort:** Low / P3 / XS
- **Location / File / Component:** [pnpm-workspace.yaml:5](<E:/future-kid-main/future-kid-main/pnpm-workspace.yaml:5>) مقابل [README.md:19–23](<E:/future-kid-main/future-kid-main/README.md:19>) و[docs/DECISIONS.md:124–140](<E:/future-kid-main/future-kid-main/docs/DECISIONS.md:124>).
- **Description:** until cut-over Phase 7 يوحي بخطة migration قديمة؛ القرار الحالي starts fresh ولا يغير Mongo.
- **Evidence:** until cut-over Phase 7 يوحي بخطة migration قديمة؛ القرار الحالي starts fresh ولا يغير Mongo.
- **Impact:** مطور جديد قد يختار pipeline/data migration غير مطلوب.
- **Recommended Fix:** صحح التعليق وأضف legacy README banner/direct path guidance. 
- **Acceptance Criteria:**  جميع run commands تطابق actual directory و ADR-020 بلا cut-over claim obsolete.

### UX-005 — توجيه تنبيهات اللوحة إلى السجلات المطلوبة مباشرة

- **Category:** Dashboard navigation
- **Classification:** Recommendation. Recommendation
- **Severity / Priority / Development Effort:** Medium / P2 / S
- **Location / File / Component:** [apps/web/src/app/(dashboard)/app/page.tsx](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/page.tsx:46>)؛ [apps/web/src/app/(dashboard)/app/finance/page.tsx](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/finance/page.tsx:63>)
- **Description:** تنبيه الفواتير المتأخرة ينتهي إلى شاشة الحسابات في تبويب الملخص؛ تبويب الفواتير وفلتر التأخر خطوات منفصلة.
- **Evidence:** ALERT_HREF ينقل إلى /app/finance فقط و FinancePage يبدأ tab=summary. هذه قراءة تدفق واجهة؛ ليست قياس تجربة مستخدم لمجموعة أشخاص.
- **Impact:** الوصول من التنبيه للفواتير المتأخرة يحتاج رابط التنبيه ثم اختيار التبويب ثم الفلتر، بدلاً من تعامل واحد.
- **Recommended Fix:** استعمل /app/finance?tab=invoices&status=overdue ، واجعل تبويب المرتبات وشهره مطابقين للتنبيه؛ أعد قراءة params في الصفحة.
- **Acceptance Criteria:** ضغط تنبيه التأخر يعرض تبويب الفواتير مع status=overdue في نقرة واحدة؛ Refresh و Back يحافظان على الحالة.

### ARC-001 — استخراج منطق المجالات ومفاتيح query من الملفات الكبيرة تدريجياً

- **Category:** Architecture / maintainability
- **Classification:** Recommendation. Recommendation
- **Severity / Priority / Development Effort:** Medium / P2 / L
- **Location / File / Component:** [apps/api/src/modules/finance.ts](<E:/future-kid-main/future-kid-main/apps/api/src/modules/finance.ts:177>)؛ [apps/api/src/modules/students.ts](<E:/future-kid-main/future-kid-main/apps/api/src/modules/students.ts:101>)؛ [apps/web/src/app/(dashboard)/app/students/new/page.tsx](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/students/new/page.tsx:1>)
- **Description:** finance و students يجمعان SQL و HTTP و validation والأوامر والتدقيق، وتجمع صفحات النماذج state و validation و API و presentation.
- **Evidence:** الملفات متعددة مئات الأسطر؛ الاختلافات المثبتة في error mapping و cache invalidation والنجاح الجزئي توضح أثر التكرار. عدد الأسطر وحده ليس عيباً.
- **Impact:** يصبح تغيير قاعدة حفظ واحدة محتاجاً لتعديل عدة نقاط، وتزيد احتمالات نسيان invariant أو invalidate.
- **Recommended Fix:** ابدأ finance command services و queries مستقلة مع router thin ، ثم typed endpoint/query-key registry و form adapters ؛ حافظ على withTenant والحدود والصلاحيات.
- **Acceptance Criteria:** نقل مجال واحد مع بقاء HTTP contract و RLS/audit كما هما؛ تمر regression tests الحرجة ولا توجد نسخ متكررة من قاعدة idempotency أو money error mapping.

### PERF-003 — عزل Session و React Query عن الصفحات العامة عند إثبات كلفة الإنتاج

- **Category:** Public performance
- **Classification:** Recommendation. Recommendation
- **Severity / Priority / Development Effort:** Low / P3 / M
- **Location / File / Component:** [apps/web/src/app/layout.tsx](<E:/future-kid-main/future-kid-main/apps/web/src/app/layout.tsx:43>)؛ [apps/web/src/app/providers.tsx](<E:/future-kid-main/future-kid-main/apps/web/src/app/providers.tsx:1>)؛ [apps/web/src/lib/session.tsx](<E:/future-kid-main/future-kid-main/apps/web/src/lib/session.tsx:113>)
- **Description:** كل صفحة عامة تحمل Providers ومسار فحص الجلسة، رغم أن محتواها الخادمي لا يحتاج بيانات موظفين.
- **Evidence:** فحص القراءة حظر 25 POST /api/auth/refresh في 25 تنقلاً عاماً. بلا cookie ، السيرفر مصمم ليجيب 204 ؛ لم يكن هذا فشلاً في الأمان أو حساباً جديداً.
- **Impact:** تكلفة طلب و JavaScript لكل زيارة؛ حجم 1.197MB المقاس كان من dev وفيه next-devtools ولا يمثل production bundle.
- **Recommended Fix:** قِس production first ؛ افصل query/session providers إلى account/dashboard/portal وحافظ على طريقة دخول مشتركة و nonce CSP ؛ لا تغيّر سياسة CSP لتسريع غير مقاس.
- **Acceptance Criteria:** المحتوى العام يعرض كما هو، ولا يرسل refresh إذا لم يحتج session ؛ دخول الموظفين وتجديد الجلسة لا يتغيران؛ يوضح bundle trace المكسب الحقيقي.

### SEO-002 — إضافة structured data وصورة مشاركة معتمدة للموقع العام

- **Category:** Public SEO
- **Classification:** Recommendation. Recommendation
- **Severity / Priority / Development Effort:** Low / P3 / S
- **Location / File / Component:** [apps/web/src/app/(site)/page.tsx](<E:/future-kid-main/future-kid-main/apps/web/src/app/(site)/page.tsx:5>)؛ [apps/web/src/app/(site)/[...segments]/page.tsx](<E:/future-kid-main/future-kid-main/apps/web/src/app/(site)/[...segments]/page.tsx:1>)
- **Description:** titles/descriptions/canonical/hreflang/OG موجودة؛ لا يوجد JSON-LD للمؤسسة ولا صورة OG مخصصة في المسارات الحالية.
- **Evidence:** مراجعة generateMetadata والمكونات الحالية؛ مكتبة schema في website القديمة لا تُستخدم في apps/web.
- **Impact:** معلومات المؤسسة ومظهر معاينة مشاركة الروابط أقل اكتمالاً، دون أن يمنع ذلك فهرسة الصفحات.
- **Recommended Fix:** EducationalOrganization/LocalBusiness بالبيانات العامة المعتمدة فقط، OG/Twitter image بأبعاد مناسبة، article date/author عند وجودهما. لا تضع بيانات أطفال ولا invent awards/reviews.
- **Acceptance Criteria:** Structured-data validator بلا أخطاء؛ مشاركة العربية والإنجليزية تعرض عنواناً ووصفاً وصورة صحيحة؛ لا يوجد JSON-LD داخل /app أو /portal.

### OPS-001 — إثبات صيانة partitions و retention وتنظيف الملفات اليتيمة

- **Category:** Operations / privacy lifecycle
- **Classification:** Potential Risk. Potential Risk
- **Severity / Priority / Development Effort:** Medium / P2 / M
- **Location / File / Component:** [apps/api/src/modules/files.ts](<E:/future-kid-main/future-kid-main/apps/api/src/modules/files.ts:237>)؛ [packages/db/src/cli.ts](<E:/future-kid-main/future-kid-main/packages/db/src/cli.ts:1>)؛ [docs/runbooks/database.md](<E:/future-kid-main/future-kid-main/docs/runbooks/database.md:1>)
- **Description:** الحذف يخفي metadata للملف، وتوجد صيانة partitions موثقة؛ لم يُقدَّم دليل scheduler أو دورة حذف current orphan objects/auth records.
- **Evidence:** ملف delete يكتب deleted_at ولا يحذف object ؛ وجود runbook و CLI لا يثبت جدولة منفذة. سياسة قانونية أو retention المؤسسة لم تُفترض.
- **Impact:** نمو تخزين وسجلات auth/default partitions وتأخر التخلص من بيانات لم تعد مطلوبة؛ الأثر يحتاج قياس البيئة والسياسة.
- **Recommended Fix:** حدد retention مع المؤسسة، ثم lifecycle و sweeper system-scoped محدود مع dry-run و audit واستثناء legal hold ، وجدولة maintenance ومراقبة default partitions.
- **Acceptance Criteria:** dry-run يعرض counts بلا معلومات شخصية؛ fixtures expired/orphan فقط تحذف بعد window المعتمد؛ الملفات المرتبطة والـ ledger تبقى؛ partition job monitoring موثق.

### LEG-001 — عزل النسخة القديمة وعدم نشرها بحدود أمان المنصة الحالية

- **Category:** Legacy only / deployment
- **Classification:** Potential Risk. Potential Risk
- **Severity / Priority / Development Effort:** High / P3 / M
- **Location / File / Component:** [dashboard/src/lib/token-storage.ts](<E:/future-kid-main/future-kid-main/dashboard/src/lib/token-storage.ts:1>)؛ [backend/src/modules/uploads/upload.routes.ts](<E:/future-kid-main/future-kid-main/backend/src/modules/uploads/upload.routes.ts:155>)؛ [backend/src/app.ts](<E:/future-kid-main/future-kid-main/backend/src/app.ts:102>)
- **Description:** هذا خاص بمسار Vite/MongoDB التاريخي الذي لا يخدم localhost:3000 الحالي.
- **Evidence:** tokens في localStorage ، serveUpload يتطلب authentication دون فحص ownership/branch مماثل للمنصة الحالية، و middleware legacy قد يرجع passthrough. لم تُفحص خدمة legacy منشورة ولم يُثبت إفشاء ملف.
- **Impact:** إعادة تشغيل النسخة التاريخية كإنتاج قد تعيد مخاطر عالجتها المنصة الجديدة. P3 للتوثيق/العزل إذا مؤرشفة؛ تعامل معها P1 قبل أي نشر legacy.
- **Recommended Fix:** ضع banner legacy-only وحدود pipeline واضحة؛ أبقِ النسخة مؤرشفة أو راجع auth/files/logging بشكل مستقل إذا احتاجت المؤسسة صيانتها.
- **Acceptance Criteria:** default build/deploy لا يشغل legacy ؛ وثائق التشغيل تفرق قواعد وبيانات كل منصة؛ إن نُشرت، تعاد اختبارات ملكية الملفات والجلسات منفصلة.

## 31. Recommended Architecture

احتفظ بـ **modular monolith** للـ API، وNext.js للموقع والواجهات، وعامل منفصل للوظائف، وPostgreSQL/RLS لعزل البيانات، والعقود المشتركة. لا توجد أدلة تجعل إعادة البناء أو microservices لازمة.

```mermaid
flowchart LR
  B[Public / Staff / Parent browser] --> W[Next.js web / same-origin proxy]
  W --> A[Express API: auth + permission + validation]
  A --> D[withTenant transaction / PgBouncer / PostgreSQL FORCE RLS]
  A --> R[Redis: limits + session markers + BullMQ]
  R --> J[Worker: files + notifications + exports future]
  A --> S[Private storage: quarantine / signed access]
  J --> S
  J --> E[SMTP / approved delivery]
```

التحسين المقترح أن تستدعي routers خدمات أوامر محدودة للمالية والطلاب ووحدات استعلام مستقلة. ينفذ كل أمر داخل معاملة واحدة مع withTenant والتدقيق وقيود قاعدة البيانات، ويُحفظ مفتاح منع تكرار الأمر المالي في المعاملة نفسها. تُستخدم outbox أو المطابقة لضمان تسليم الوظائف عند الحاجة، وتنفصل مهلة إدراج المهمة عن إعادة محاولتها لدى العامل. توحد الواجهة مفاتيح الاستعلام وربط أخطاء النماذج، وتبقى عقود endpoints محددة الأنواع. لا تغني health/readiness عن إثبات جاهزية الإطلاق. تستمر المهاجرات إلى الأمام مع checksums، وينفصل owner/migrator عن app_user، ويظل دور الصيانة محدود الصلاحيات.

لا يتوقف FIN-001 على FIN-005، ولا FIN-003 على FIN-004؛ كذلك لا ينتظر FE-009/013 إعادة التنظيم في ARC-001. أصلح حدود كل أمر مالي ومسار حفظ بخطوات صغيرة مع الحفاظ على عقود الاستعلام. أرشف legacy بوضوح واستبعده من مقاييس النظام الحالي. يقوم التصميم على تحسين البنية القائمة بمعايير قبول محددة.

## 32. Prioritized Development Roadmap

| المرحلة | العمل | بوابة الخروج القابلة للقياس |
|---|---|---|
| Phase 0 — Critical Fixes | DX-001، SEC-004، FE-001، FE-002، FE-005، FE-006، FE-010؛ FIN-001/002/003/004/005؛ SEC-001/002؛ BE-001 وFE-009/003/004 كحزم P1. يعبر الاسم عن أولوية العمل؛ لم تثبت ثغرة بدرجة Critical. | لا اتصال اختبار قبل حاجز الأمان؛ ملفات خاصة خارج build context؛ فشل GET أو بطؤه لا يرسل قائمة ركاب أو موظفين فارغة؛ إجمالي كامل لـ 250+ قيد؛ 10 طلبات توليد متزامنة تنتج فاتورة واحدة؛ 20 محاولة لنفس الأمر تنتج قيدًا واحدًا؛ صفر مخالفات لقيد credit/payment؛ إثبات الانتقال من key v1 إلى v2 واستمرار إلغاء الجلسات بعد التعافي في staging مخصص للاختبار. |
| Phase 1 — Quick Wins | نفّذ البنود العشرين في جدول Impact/Effort. ما نُفذ منها في Phase 0 لا يعاد. ثم FE-011 وUX-005 وDX-006. | تحقق قبول كل مهمة؛ منع الإرسال المكرر ومؤشر التحميل الدائم؛ تمييز الخطأ عن القائمة الفارغة؛ وضوح الشهر والنطاق؛ صحة أسماء الحقول وربط أخطائها؛ الإلغاء يعيد المسودة إلى القيمة المحفوظة. |
| Phase 2 — UX/UI Improvements | FE-003/004/007/008/011/012؛ UX-001/002/003/004/005؛ A11Y-001/002/003؛ SEO-001. لا يؤخر هذا الترتيب إصلاح P1 بدأ في Phase 0. | إمكان الوصول إلى الاجتماع 31 والمرشح 101؛ حفظ مسودة 10 تقييمات عند Stay أو استعادة الاتصال؛ احتفاظ URL والرجوع بالمرشحات؛ إتاحة بيانات التقرير نفسها على الهاتف؛ مراجعة الحوارات بلوحة المفاتيح والتنقل في خيارات radio بالأسهم، وتقييم WCAG يدوي. |
| Phase 3 — Code & Architecture Improvements | ARC-001، FE-009/013/014/015؛ QA-003/004 بعد حاجز DX؛ DX-006 وعزل LEG-001. ابدأ باستخراج وحدة واحدة. | الحفاظ على عقود HTTP وRLS والتدقيق؛ إظهار نتائج الحفظ الجزئي بوضوح؛ توحيد مفاتيح الاستعلام والأخطاء؛ حفظ خط أساس لتغطية الفروع؛ اختبار الرحلات الحرجة على Chromium/WebKit ببيانات وهمية؛ استبعاد legacy من مسار العمل الافتراضي. |
| Phase 4 — Performance & Security | PERF-001/002/003؛ DB-001/002؛ SEC-003؛ OPS-001/005؛ SEO-002. تبدأ SEC-001/002/004 وBE-001 في Phase 0 ولا تؤجل إلى هنا. | ثلاث جولات قياس لبناء الإنتاج، مع LCP/CLS/INP؛ الرفع ضمن ميزانية الذاكرة؛ حدود لعناصر DOM في التصدير؛ رفض DDL من app_user؛ صفر ظهور لرمز الاختبار في telemetry؛ نجاح استعادة قاعدة البيانات والتخزين والمفاتيح؛ توثيق الحمل وSLO والتنبيهات. |
| Phase 5 — Advanced Features | PROD-001/002/003/004/005 حسب سياسة المؤسسة؛ ابدأ بالتواصل واليوميات، ثم رسوم الدافع الاختيارية والاستلام الرقمي P2 إن اعتُمد، ثم التصدير الكبير. | عزل المؤسسة والفصل والأسرة؛ مسودة ومراجعة ونشر؛ موافقة وسائط؛ رسوم الدافع مغلقة افتراضيًا؛ تصدير محدود الموارد لعينة وهمية من 100 ألف صف؛ تحقق صلاحية مستلم الطفل؛ وضوح التسليم وإعادة المحاولة وحالة القراءة. |
| Phase 6 — World-Class / AI Features | تجربة AI-001 المحدودة بأولوية P3 بعد PROD-003 وجودة البيانات؛ مسودات الترجمة والاسترجاع من مكتبة أنشطة معتمدة لاحقًا؛ قواعد الحضور البسيطة قبل ML. | مراجعة بشرية لـ 100% من المخرجات قبل النشر؛ مصدر لكل واقعة؛ صفر استرجاع بين المؤسسات؛ استبعاد الصحة والهوية من prompts؛ عينة من 100 تقرير عربي بمقياس دقة معلن وقياس للوقت المحفوظ مقارنة بخط الأساس. |

[الخطة الكاملة وترتيب Quick Wins وبوابات الإطلاق](<C:/Users/hossa/.codex/visualizations/2026/10/05/01a10ca2-b608-73f3-be66-2909752d867d/ROADMAP.md>). تشمل Phase 0 المال والحفظ والاختبارات والمفاتيح والجلسات؛ يبدأ الأمن فيها. تُتحقق معايير القبول عند التنفيذ باستخدام بيانات وهمية وبيئة staging معزولة.

## 33. Developer Backlog

**55 تذكرة:** 49 نتيجة مرقمة و6 توصيات للمنتج وAI. تتضمن كل تذكرة T-ID وصفًا وسببًا وملفات ودليلًا ومعيار قبول قابلًا للقياس وأولوية وجهدًا وتبعيات، داخل [ISSUES_BACKLOG.md](<C:/Users/hossa/.codex/visualizations/2026/10/05/01a10ca2-b608-73f3-be66-2909752d867d/ISSUES_BACKLOG.md>). يمكن نقل هذه الحقول إلى Jira أو GitHub Issues أو ClickUp أو Trello.

| # | Task ID | المطلوب | الأولوية / الجهد |
|---:|---|---|---|
| 1 | T-DX-001 | منع الاختبارات من الاتصال بقاعدة غير مخصصة للاختبار | P0 / S |
| 2 | T-SEC-004 | استبعاد البيانات الخاصة وملفات الدخول من Docker build context | P1 / S |
| 3 | T-FE-001 | حفظ ركاب الحافلة قبل تحميل القائمة قد يمسح جميع الروابط | P1 / S |
| 4 | T-FIN-002 | حماية توليد فاتورة الرسوم الشهرية تعتمد على NOT EXISTS دون قيد فريد | P1 / M |
| 5 | T-FIN-003 | سباق بين credit note وتسوية الفاتورة | P1 / M |
| 6 | T-FIN-001 | إجماليات كشف الطالب محسوبة من أحدث 200 صف فقط | P1 / M |
| 7 | T-FIN-005 | مؤشر ترقيم المصروفات لا يطابق ترتيب القائمة، فتُتخطى سجلات صحيحة | P1 / S |
| 8 | T-FIN-004 | أوامر القبض والمصروف وpayout تفتقر إلى مفتاح منع تكرار الأمر | P1 / M |
| 9 | T-FE-002 | تغيير الفرع يبقي الفصل القديم مختاراً في الحضور والمنهج والفلاتر | P1 / S |
| 10 | T-FE-005 | مسح حقل الشهر في إصدار الفواتير يسبب RangeError أثناء عرض الواجهة | P1 / S |

تمثل التبعيات في قائمة العمل حواجز فعلية للتنفيذ؛ التنسيق بين التذاكر المتقاربة لا يؤخر الإصلاحات المستقلة. لم ينشئ التدقيق هذه التذاكر في خدمة خارجية ولم ينفذ إصلاحاتها.

## 34. Final Recommendations

**Keep & Improve.** احتفظ بـ Next.js وExpress ضمن modular monolith، وPostgreSQL/RLS، والعقود المشتركة، والعامل، ومكونات RTL. لا تتوفر أدلة تبرر Major Refactor شاملًا أو Partial Rebuild. تدعم ARC-001 إعادة تنظيم موضعية أثناء إصلاح المجال، حسب تعقيد المنطق وحاجة المراجعة.

ابدأ بـ DX-001 وSEC-004، ثم حماية الحفظ ودقة المال والجلسات. بعد تحقق معايير قبول Phase 0، أثبت خدمات الإنتاج والاستعادة والحمل والأدوار وحالات الفشل باستخدام بيئة معزولة، ثم حسن UX والتواصل واليوميات. يأتي AI بعد جودة البيانات واعتماد السياسة والمراجعة البشرية. لم تُنفذ التحسينات خلال مرحلة التدقيق؛ تحتاج تطبيقًا ومراجعة قبول قبل وصف المنصة بأنها Enterprise-grade.

ملفات التسليم الثمانية: [AUDIT_REPORT.md](<C:/Users/hossa/.codex/visualizations/2026/10/05/01a10ca2-b608-73f3-be66-2909752d867d/AUDIT_REPORT.md>)؛ [EXECUTIVE_SUMMARY.md](<C:/Users/hossa/.codex/visualizations/2026/10/05/01a10ca2-b608-73f3-be66-2909752d867d/EXECUTIVE_SUMMARY.md>)؛ [ISSUES_BACKLOG.md](<C:/Users/hossa/.codex/visualizations/2026/10/05/01a10ca2-b608-73f3-be66-2909752d867d/ISSUES_BACKLOG.md>)؛ [ROADMAP.md](<C:/Users/hossa/.codex/visualizations/2026/10/05/01a10ca2-b608-73f3-be66-2909752d867d/ROADMAP.md>)؛ [GLOBAL_BENCHMARK.md](<C:/Users/hossa/.codex/visualizations/2026/10/05/01a10ca2-b608-73f3-be66-2909752d867d/GLOBAL_BENCHMARK.md>)؛ [SECURITY_AUDIT.md](<C:/Users/hossa/.codex/visualizations/2026/10/05/01a10ca2-b608-73f3-be66-2909752d867d/SECURITY_AUDIT.md>)؛ [UI_UX_AUDIT.md](<C:/Users/hossa/.codex/visualizations/2026/10/05/01a10ca2-b608-73f3-be66-2909752d867d/UI_UX_AUDIT.md>)؛ [ARCHITECTURE_REVIEW.md](<C:/Users/hossa/.codex/visualizations/2026/10/05/01a10ca2-b608-73f3-be66-2909752d867d/ARCHITECTURE_REVIEW.md>).
