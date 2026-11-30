# ISSUES BACKLOG — Future Kid

تاريخ: 5–6 أكتوبر 2026. **55 مهمة**: 49 نتيجة تدقيق و6 توصيات منتج/AI. جميعها مقترحة ولم تنفذ؛ المصدر هو [AUDIT_REPORT.md](<C:/Users/hossa/.codex/visualizations/2026/10/05/01a10ca2-b608-73f3-be66-2909752d867d/AUDIT_REPORT.md>) و[UI_UX_AUDIT.md](<C:/Users/hossa/.codex/visualizations/2026/10/05/01a10ca2-b608-73f3-be66-2909752d867d/UI_UX_AUDIT.md>) و[SECURITY_AUDIT.md](<C:/Users/hossa/.codex/visualizations/2026/10/05/01a10ca2-b608-73f3-be66-2909752d867d/SECURITY_AUDIT.md>) و[ARCHITECTURE_REVIEW.md](<C:/Users/hossa/.codex/visualizations/2026/10/05/01a10ca2-b608-73f3-be66-2909752d867d/ARCHITECTURE_REVIEW.md>) و[GLOBAL_BENCHMARK.md](<C:/Users/hossa/.codex/visualizations/2026/10/05/01a10ca2-b608-73f3-be66-2909752d867d/GLOBAL_BENCHMARK.md>).

**Confirmed Issue**: سلوك أو غياب آلية ثابت بالكود أو إعادة آمنة؛ قد يكون أثره مشروطًا بحجم أو تفاعل. **Potential Risk**: أثر يتطلب تزامنًا أو outage أو deployment ولم ينفذ على البيانات الحية. **Recommendation**: تحسين وليس عيبًا مثبتًا. توجد 31 نتيجة Confirmed Issue و 13 Potential Risk و 5 Recommendation. لا توجد Critical مثبتة.

Severity تقيس الأثر؛ Priority ترتيب العمل. P0 هنا للـ DX-001 كحاجز قبل أي اختبار يمس قاعدة، وليس ادعاء وقوع حذف. P1 قبل توسعة الاستخدام/الإطلاق، P2 دورة التحسين التالية، P3 بعد قياس الحاجة. الجهد XS أقل من نصف يوم، S1–2 يوم، M3–5 أيام، L1–2 أسبوع، XL3 أسابيع فأكثر، تقديرات لمطور متمكن قبل مراجعة تفاصيل التنفيذ؛ QA والتصميم والتنسيق قد يزيدان المدة.


## أول 10 مهام

| # | Task ID | المطلوب | الأولوية / الجهد |
|---:|---|---|---|
| 1 | T-DX-001 | منع الاختبارات من الاتصال بقاعدة غير مخصصة للاختبار | P0 / S |
| 2 | T-SEC-004 | استبعاد البيانات الخاصة وملفات الدخول من Docker build context | P1 / S |
| 3 | T-FE-001 | حفظ ركاب الحافلة قبل تحميل القائمة قد يمسح جميع الروابط | P1 / S |
| 4 | T-FIN-002 | توليد الفاتورة الشهرية يعتمد على NOT EXISTS دون uniqueness | P1 / M |
| 5 | T-FIN-003 | race بين credit note وتسوية invoice | P1 / M |
| 6 | T-FIN-001 | إجماليات كشف الطالب محسوبة من أحدث 200 صف فقط | P1 / M |
| 7 | T-FIN-005 | cursor المصروفات لا يطابق ترتيب القائمة، فتُتخطى سجلات صحيحة | P1 / S |
| 8 | T-FIN-004 | أوامر قبض/مصروف/payout بلا idempotency key | P1 / M |
| 9 | T-FE-002 | تغيير الفرع يبقي الفصل القديم مختاراً في الحضور والمنهج والفلاتر | P1 / S |
| 10 | T-FE-005 | مسح حقل الشهر في إصدار الفواتير يسبب RangeError أثناء render | P1 / S |

ترتيب التكليف لا يعني التنفيذ التسلسلي؛ UI و DB و operations يمكن توزيعها بالتوازي. إصلاح إجمالي الكشوف و cursor و invariant و idempotency مستقل، وكذلك قفل الزر و cache لا ينتظران refactor. إنشاء DB fixtures أو fault injection المذكور ضمن Acceptance عمل مرحلة التنفيذ على بيئة معزولة، لا تفويض لإجرائه على البيانات الحالية.

## فهرس النتائج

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

## المهام الـ49 المرتبطة بنتائج التدقيق

### T-FE-001 — حفظ ركاب الحافلة قبل تحميل القائمة قد يمسح جميع الروابط

- **Description:** لا تهيئة المسودة حتى نجاح detail ؛ disable الحفظ حتى اكتمال GET والخيارات ووجود تعديل؛ error/retry ؛ تأكيد صريح لتفريغ خط يحمل أطفالاً؛ optional optimistic version للمقارنة.
- **Reason / Impact:** ضغط حفظ أثناء الشبكة البطيئة/فشل التحميل يستطيع إفراغ خط قائم، مع رسالة نجاح؛ هذا مرتبط بسلامة استلام/نقل أطفال المؤسسة.
- **Classification / Severity:** Confirmed Issue / High. Confirmed Issue (النمط وقبول API مثبتان؛ لم ننفّذ mutation).
- **Files / Components affected:** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/transport/page.tsx:305](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/transport/page.tsx:305>) و`:328`؛ API [E:/future-kid-main/future-kid-main/apps/api/src/modules/transport.ts:198](<E:/future-kid-main/future-kid-main/apps/api/src/modules/transport.ts:198>) و`:209`.
- **Evidence:** current = picked ?? detail.data?.riders... ?? []، و Save لا disabled وقت تحميل GET أو خطئه. يرسل PUT studentIds=current. الخادم يقبل المصفوفة الفارغة ويحذف كل الروابط غير الموجودة فيها.
- **Acceptance Criteria:** تأخير/failure GET في اختبار mocked يمنع كل PUT ؛ إفراغ مقصود يتطلب تأكيداً؛ تغير طفل واحد يحافظ على بقية الركاب.
- **Priority / Estimated Complexity:** P1 / S
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.

### T-FE-002 — تغيير الفرع يبقي الفصل القديم مختاراً في الحضور والمنهج والفلاتر

- **Description:** selectedClass لا يقبل ID غير موجود في نتيجة الفرع الحالية؛ reset subject/drafts بشكل محكوم؛ disable mutation أثناء تبديل scope.
- **Reason / Impact:** مدير له عدة فروع يرى شريط الفرع B بينما بيانات/حفظ الفصل A تستمر؛ قوائم الطلاب والتقارير قد تظهر «لا نتائج» بسبب فرع وفصل متعارضين.
- **Classification / Severity:** Confirmed Issue / High. Confirmed Issue ؛ integrity impact within authorized branches ، ليس تجاوز RBAC مثبتاً.
- **Files / Components affected:** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/attendance/page.tsx:102](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/attendance/page.tsx:102>)–`:110`؛ [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/lms/page.tsx:57](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/lms/page.tsx:57>)–`:69`؛ students/page.tsx:43 و reports/page.tsx:111.
- **Evidence:** classId local state ؛ selected=classId || classes[0].id. classes يتغير مع branchId بينما classId لا reset ولا فحص membership. requests للحضور والمنهج تستخدم selected فقط.
- **Acceptance Criteria:** اختيار فصل A ثم الفرع B لا يرسل أي طلب roster/subjects يحمل ID من A ؛ Select/query وسياق عنوان المحرر متطابقة.
- **Priority / Estimated Complexity:** P1 / S
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.

### T-FE-003 — شاشات مهمة لا تتبع nextCursor وتخفي بقية السجلات

- **Description:** Load More للمجموعات التاريخية؛ searchable server-paginated pickers للمرشحين؛ bulk roster endpoint كامل أو pages مع إجمالي واضح؛ عرض حدود التاريخ صراحة.
- **Reason / Impact:** لا يمكن اختيار الطفل 101 للحافلة/المعلم 101 لفصل؛ بعض رواتب الموظفين غير قابلة للوصول؛ الاجتماعات بعد الصفحة الأولى مخفية.
- **Classification / Severity:** Confirmed Issue / High. Confirmed Issue ؛ يبدأ الأثر بعد الحدود المحددة.
- **Files / Components affected:** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/meetings/page.tsx:51](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/meetings/page.tsx:51>) ثم`:137`–`:141`؛ payroll/page.tsx:69–75 ،:143–179 ؛ classes/page.tsx:188–194 ؛ attendance/page.tsx:308–322 ؛ transport/page.tsx:298–303 ؛ students/[id]/care-tabs.tsx:108 ،:303 ؛ account/page.tsx:22.
- **Evidence:** meetings يستعمل usePagedList الافتراضي 30 دون أي fetchNextPage UI ؛ payroll يعرض first100 فقط؛ teachers/staff/rider candidates first100 فقط؛ تقييمات الطفل first24 والسلوك first50 ؛ mine first12 دون notice/history. الـ API يعيد nextCursor بالفعل (meetings.ts:79 ، payroll.ts:165 ، teachers.ts:64 ، students.ts:312). لا ينطبق هذا النقد على classes endpoint غير paginated.
- **Acceptance Criteria:** fixtures 31 meeting و 101 staff/teacher/student تجعل آخر سجل قابلاً للوصول؛ لا تتوقف الواجهة إن nextCursor != null ؛ لا duplicate rows.
- **Priority / Estimated Complexity:** P1 / M
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.

### T-FE-004 — تبديل يوم/فصل الحضور يفقد التغييرات غير المحفوظة بلا تنبيه

- **Description:** dirty confirmation Save/Discard/Stay للفصل/اليوم والتنقل؛ merge fresh server rows مع draft أو banner version conflict ؛ لا تخزن بيانات صحية في localStorage كحل سريع.
- **Reason / Impact:** المعلم يغير يوم/فصل بالخطأ فيفقد العمل رغم أن الصفحة تعرض «تغيير غير محفوظ»؛ refetch نتيجة reconnect يمكنه إعادة mount وتصفير draft أيضاً.
- **Classification / Severity:** Confirmed Issue / High. Confirmed Issue.
- **Files / Components affected:** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/attendance/page.tsx:124](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/attendance/page.tsx:124>)،`:140`،`:169`،`:189`،`:290`؛ تسجيل الطفل new/page.tsx:556.
- **Evidence:** تغيير selector/date فوري، ومحرر roster keyed على class/date/dataUpdatedAt ؛ marks محلية. لا guard مع changed.length. التنقل/تبديل tab/إلغاء تسجيل الطفل كذلك فوري.
- **Acceptance Criteria:** draft عشر علامات يبقى عند اختيار Stay ؛ Discard يمسحه فقط بعد الموافقة؛ network reconnect لا يلغي draft ؛ Save يعرض نجاح قبل الانتقال.
- **Priority / Estimated Complexity:** P1 / M
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.

### T-FE-005 — مسح حقل الشهر في إصدار الفواتير يسبب RangeError أثناء render

- **Description:** guard formatter على valid calendar date ؛ Field error للشهر و disable إصدار حتى month/dueOn صالحين؛ route boundary قابل للاسترداد.
- **Reason / Impact:** تفاعل إدخال عادي يستطيع إسقاط نافذة/شاشة الحسابات؛ disabled issuance لا يشترط month أصلاً (:348).
- **Classification / Severity:** Confirmed Issue / High. Confirmed Issue ؛ pure Node reproduction أعطى `RangeError: Invalid time value` دون API/DB.
- **Files / Components affected:** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/finance/page.tsx:371](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/finance/page.tsx:371>) و`:386`؛ [E:/future-kid-main/future-kid-main/apps/web/src/lib/format.ts:46](<E:/future-kid-main/future-kid-main/apps/web/src/lib/format.ts:46>).
- **Evidence:** onChange يقبل ''؛ JSX دائماً formatMonth(`${month}-01`)؛ formatMonth يمرر Date('-01T12:00:00Z') إلى Intl.format. لا يوجد app error.tsx/global-error.tsx مخصص.
- **Acceptance Criteria:** مسح month لا يولد console/page error ؛ زر إصدار disabled ؛ كتابة YYYY-MM الصحيح تستعيد preview والإصدار.
- **Priority / Estimated Complexity:** P1 / S
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.

### T-FE-006 — فشل تحميل بيانات الحضور والمنهج يُعرض كفراغ حقيقي

- **Description:** QueryState في جميع queries ، إبقاء data القديمة مع تحذير stale ؛ لا إنشاء محرر write حتى نجاح saved query ؛ Retry.
- **Reason / Impact:** يظن الموظف أن بيانات المؤسسة غير موجودة ويعيد إنشاء/تسجيل بيانات؛ أخطر حالة تحرير حضور الموظفين من أساس فارغ رغم فشل تحميل المحفوظ.
- **Classification / Severity:** Confirmed Issue / High. Confirmed Issue.
- **Files / Components affected:** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/attendance/page.tsx:114](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/attendance/page.tsx:114>)–`:117` و`:356`–`:366`؛ lms/page.tsx:91–99 ،:130–149 ،:183–227 ؛ account/page.tsx:36–55 ؛ classes/page.tsx:321–341.
- **Evidence:** absence of isError checks ؛ classes failure => «لا فصول»؛ subjects failure => «لا مواد»؛ lessons error => «لا دروس»؛ staff failure => «لا موظفين»؛ existing staff error ينتقل إلى StaffEditor saved=[]؛ salary error => «لا كشوف».
- **Acceptance Criteria:** 403/500/offline لكل query لا يظهر EmptyState ؛ staff editor/save غائبان عند saved GET failure ؛ Retry يعيد العمل.
- **Priority / Estimated Complexity:** P1 / S
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.

### T-FE-007 — فشل فتح درس ولي الأمر يبقي Spinner إلى الأبد

- **Description:** QueryState أو errorMessage+Retry داخل dialog ؛ تحذير مناسب 404 مع back.
- **Reason / Impact:** الأسرة لا تعرف أن الدرس غير متاح وتنتظر بلا نهاية.
- **Classification / Severity:** Confirmed Issue / Medium. Confirmed Issue.
- **Files / Components affected:** [E:/future-kid-main/future-kid-main/apps/web/src/app/(portal)/portal/children/[id]/page.tsx:359](<E:/future-kid-main/future-kid-main/apps/web/src/app/(portal)/portal/children/[id]/page.tsx:359>)–`:363`.
- **Evidence:** !lesson.data يختار Spinner بدون lesson.isError ؛ فشل 401/404/500 بعد retry لا يغير هذا الفرع.
- **Acceptance Criteria:** mocked failed GET يستبدل loading برسالة خلال retry budget ؛ Retry يفتح المحتوى بعد recovery.
- **Priority / Estimated Complexity:** P2 / XS
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.

### T-FE-008 — نطاق تاريخ عكسي يوقف query لكنه يعرض loading دائم

- **Description:** range schema + inline error ، required guards ؛ render invalid state قبل QueryState و disable export.
- **Reason / Impact:** نطاق مُدخل بالخطأ يبدو تحميل لا ينتهي؛ Excel يعيد خطأ منفصلاً بلا توجيه حقل.
- **Classification / Severity:** Confirmed Issue / Medium. Confirmed Issue (React Query disabled fresh query يبقى pending).
- **Files / Components affected:** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/reports/page.tsx:218](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/reports/page.tsx:218>) و`:235`،`:299` و`:323`؛ finance/page.tsx:98 ،:137 ؛ `components/query-state.tsx:18`.
- **Evidence:** enabled=from<=to ؛ Inputs في التقارير بلا min/max وتقبل empty ؛ QueryState يختار Spinner إذا isPending. ExportButton يبقى enabled للنطاق غير الصالح.
- **Acceptance Criteria:** from>to/empty يطلق zero requests ويعرض خطأ على الحقل؛ لا spinner ؛ تصحيح range يعيد fetch مرة واحدة.
- **Priority / Estimated Complexity:** P2 / S
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.

### T-FE-009 — حفظ الفصل/ولي الأمر في طلبين يمكنه النجاح الجزئي

- **Description:** composite API transaction للعمليات ذات معنى حفظ واحد؛ أو عرض نتائج كل خطوة و invalidate للنجاح الجزئي وحالة recovery واضحة.
- **Reason / Impact:** انقطاع/validation في الطلب الثاني يعني الجزء الأول محفوظ بينما UI يقول خطأ ويحتفظ بصورة قديمة؛ حالة صلاحية الاستلام حساسة.
- **Classification / Severity:** Potential Risk / High. Potential Risk ؛ تسلسل منفصل مثبت، لم ننفّذ فشلاً متعمداً.
- **Files / Components affected:** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/classes/page.tsx:203](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/classes/page.tsx:203>)–`:208`؛ students/[id]/guardians-tab.tsx:318–331.
- **Evidence:** PATCH class ثم PUT teachers ؛ PATCH guardian details ثم PATCH student link ، كل طلب مستقل. onError toast فقط؛ invalidation تحصل في onSuccess بعد نجاح الاثنين.
- **Acceptance Criteria:** forced failure للخطوة الثانية في isolated test يجعل العملية atomic أو يقدم نجاحاً جزئياً صريحاً وتحديثاً صحيحاً؛ retry لا يعيد إنشاء duplicate.
- **Priority / Estimated Complexity:** P1 / M
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.

### T-FE-010 — أزرار مكافأة/صرف مرتب لا تُقفل أثناء mutation

- **Description:** loading/disabled لكل action group و valid amount/remaining ؛ command idempotencyKey على الخادم؛ disable finalize/delete concurrent.
- **Reason / Impact:** double-click يطلق عدة POST بنفس amount ؛ يمكن إضافة المكافأة مرتين أو صرف دفعة جزئية مرتين إذا لم يُستخدم idempotency.
- **Classification / Severity:** Confirmed Issue / High. Confirmed Issue للطلبات المتكررة؛ تكرار القيد المالي Potential Risk يتأكد مع backend idempotency.
- **Files / Components affected:** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/payroll/page.tsx:199](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/payroll/page.tsx:199>)،`:314`–`:333`،`:400`–`:417`.
- **Evidence:** mutation run مشتركة؛ Add disabled فقط ب Number(amount)>0 ، Payout لا loading/disabled ؛ field clear بعد success. Button primitive يقفل عندما loading لكن هؤلاء لا يمررونه.
- **Acceptance Criteria:** خمس clicks سريعة تنتج طلباً واحداً؛ إعادة إرسال نفس command key تعيد نفس نتيجة/قيد؛ المبلغ الأكبر من المتبقي خطأ inline.
- **Priority / Estimated Complexity:** P1 / S
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.

### T-FE-011 — رسائل بعض أخطاء التسجيل تُربط بمفاتيح غير موجودة في النموذج

- **Description:** explicit API-to-form map وتحويل money minor paths ، section errors لقوائم guardians/pickups ، unmapped messages في summary وروابط focus ؛ reuse schema constraints phone/email/dob.
- **Reason / Impact:** المستخدم يتلقى «تحقق من الحقول المظللة» بينما لا يوجد حقل مظلل أو شرح للخطأ الحقيقي.
- **Classification / Severity:** Confirmed Issue / Medium. Confirmed Issue.
- **Files / Components affected:** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/students/new/page.tsx:189](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/students/new/page.tsx:189>)–`:204`؛`:440`،`:451`؛ shared/students.ts:93 ،:108.
- **Evidence:** mapping يزيل enrollment./health. فقط؛ enrollment.monthlyFeeMinor تصبح monthlyFeeMinor رغم UI errors.monthlyFee ؛ annual كذلك. root guardians error لتكرار phone لا يُعرض في section ؛ errors.pickups root max10 لا عرض له؛ mapped=true حتى المسار غير مرئي.
- **Acceptance Criteria:** duplicate guardian phone ،>10 pickups ، invalid fee تظهر كل واحدة برسالة مرتبطة بالحقل/القسم؛ لا يظهر وعد ب highlight دون موضع؛ focus يصل للمشكلة الأولى.
- **Priority / Estimated Complexity:** P2 / S
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.

### T-FE-012 — إلغاء تعديل الصحة/الراتب لا يعيد المسودة للقيم المحفوظة

- **Description:** initialise snapshot عند بداية edit ، reset عند cancel ، dirty/version protection.
- **Reason / Impact:** يمكن حفظ قيمة صحية/راتب اعتقد المستخدم أنه ألغاه؛ props refreshed من مستخدم آخر لا تزامن draft.
- **Classification / Severity:** Confirmed Issue / Medium. Confirmed Issue.
- **Files / Components affected:** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/students/[id]/health-tab.tsx:16](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/students/[id]/health-tab.tsx:16>)،`:37`،`:80`؛ users/[id]/page.tsx:355–358 ،:378 ،:411.
- **Evidence:** state initialise من props مرة واحدة؛ Cancel يغير editing=false فقط؛ Edit يغير true فقط. تعديل غير محفوظ ثم إلغاء ثم Edit يعيد التعديل الملغى.
- **Acceptance Criteria:** كتابة قيمة ثم Cancel ثم Edit يعرض latest saved values ؛ تحديث server أثناء closed لا يعيد القديمة؛ editing dirty يعرض conflict بدل overwrite.
- **Priority / Estimated Complexity:** P2 / S
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.

### T-FE-013 — فواتير الشهر وتغيير حالة الطالب لا يبطلان KPIs المرتبطة

- **Description:** query-key registry/domain invalidation map ؛ timestamp+manual refresh ؛ dashboard light interval/SSE حسب احتياج التشغيل.
- **Reason / Impact:** بعد إجراء ناجح تعرض الرئيسية/الملخص رصيداً أو عدد نشطين قديماً داخل staleTime ؛ ومع فتح dashboard من مستخدم آخر لا يوجد interval/manual-refresh و window focus false فتظل KPIs قديمة حتى remount.
- **Classification / Severity:** Confirmed Issue / Medium. Confirmed Issue ؛ فترة stale تعتمد على mount/30sec default.
- **Files / Components affected:** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/finance/page.tsx:332](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/finance/page.tsx:332>)–`:337`؛ students/[id]/actions.tsx:290–294 ؛ providers.tsx:15–16.
- **Evidence:** Generate invalidates invoices فقط؛ status change invalidates student/students فقط؛ dashboard/finance-summary/report-finance لا invalidation. بقية shared PaymentDialog لديه refresh domains أوسع.
- **Acceptance Criteria:** العودة للملخص بعد الإصدار مباشرة تُحدّث outstanding ؛ withdrawal يحدث activeStudents ؛ عرض lastUpdated ؛ mock تغيير خارج التبويب يظهر خلال SLA معلن دون إعادة دخول.
- **Priority / Estimated Complexity:** P2 / S
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.

### T-UX-001 — إتاحة تقرير الحضور بعد الصف 300 وإظهار حدود النتائج

- **Description:** server pagination ، display «عرض X من Y» و paging ؛ واضح caps/export ؛ لا تحميل آلاف ثم slice في المتصفح.
- **Reason / Impact:** لا يستطيع المدير معرفة أن تفاصيلها أقصر من summary أو الوصول للصف 301 ؛ تقرير قد يبدو كاملاً وهو جزئي.
- **Classification / Severity:** Confirmed Issue / Medium. Confirmed Issue.
- **Files / Components affected:** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/reports/page.tsx:264](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/reports/page.tsx:264>)؛ API reports.ts:265–266 يعيد truncated.
- **Evidence:** rows=data.rows.slice(0,300)؛ response frontend type لا يتضمن truncated ولا توجد رسالة limit. Summary يحسب النطاق كله.
- **Acceptance Criteria:** dataset301 يجعل row301 قابل الوصول ويبين count ؛ summary=all / page labels=visible ؛ truncated cap موضح قبل التصدير.
- **Priority / Estimated Complexity:** P2 / M
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.

### T-FE-014 — مفتاح صف تقرير الحضور يعتمد على الاسم القابل للتكرار

- **Description:** return attendanceId/studentId واستخدام attendanceId أو date+studentId ؛ لا index كحل للهوية.
- **Reason / Impact:** React warning وقد reuse خطأ عند filter/refetch ؛ ملائمة name لتحديد الهوية غير صحيحة.
- **Classification / Severity:** Confirmed Issue / Medium. Confirmed Issue للهوية غير الفريدة؛ duplicate output risk عند تطابق أسماء.
- **Files / Components affected:** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/reports/page.tsx:265](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/reports/page.tsx:265>)؛ API [E:/future-kid-main/future-kid-main/apps/api/src/modules/reports.ts:48](<E:/future-kid-main/future-kid-main/apps/api/src/modules/reports.ts:48>).
- **Evidence:** key=`${date}-${student}` حيث student اسم؛ API لا يرجع attendanceId/studentId لهذا التقرير. طفلان بنفس الاسم واليوم يتشاركان key عبر classes/branches.
- **Acceptance Criteria:** طفلان بنفس الاسم والتاريخ يظهران distinct rows عند reorder/filter ، zero duplicate-key console warnings.
- **Priority / Estimated Complexity:** P2 / S
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.

### T-UX-002 — فتح ملف طالب والعودة يعيدان البحث/الفلاتر إلى البداية

- **Description:** query params لل q/status/classId/cursor أو returnTo نسبي آمن؛ حفظ scroll/page UX في cache ؛ breadcrumb يعود للسياق الصحيح.
- **Reason / Impact:** المستخدم يعيد كتابة search وإعادة اختيار filters بعد كل طفل؛ رحلة roster->detail->roster أكثر clicks بشكل متكرر.
- **Classification / Severity:** Confirmed Issue / Medium. Confirmed Issue.
- **Files / Components affected:** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/students/page.tsx:41](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/students/page.tsx:41>)–`:44`،`:129`؛ students/[id]/page.tsx:57–62 ؛ users/page.tsx:44–48 ،:121.
- **Evidence:** search/status محلية فقط، classId قراءة URL أولية لا تحديث URL ؛ ملف الطالب back Link ثابت /app/students ؛ pagination loaded pages ليست موثقة URL.
- **Acceptance Criteria:** search+filters+page ثم open student ثم back يحافظ على جميع القيم والصف المرئي؛ reload/share URL يستعيد الفلاتر.
- **Priority / Estimated Complexity:** P2 / M
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.

### T-UX-003 — حذف درس/ملاحظة سلوك/مسموح له بالاستلام مباشر بلا تأكيد

- **Description:** confirmation بالاسم/التبعات للمحتوى وروابط الاستلام؛ undo لل notes حيث مناسب؛ pending lock.
- **Reason / Impact:** لمس عرضي يحذف محتوى/حدث سلوك أو رابط استلام الطفل من العرض؛ عدم تناسق واضح بين العمليات.
- **Classification / Severity:** Confirmed Issue / Medium. Confirmed Issue (missing error prevention ؛ لا ادعاء فقد دائم لأن backend قد soft-delete).
- **Files / Components affected:** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/lms/page.tsx:379](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/lms/page.tsx:379>)–`:385`؛ care-tabs.tsx:354–360 ؛ details-tab.tsx:143–148.
- **Evidence:** onClick=remove.mutate فوراً؛ بينما classes/branches/meetings لديها ConfirmDialog ؛ لا undo UI في هذه الشاشات.
- **Acceptance Criteria:** first click لا يرسل DELETE ؛ Cancel zero requests ؛ Confirm one request ؛ undo يعيد note إذا تم تبني الخيار.
- **Priority / Estimated Complexity:** P2 / S
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.

### T-A11Y-001 — إجراءات بأيقونة فقط تفتقد accessible name

- **Description:** aria-label «حسابي» و«حذف مادة [اسم]»، icons decorative ؛ تقرير buttons/links name audit.
- **Reason / Impact:** قارئ الشاشة لا يحدد الوجهة/الحذف؛ التحذير متعلق بإجراءات فعلية لا مجرد ديكور.
- **Classification / Severity:** Confirmed Issue / High. Confirmed Issue من شروط DOM ؛ رابط الأسرة لم يُفحص بحساب parent ، وزر المادة يظهر فقط عند وجود صفوف مواد. هذه الحالات لم تظهر في فحوص axe للشاشات الأساسية الحالية؛ تحقق WCAG2.4.4/4.1.2 النهائي يتطلب السيناريوهات المحددة.
- **Files / Components affected:** [E:/future-kid-main/future-kid-main/apps/web/src/app/(portal)/portal/layout.tsx:23](<E:/future-kid-main/future-kid-main/apps/web/src/app/(portal)/portal/layout.tsx:23>)–`:29`؛ lms/page.tsx:168–175.
- **Evidence:** account link: CircleUser aria-hidden و name hidden تحت sm ،ولا aria-label => فارغ في شجرة accessibility على mobile. subject delete button يحتوي Trash2 aria-hidden فقط ولا اسم بكل الأحجام.
- **Acceptance Criteria:** accessibility tree يعطي اسماً غير فارغ عند 320px و desktop ؛ getByRole(link,{name:'حسابي'})؛ automated axe zero button-name/link-name لهذه الحالات.
- **Priority / Estimated Complexity:** P1 / XS
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.

### T-A11Y-002 — حلقة التركيز وحدود المدخلات منخفضة التباين

- **Description:** accessible focus token مستقل داكن (مثال link color بعد قياس) و control border3:1 ؛ إبقاء decorative borders الحالية إن لم تحدد control ؛ hover/dark تحقق منفصل.
- **Reason / Impact:** صعوبة رؤية keyboard focus/محيط input لدى ضعيف البصر على light theme ؛ لا ادعاء أن النص الأساسي كله منخفض التباين.
- **Classification / Severity:** Confirmed Issue / Medium. Confirmed token contrast ؛ تقييم WCAG1.4.11 يتضمن أسلوب العرض النهائي.
- **Files / Components affected:** [E:/future-kid-main/future-kid-main/packages/ui/src/tokens.css:45](<E:/future-kid-main/future-kid-main/packages/ui/src/tokens.css:45>)–`:46`،`:98`–`:100`؛ field.tsx:11–14.
- **Evidence:** إعدادات الاختبار والمصادر المرتبطة في Location هي دليل هذه الفجوة؛ لم يثبت أثر تشغيلي إضافي.
- **Acceptance Criteria:** ratio≥3 ring vs adjacent surfaces في light/dark ؛ controls ذات حدود لازمة≥3 ؛ keyboard tab focus واضح على جميع templates.
- **Priority / Estimated Complexity:** P2 / S
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.

### T-A11Y-003 — radio تقييم الطفل لا يطبق تنقل radiogroup المعتاد

- **Description:** native radio group مع name و legend ، أو Radix RadioGroup يدعم RTL ؛ محطة Tab واحدة لكل معيار و Space للاختيار.
- **Reason / Impact:** تعبئة التقييم أطول؛ سلوك المجموعة لا يوافق توقع المستخدم من دلالة radio.
- **Classification / Severity:** Recommendation / Medium. Confirmed radio implementation gap ؛ Tab+Space يعملان، والتحسين هو تنقل الأسهم المعتاد.
- **Files / Components affected:** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/students/[id]/care-tabs.tsx:262](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/students/[id]/care-tabs.tsx:262>)–`:274`؛ new/page.tsx:367–374.
- **Evidence:** `role=radio` على ستة أزرار، كلها محطات Tab ، بلا معالجات الأسهم أو roving tabindex ؛ مدخلات اختيار ولي الأمر الأساسي بلا `name` مشترك. عشرة معايير تُضيف ستين محطة Tab.
- **Acceptance Criteria:** Tab يدخل المجموعة ويخرجها مرة واحدة؛ الأسهم تنتقل وتختار وفق RTL ؛ قارئ الشاشة يعلن اسم المعيار والدرجة «1 من 6»؛ مجموعات عشرة معايير لا تضيف أكثر من عشر محطات Tab.
- **Priority / Estimated Complexity:** P2 / S
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.

### T-UX-004 — Card view يخفي أعمدة التقارير بلا بديل للوصول

- **Description:** قسم «تفاصيل» قابل للفتح في البطاقة؛ إبقاء الحالة ظاهرة؛ السماح بلف النصوص الأساسية، أو إجراء يفتح تفاصيل كاملة.
- **Reason / Impact:** يفقد التقرير حقولاً عملية على الجوال؛ النصوص الطويلة تُختصر بلا وسيلة كشف داخل البطاقة.
- **Classification / Severity:** Confirmed Issue / Medium. Confirmed rendering behavior ؛ حجم/وضوح النص يحتاج فحص مرئي.
- **Files / Components affected:** [E:/future-kid-main/future-kid-main/packages/ui/src/table.tsx:89](<E:/future-kid-main/future-kid-main/packages/ui/src/table.tsx:89>)–`:94`؛ reports/page.tsx:170–185 ؛ users/page.tsx:135–139.
- **Evidence:** أعمدة `secondary` لا تُركّب في بطاقة الجوال؛ `dd` يستخدم truncate. تقرير الطلاب يجعل guardian و status ثانويين، والصفوف بلا onRowClick أو رابط تفاصيل؛ لا يمكن قراءة هذين الحقلين داخل التقرير المحمول.
- **Acceptance Criteria:** عند 320px يمكن قراءة جميع قيم تقرير سطح المكتب بلمسة واحدة إضافية لكل بطاقة كحد أقصى؛ يمكن كشف الأسماء والأرقام كاملة دون overflow أفقي.
- **Priority / Estimated Complexity:** P2 / S
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.

### T-PERF-002 — تقليل DOM التقارير وإلغاء تركيب العرضين معاً

- **Description:** server pagination من 50 إلى 100 صف؛ تركيب عرض واحد متجاوب أو virtualization عند الحاجة؛ تصدير Excel يستعمل جميع الصفوف خارج DOM.
- **Reason / Impact:** تكلفة render و DOM وذاكرة مرتفعة على الجوال والحاسوب حتى مع إخفاء النسخة الأخرى؛ الأثر الفعلي على INP يحتاج قياساً في production build.
- **Classification / Severity:** Confirmed Issue / Medium. Confirmed rendering pattern / Potential performance impact ؛ لم ننفذ benchmark أو نقس INP لهذه الصفحة.
- **Files / Components affected:** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/reports/page.tsx:158](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/reports/page.tsx:158>)–`:189`؛ [E:/future-kid-main/future-kid-main/packages/ui/src/table.tsx:50](<E:/future-kid-main/future-kid-main/packages/ui/src/table.tsx:50>) و`:84`.
- **Evidence:** DataTable ينفذ rows.map مرتين؛ إحدى النسختين مخفية بـ CSS فقط. عند حد التقرير البالغ 5000 صف، تُركّب 5000 tr و 5000 بطاقة، إضافة إلى الخلايا وعناصر الوصف، دون pagination أو virtualization.
- **Acceptance Criteria:** بيانات 5000 طفل لا تُركّب أكثر من 200 صف منطقي في DOM ؛ تسجيل profile على جهاز متوسط، مع هدف INP لا يزيد عن 200ms وعدم نمو الذاكرة بلا حدود عند التنقل بين الصفحات.
- **Priority / Estimated Complexity:** P2 / M
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.

### T-FE-015 — طبقة API تدعم AbortSignal ولا تمرره queries

- **Description:** تمرير signal من queryFn إلى api لطلبات القراءة؛ لا اعتماد إلغاء المتصفح كوسيلة لإلغاء mutation مالي على الخادم.
- **Reason / Impact:** طلبات الفلاتر والتنقل وتغيير الحساب تستمر على الشبكة والخادم بعد انتفاء الحاجة إليها، حتى عندما يلغي التطبيق queries.
- **Classification / Severity:** Confirmed Issue / Low. Confirmed implementation omission / Potential wasted network ؛ لا يُثبت سباقاً يستبدل نتائج البحث لأن React Query يفصل query keys.
- **Files / Components affected:** [E:/future-kid-main/future-kid-main/apps/web/src/lib/hooks.ts:24](<E:/future-kid-main/future-kid-main/apps/web/src/lib/hooks.ts:24>)–`:25`؛ api.ts:105 ،:124 ؛ session.tsx:86.
- **Evidence:** queryFn يتلقى pageParam فقط؛ api يدعم signal ، لكن context.signal لا يُمرر. غالبية useQuery بالصفحات تتبع النمط نفسه.
- **Acceptance Criteria:** إلغاء البحث أو التنقل يوقف طلب القراءة السابق؛ لا يظهر toast لـ AbortError ؛ تبقى نتائج آخر query صحيحة.
- **Priority / Estimated Complexity:** P3 / S
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.

### T-SEO-001 — تمييز تعطل CMS عن اختفاء الصفحة والحفاظ على آخر محتوى صالح

- **Description:** الاحتفاظ بآخر public snapshot صالح مع سياسة stale-on-error ؛ تمييز تعطل المصدر عن عدم وجود الصفحة؛ 503 و Retry-After عند تعطل المصدر دون snapshot ؛ منع نشر sitemap مبتور.
- **Reason / Impact:** انقطاع مؤقت قد يبدو حذفاً للصفحات المخصصة للزائر ومحرك البحث؛ يمكن فهرسة صفحة التحذير مكان المحتوى.
- **Classification / Severity:** Confirmed Issue / Medium. Confirmed code behavior ؛ لم ننفذ انقطاعاً حياً للخدمة.
- **Files / Components affected:** [E:/future-kid-main/future-kid-main/apps/web/src/lib/public-site.ts:17](<E:/future-kid-main/future-kid-main/apps/web/src/lib/public-site.ts:17>)–`:20`؛ site-page.tsx:108–124 ؛ sitemap.ts:12–32.
- **Evidence:** getPublicSite يحول فشل fetch إلى null ؛ معرفة slug المخصص تتطلب site.content قبل فرع عرض التحذير؛ عند تعطل المصدر يُستدعى notFound لصفحة مخصصة. المسارات المعروفة تعرض تحذيراً في استجابة 200 ؛ sitemap يفقد الصفحات المخصصة إذا فشل المصدر.
- **Acceptance Criteria:** محاكاة CMS offline في بيئة معزولة لا تحول published custom URL إلى 404 ؛ يعود محتوى سابق محدد الصلاحية أو 503 ؛ يحافظ sitemap على آخر عناوين سليمة.
- **Priority / Estimated Complexity:** P2 / M
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.

### T-FIN-001 — إجماليات كشف الطالب محسوبة من أحدث 200 صف فقط

- **Description:** SQL aggregate شامل لنفس نطاق المؤسسة/الطفل منفصل عن pagination ؛ أضف `nextCursor`/count لقوائم التاريخ؛ لا تستخدم capped rows لحساب totals.
- **Reason / Impact:** بعد 201+ invoice أو payment يصبح إجمالي الالتزامات/القبض غير شامل؛ reversal في أحدث القائمة قد لا يقابله original payment الذي خرج منها، فتتأثر unallocated. ليس ادعاء أن بيانات اليوم تجاوزت 200.
- **Classification / Severity:** Confirmed Issue / High. **Confirmed Issue (static)**
- **Files / Components affected:** `GET /api/finance/students/:studentId/statement`، [finance.ts](E:/future-kid-main/future-kid-main/apps/api/src/modules/finance.ts:141) و[aggregation](E:/future-kid-main/future-kid-main/apps/api/src/modules/finance.ts:734).
- **Evidence:** queries invoices/payments تحمل `LIMIT 200` مستقلين؛ billed/paid/outstanding/received/unallocated كلها `.reduce()` على هذه القوائم فقط، بدون `truncated` أو cursor. حد القوائم يُطبَّق أيضًا على totals.
- **Acceptance Criteria:** fixture مع 250 invoices و 250 payments/reversals يعطي نفس إجمالي ledger SQL ؛ paging لا يغير totals ؛ لا توجد صفوف مكررة/مفقودة بين الصفحات.
- **Priority / Estimated Complexity:** P1 / M
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.

### T-FIN-002 — توليد الفاتورة الشهرية يعتمد على NOT EXISTS دون uniqueness

- **Description:** explicit billing_period + invoice source ؛ UNIQUE partial key `(organization_id,student_id,fee_type,billing_period)` للتوليد الدوري، `ON CONFLICT DO NOTHING`؛ migration مدروسة للبيانات الحالية؛ lock branch+month يمكن أن يكون دعمًا إضافيًا.
- **Reason / Impact:** طلبا generate متزامنان قد يريان غياب الفواتير ويصدران فاتورتين للطفل/الشهر.
- **Classification / Severity:** Potential Risk / High. **Potential Risk (concurrency; missing invariant confirmed statically)**
- **Files / Components affected:** `POST /api/finance/invoices/generate`، [finance.ts](E:/future-kid-main/future-kid-main/apps/api/src/modules/finance.ts:132)، [route](E:/future-kid-main/future-kid-main/apps/api/src/modules/finance.ts:285)، [schema](E:/future-kid-main/future-kid-main/packages/db/migrations/0005_finance.sql:10).
- **Evidence:** `INSERT … SELECT … NOT EXISTS` يختبر `fee_type='tuition' AND description=$3`، بدون row/advisory lock أو billing-period UNIQUE index. invoices لها PK و`UNIQUE(organization_id,id)` فقط. التكرار المتسلسل يتجنب الإضافة؛ التزامن غير محمي بالـ NOT EXISTS وحدها في READ COMMITTED.
- **Acceptance Criteria:** 10 concurrent generates على test DB مخصصة لاحقًا → فاتورة واحدة لكل طالب وفترة؛ إعادة الطلب ترجع created=0 ؛ فواتير يدوية مستقلة لا تتعطل.
- **Priority / Estimated Complexity:** P1 / M
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.

### T-FIN-005 — cursor المصروفات لا يطابق ترتيب القائمة، فتُتخطى سجلات صحيحة

- **Description:** cursor مشفر/validated يحمل `(spentOn,createdAt,id)`؛ predicate tuple وترتيب ORDER BY مطابقان بالكامل؛ index يتبع نفس أعمدة order وفق EXPLAIN.
- **Reason / Impact:** المحاسب قد لا يرى مصروفًا عبر pagination عند إدخال مصروف بتاريخ قديم/مختلف عن يوم التسجيل؛ financial summary المنفصل لا يتأثر بهذا المثال، لكن القائمة لا تعرض كل ledger entries.
- **Classification / Severity:** Confirmed Issue / High. **Confirmed Issue (static + pure in-memory reproduction)**
- **Files / Components affected:** `GET /api/finance/expenses`، [query](E:/future-kid-main/future-kid-main/apps/api/src/modules/finance.ts:89) و[cursor](E:/future-kid-main/future-kid-main/apps/api/src/modules/finance.ts:558).
- **Evidence:** `ORDER BY spent_on DESC, created_at DESC, id DESC`، بينما cursor يحمل `(created_at,id)` فقط و WHERE يقارن هذا الزوج. لا يحمل `spent_on`، وهو أول مفتاح ترتيب. مثال ذاكرة فقط: A(spent 5 أكتوبر، created 1 أكتوبر)، B(spent 4 أكتوبر، created 5 أكتوبر)، C(spent 3 أكتوبر، created 30 سبتمبر). الترتيب الصحيح A ثم B ثم C. صفحة بحجم 1 تعيد A ، لكن created_at < created(A) يعيد C ويتخطى B. لم يُكتب هذا المثال إلى قاعدة البيانات.
- **Acceptance Criteria:** fixture مع 20 backdated expenses ، تواريخ متساوية و IDs مختلفة؛ traversal بكل page sizes1/2/5 يعيد نفس full sorted IDs مرة واحدة، بلا skip/duplicate ؛ رفض malformed cursor400.
- **Priority / Estimated Complexity:** P1 / S
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.

### T-FIN-003 — race بين credit note وتسوية invoice

- **Description:** تحقق DB invariant `credited + allocated ≤ original invoice amount` داخل trigger بعد نفس lock ، أو acquire invoice lock قبل قراءة الرصيد مع invariant DB كدفاع إضافي.
- **Reason / Impact:** سيناريو محتمل لم يُنفذ: credit note يقرأ 100 غير مسددة؛ payment يسدد 100 ويعمل commit ؛ credit INSERT يأخذ القفل بعد ذلك ويقبل-100 لأن trigger يقارن الائتمان بأصل الفاتورة فقط. يصبح billed=0 و paid=100. القفل يأتي بعد precheck ولا يعيد فحص الرصيد الحالي.
- **Classification / Severity:** Potential Risk / High. **Potential Risk (concurrency; code path documented)**
- **Files / Components affected:** [credit note route](E:/future-kid-main/future-kid-main/apps/api/src/modules/finance.ts:315)، [DB reversal trigger](E:/future-kid-main/future-kid-main/packages/db/migrations/0005_finance.sql:115)، [allocation lock](E:/future-kid-main/future-kid-main/packages/db/migrations/0005_finance.sql:202).
- **Evidence:** API يقرأ outstanding ثم يقارنه قبل `INSERT`. DB invoice reversal acquires invoice lock لكنه يفحص `Σcredit ≤ original amount` فقط، ولا يعيد فحص paid allocations/outstanding. Allocation trigger يفحص billed/paid تحت نفس invoice lock.
- **Acceptance Criteria:** concurrent payment/credit في الاتجاهين لا يسمح ب negative outstanding ؛ طلب زائد يعيد 409/422 ؛ query invariant على test ledger تعيد صفر مخالفات. لا يُشغَّل هذا الاختبار على DB الحالية أثناء audit.
- **Priority / Estimated Complexity:** P1 / M
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.

### T-FIN-004 — أوامر قبض/مصروف/payout بلا idempotency key

- **Description:** idempotency على كتابة الأموال scoped organization+actor+operation ؛ hash canonical payload ؛ persistence في نفس transaction ، ترجع response السابق؛ conflicting same-key payload →409.
- **Reason / Impact:** timeout بعد commit ثم إعادة المحاولة قد يكرر سجل المال أو يترك credit زائد. هذه ليست gateway double-charge مثبتة؛ التطبيق يسجل payments.
- **Classification / Severity:** Potential Risk / High. **Potential Risk (retry failure mode; API contract gap confirmed)**
- **Files / Components affected:** [payment creation](E:/future-kid-main/future-kid-main/apps/api/src/modules/finance.ts:405)، [expense creation](E:/future-kid-main/future-kid-main/apps/api/src/modules/finance.ts:585)، [payout](E:/future-kid-main/future-kid-main/apps/api/src/modules/payroll.ts:339)، [payment schema](E:/future-kid-main/future-kid-main/packages/shared/src/finance.ts:79).
- **Evidence:** كل POST ينشئ UUID جديدًا؛ لا Idempotency-Key header/store/request hash أو unique operation key. `reference` نص افتراضي فارغ وغير unique. advisory locks تمنع over-allocation لكنها لا تمنع تكرار إدخال القبض غير الموزع أو مصروف.
- **Acceptance Criteria:** 20 إعادة لنفس المفتاح ومنها concurrent → transaction واحدة ونفس ID ؛ payload مختلف لنفس المفتاح 409 ؛ audit entry واحدة؛ مفتاح جديد يسمح بعملية مقصودة جديدة.
- **Priority / Estimated Complexity:** P1 / M
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.

### T-BE-001 — enqueue ملف قد ينتظر Redis بلا حد في request path

- **Description:** producer fail-fast ب connectTimeout/maxRetries bounded و enqueue deadline ؛ outbox أو compensation/reconciliation للملف وال job ؛ تحقق أن status compensation يتم بسياق يسمح بـ UPDATE ، لأن teacher/accountant upload policies لا تمنحهما UPDATE files.
- **Reason / Impact:** انقطاع Redis بين rate-limit/upload/enqueue يحتجز الطلب وال buffer ؛ catch الذي يغير scan_status قد لا يصل إليه بسرعة، ويتبعه orphan/pending behavior.
- **Classification / Severity:** Potential Risk / High. **Potential Risk (availability; configuration gap confirmed)**
- **Files / Components affected:** [queue.ts](E:/future-kid-main/future-kid-main/apps/api/src/files/queue.ts:14)، [upload waits](E:/future-kid-main/future-kid-main/apps/api/src/modules/files.ts:141).
- **Evidence:** queue producer نفسه `maxRetriesPerRequest:null` ثم `await queue.add()` دون timeout/abort ؛ BullMQ worker يحتاج unlimited retries ، producer داخل HTTP لا يحتاجها. توجد آلية notification queue ذات maxRetries=1/deadline5s لكنها غير مستخدمة هنا.
- **Acceptance Criteria:** Redis غير متاح أثناء enqueue → جواب 503 خلال≤5 ث مع status قابل للاسترداد؛ عودة Redis تعالج/تعيد scan مرة واحدة؛ لا pending صامتة ولا promises غير محدودة.
- **Priority / Estimated Complexity:** P1 / S
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.

### T-SEC-001 — دعم key versions موجود في المكتبة لكنه غير موصل إلى API/worker

- **Description:** KEYRING متوافق API/worker مع current version configurable ، old versions read-only ، migration worker resumable يغير row ciphertext/AAD بأمان؛ backup keys و rotation runbook.
- **Reason / Impact:** تغيير env key مباشرة يبقي ciphertext معلّمًا v1 ويجعل health/national IDs/TOTP/queued emails القديمة غير قابلة للفك بالمفتاح الجديد؛ إبقاء المفتاح بلا خطة يصعّب التعامل مع compromise.
- **Classification / Severity:** Confirmed Issue / High. **Confirmed Issue (rotation capability gap); consequence conditional on key replacement**
- **Files / Components affected:** [app.ts](E:/future-kid-main/future-kid-main/apps/api/src/app.ts:62)، [worker](E:/future-kid-main/future-kid-main/apps/worker/src/main.ts:29)، [cipher](E:/future-kid-main/future-kid-main/packages/db/src/crypto.ts:38).
- **Evidence:** كلاهما `currentVersion:1, keys:{1:keyFromBase64(DATA_ENCRYPTION_KEY)}`؛ لا keyring configuration أو re-encryption job ؛ `needsRotation` غير مستخدم في callers المقروءين.
- **Acceptance Criteria:** v1 data تُقرأ بعد تفعيل v2 ؛ كل write جديد v2 ؛ batch rotation idempotent وقابل للاستئناف؛ count(v1)=0 ثم retirer v1 بعد queue/backup retention ؛ TOTP/رسائل قديمة لا تنقطع. يتفق ذلك مع [OWASP Key Management](https://cheatsheetseries.owasp.org/cheatsheets/Key_Management_Cheat_Sheet.html).
- **Priority / Estimated Complexity:** P1 / M
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.

### T-BE-002 — handover اليدوي للحساب يحتاج CLI وحالة التسليم مخفية في إعادة الإصدار

- **Description:** أعِد delivery بكل endpoints ؛ handover مع authorization/re-auth/session audit ومرة واحدة أو قناة OTP/رسالة آمنة؛ وضح CLI fallback عندما لا تتوفر قناة، ولا تعرض URLs داخل logs.
- **Reason / Impact:** الإدارة تحتاج تدخل operator للوصول إلى CLI ، والـ reissue screen لا تميز emailed/queued/manual ؛ مستخدم phone-only ليس لديه رحلة مكتملة ذاتيًا من dashboard.
- **Classification / Severity:** Confirmed Issue / Medium. **Confirmed Issue (workflow/API feedback gap)**
- **Files / Components affected:** [notifier](E:/future-kid-main/future-kid-main/apps/api/src/notify.ts:38)، [no email fallback](E:/future-kid-main/future-kid-main/apps/api/src/notify.ts:92)، [queue fallback](E:/future-kid-main/future-kid-main/apps/api/src/notify.ts:115)، [user links response](E:/future-kid-main/future-kid-main/apps/api/src/modules/users.ts:390).
- **Evidence:** manual/no-email/queue-failure تُرجع manual بلا handover URL في dashboard ؛ raw token لا يُحفظ خارج الاختبار. `/users/:id/links` يعيد expiresAt فقط رغم أن service يعيد delivery. يوجد CLI صالح `activation-link` و`password-reset-link` في [cli.ts](E:/future-kid-main/future-kid-main/apps/api/src/cli.ts:144)، يعيد إصدار رابط جديد؛ لذلك ليست استحالة تفعيل الحساب.
- **Acceptance Criteria:** manual result يبين instruction/action قابلة للتنفيذ؛ staff يعرف عدم إرسال بريد؛ إعادة الإصدار لا توحي email sent ؛ token لا يُعرض ل role غير مخول ولا يُنسخ في logs.
- **Priority / Estimated Complexity:** P2 / S
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.

### T-SEC-002 — سلطة revocation موزعة بين PostgreSQL و Redis دون fallback موثوق

- **Description:** DB-authoritative session version/family validity check أو durable outbox لمؤشرات invalidation مع fallback DB عند الشك؛ تحقق exec result ؛ لا تعتبر missing Redis marker دائمًا دليل valid بعد recovery.
- **Reason / Impact:** إذا فشل وضع marker بعد DB commit أو فقد Redis marker ثم عاد متاحًا، يمكن JWT قديم لحساب ما زال active العمل حتى انتهاء access TTL (الافتراضي 600 ث) رغم logout/password reset. أثناء outage نفسه الطلبات fail closed ، وهذه نقطة جيدة. Compose AOF يقلل loss risk لكنه لا يجعل commit بين المخزنين atomic.
- **Classification / Severity:** Potential Risk / High. **Potential Risk (partial failure/recovery)**
- **Files / Components affected:** [logout](E:/future-kid-main/future-kid-main/apps/api/src/auth/service.ts:524)، [password change](E:/future-kid-main/future-kid-main/apps/api/src/auth/service.ts:573)، [revocation store](E:/future-kid-main/future-kid-main/apps/api/src/auth/revocation.ts:23)، [request authentication](E:/future-kid-main/future-kid-main/apps/api/src/auth/middleware.ts:58).
- **Evidence:** DB sessions revoke commits أولًا ثم Redis marker ؛ authenticate checks Redis marker فقط ثم active user context ، ولا يقرأ session family DB. Redis `multi().exec()` results لا تُفحص للأخطاء الفردية.
- **Acceptance Criteria:** injected marker-write failure + Redis restart ثم recovery لا يقبل revoked access token ؛ logout/password-reset response يصف النتيجة بدقة؛ لا يعود token للعمل بعد الخدمة. مرجع [OWASP Session Management](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html).
- **Priority / Estimated Complexity:** P1 / M
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.

### T-SEC-003 — contract bearer token في path غير محجوب صراحةً في Sentry

- **Description:** scrub event.request.url و breadcrumbs/spans/exception URL strings بنفس helper مع allowlist ؛ synthetic telemetry regression test دون outbound transport.
- **Reason / Impact:** عند تفعيل Sentry وتسجيل error متعلق بمسار share contract ، integration قد يلحق URL يحوي bearer link. لا توجد DSN/production telemetry راجَعناها ولا يُعلن أنه تسرب فعلي.
- **Classification / Severity:** Potential Risk / Medium. **Potential Risk (deployment/integration; no telemetry captured)**
- **Files / Components affected:** [contract URL](E:/future-kid-main/future-kid-main/apps/api/src/modules/contracts.ts:160)، [Sentry scrub](E:/future-kid-main/future-kid-main/packages/node/src/sentry.ts:31).
- **Evidence:** public contract URL يحمل raw token في path `/api/public/contracts/:token`. request logger يحجبه عبر `maskUrl`، بينما beforeSend يحذف query_string/cookies/data لكن لا يحجب request.url path ؛ تعطيل `urlQueryParams` لا يعبر عن path token.
- **Acceptance Criteria:** synthetic error على contract route ب token وهمي لا يحتوي envelope النهائي على token في أي field ؛ requestId والمسار normalized يبقيان صالحين للتشخيص.
- **Priority / Estimated Complexity:** P2 / S
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.

### T-PERF-001 — uploads buffered في RAM دون حد aggregate concurrency

- **Description:** bounded per-actor+replica inflight uploads ، streaming quarantine/direct signed upload عبر bucket محدد مع finalization checks ، max queue depth لل hash jobs مع 503/Retry-After ؛ retain existing MIME/sanitization checks.
- **Reason / Impact:** 100 uploads عند الحجم الأقصى تحتاج نظريًا≥1.5GiB قبل copies/processing ؛ النتيجة الفعلية تعتمد replica memory/traffic ولم تُقَس. queue stall يضاعف أثر الطلبات المحتجزة.
- **Classification / Severity:** Potential Risk / Medium. **Potential Risk (capacity)**
- **Files / Components affected:** [multer](E:/future-kid-main/future-kid-main/apps/api/src/modules/files.ts:30)، [S3 buffering](E:/future-kid-main/future-kid-main/packages/files/src/storage.ts:86)، [password wait queue](E:/future-kid-main/future-kid-main/apps/api/src/auth/password.ts:29).
- **Evidence:** كل upload يصل إلى 15MiB داخل memoryStorage ؛ storage.get يعيد كامل Buffer ؛ لا semaphore لل uploads/inflight aggregate bytes. Global IP request rate هو عدد طلبات وليس memory admission control. hash concurrency محدود لكن انتظار hashes array بلا max backlog.
- **Acceptance Criteria:** load test آمن على fixture لاحقًا (مثلاً 50 parallel15MiB) لا يتجاوز memory budget المحدد ولا يؤثر p95 read API فوق budget ؛ saturation returns429/503 ؛ orphan quarantine cleanup موثق.
- **Priority / Estimated Complexity:** P2 / M
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.

### T-DB-001 — اليوم المالي لا يستخدم timezone المؤسسة في جميع المسارات

- **Description:** موحد organization-local calendar date في views/defaults/API ؛ احتفظ timestampsUTC للأحداث مع display المحلي.
- **Reason / Impact:** إذا DB UTC ، الفترة بين منتصف ليل القاهرة ومنتصف ليل UTC قد تختلف overdue counts/aging وتاريخ expense الافتراضي. في multi-timezone organizations لا يمكن DB global timezone أن يلائم الكل.
- **Classification / Severity:** Confirmed Issue / Medium. **Confirmed Issue (inconsistent implementation); runtime effect conditional on DB timezone**
- **Files / Components affected:** [invoice overdue view](E:/future-kid-main/future-kid-main/packages/db/migrations/0005_finance.sql:244)، [org day helper](E:/future-kid-main/future-kid-main/apps/api/src/http/kit.ts:63)، [finance defaults](E:/future-kid-main/future-kid-main/apps/api/src/modules/finance.ts:601).
- **Evidence:** `invoice_balances.overdue = due_on < current_date`، بينما attendance/report aging يستخدم `(now() AT TIME ZONE organization.timezone)::date`؛ expense/credit note default dates أيضًا current_date. provisioning default Africa/Cairo ؛ لم يُفحص timezone الحي للـ DB.
- **Acceptance Criteria:** frozen clocks حول Cairo midnight و DST boundaries تعطي نفس overdue state في dashboard/list/aging ؛ expense date=org-local date ؛ مؤسسة ثانية timezone مختلفة تعمل بنفس DB.
- **Priority / Estimated Complexity:** P2 / S
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.

### T-DB-002 — runtime app_user مُنح partition DDL عبر SECURITY DEFINER

- **Description:** grant فقط dedicated maintenance role/owner ، allowlist four known parent tables ، bounded span/count ، owner-safe search_path كما هو؛ أبقِ runtime DB role بلا DDL.
- **Reason / Impact:** من يحمل runtime DB credentials لديه indirect DDL وتأثير availability يتجاوز CRUD ؛ ليس exploit HTTP مثبتًا ولا SQLi مثبتًا. طلب from قديم جدًا يوسع loops/DDL.
- **Classification / Severity:** Potential Risk / Medium. **Potential Risk (least privilege; grant confirmed)**
- **Files / Components affected:** [partition helper](E:/future-kid-main/future-kid-main/packages/db/migrations/0001_extensions_and_helpers.sql:170)، [grant](E:/future-kid-main/future-kid-main/packages/db/migrations/0001_extensions_and_helpers.sql:222).
- **Evidence:** SECURITY DEFINER function ينشئ partitions لأي passed partitioned table ؛ `app_user` له EXECUTE ، بينما deploy runbook يصف owner-only maintenance. فحص الفترة يقيد `p_to ≤ now+5years` و`to≥from` لكنه لا يقيد lower bound أو span/max number of partitions.
- **Acceptance Criteria:** استدعاء app_user يرجع permission denied ؛ دور الصيانة ينشئ partitions للجداول المعتمدة فقط، ضمن الحد المسموح للفترة؛ المدى التاريخي المفرط مرفوض؛ migrations الحالية تعمل.
- **Priority / Estimated Complexity:** P2 / S
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.

### T-DX-001 — منع الاختبارات من الاتصال بقاعدة غير مخصصة للاختبار

- **Description:** shared test-target guard قبل إنشاء connection: أسماء قواعد allowlisted _test/_e2e ، رفض DATABASE_URL fallback ، التأكد runtime و migration URL لنفس disposable host/database وال role المتوقع؛ اجعل resetDatabase يتطلب purpose/explicit allowed target للـ test path. CLI local reset يملك آلية منفصلة واضحة لا تُستعمل تلقائياً في tests.
- **Reason / Impact:** خطأ إعداد أو تشغيل pnpm test من shell له env مختلفة قد يمحو أو يلوث قاعدة حقيقية. setup الحالي يولد futurekid_test كما يجب، لكنه ليس barrier عند env custom.
- **Classification / Severity:** Confirmed Issue / High. Confirmed Issue (غياب guard ثابت)؛ فقدان بيانات فعلي لم يُختبر ولم يُلاحظ.
- **Files / Components affected:** [packages/db/test/global-setup.ts:9–12](<E:/future-kid-main/future-kid-main/packages/db/test/global-setup.ts:9>)؛ [packages/db/src/migrate.ts:159–167](<E:/future-kid-main/future-kid-main/packages/db/src/migrate.ts:159>)؛ [apps/api/test/helpers.ts:15–21](<E:/future-kid-main/future-kid-main/apps/api/test/helpers.ts:15>)؛ [apps/worker/test/worker.test.ts:12](<E:/future-kid-main/future-kid-main/apps/worker/test/worker.test.ts:12>)؛ [packages/db/src/cli.ts:15–22,49–51](<E:/future-kid-main/future-kid-main/packages/db/src/cli.ts:15>).
- **Evidence:** global setup يمرر TEST_MIGRATION_DATABASE_URL مباشرة إلى resetDatabase الذي ينفذ DROP SCHEMA public/app CASCADE بلا تحقق اسم القاعدة. API و worker helpers يقبلان DATABASE_URL العادي fallback إذا TEST_DATABASE_URL غائب. CLI يكتفي APP_ENV local/test. بالمقابل e2e-prepare.ts:37–38 يتحقق suffix _e2e ؛ الفجوة ليست افتراضاً عامًا.
- **Acceptance Criteria:** مع missing TEST_DATABASE_URL أو URL مستقبلية/production-like يفشل test bootstrap قبل استدعاء pg ؛ مع owner/runtime mismatch يفشل؛ unit regressions تثبت no connect/no DROP ؛ المسارات السليمة تعمل على قاعدة disposable. لا تختبر الرفض بالاتصال بقاعدة إنتاج.
- **Priority / Estimated Complexity:** P0 / S
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.

### T-SEC-004 — استبعاد البيانات الخاصة وملفات الدخول من Docker build context

- **Description:** استبعاد **/.data ، **/e2e/.auth ، **/test-results ، **/playwright-report ، backups ، **/*.dump ، lighthouse و capture artifacts ؛ يفضل COPY allowlist أو build context مصغر.
- **Reason / Impact:** build محلي/remote يرسل ملفات خاصة إلى daemon/builder وتدخل cached intermediate layers ؛ gitignore لا يحمي Docker context.
- **Classification / Severity:** Potential Risk / High. Confirmed configuration gap; exposure potential. لم يثبت تسريب في runtime image.
- **Files / Components affected:** [.dockerignore:1–12](<E:/future-kid-main/future-kid-main/.dockerignore:1>)؛ [infra/docker/web.Dockerfile:11](<E:/future-kid-main/future-kid-main/infra/docker/web.Dockerfile:11>)؛ [infra/docker/node-service.Dockerfile:16,23](<E:/future-kid-main/future-kid-main/infra/docker/node-service.Dockerfile:16>)؛ [infra/docker/migrate.Dockerfile:14,20](<E:/future-kid-main/future-kid-main/infra/docker/migrate.Dockerfile:14>)؛ [.gitignore:67,71,79–80](<E:/future-kid-main/future-kid-main/.gitignore:67>).
- **Evidence:** COPY . . مع تجاهل env ولكن بلا **/.data أو e2e/.auth أو backups/*.dump أو test-results. وجود .data و apps/api/.data و apps/web/e2e/.auth و test-results تحقق بالأسماء فقط؛ محتواها لم يُفتح. README/docs يحددان .data لتخزين خاص/activation instructions و.auth ل credentials synthetic.
- **Acceptance Criteria:** ملفات marker وهمية داخل تلك المجلدات لا تدخل context/intermediate/runtime images ؛ source/public/migrations لا تزال تصل ويجتاز Compose smoke.
- **Priority / Estimated Complexity:** P1 / S
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.

### T-QA-003 — نجاح صفحات عامة لا يثبت جودة الشاشات الحساسة

- **Description:** role fixtures production build لشاشات student wizard/attendance/finance/payroll و portal child ؛ axe automated + keyboard focus/Tab/Escape وال screen-reader manual ؛ mobile/tablet matrix (320/390/768/1280)، WebKit للمسارات الرئيسية؛ signed-in Lighthouse أو synthetic traces ببيانات وهمية.
- **Reason / Impact:** regressions في keyboard/focus/modal/error announcement/finance forms/Safari أو performance signed-in قد تمر CI.
- **Classification / Severity:** Confirmed Issue / Medium. Confirmed test-scope gap ؛ جودة السيناريوهات غير المختبرة ليست فاشلة بالافتراض.
- **Files / Components affected:** [apps/web/lighthouserc.cjs:10–35](<E:/future-kid-main/future-kid-main/apps/web/lighthouserc.cjs:10>)؛ [apps/web/playwright.config.ts:30–40](<E:/future-kid-main/future-kid-main/apps/web/playwright.config.ts:30>)؛ [apps/web/e2e/mobile.spec.ts:4–39](<E:/future-kid-main/future-kid-main/apps/web/e2e/mobile.spec.ts:4>)؛ [apps/web/e2e/site.spec.ts:3–19](<E:/future-kid-main/future-kid-main/apps/web/e2e/site.spec.ts:3>).
- **Evidence:** Lighthouse desktop واحد ل public/login ؛ browser engine واحد؛ mobile smoke محدود. اختبار اسمه accessible لا يقيس سوى lang/dir/H1/nav/no pageerror.
- **Acceptance Criteria:** صفر serious/critical axe violations على المسارات المحددة؛ كل modal keyboard reachable/trap/return focus ؛ form errors announced ؛ لا overflow عند عروض matrix ؛ critical journey يعمل Chromium و WebKit. لا تعد ذلك شهادة WCAG كاملة.
- **Priority / Estimated Complexity:** P2 / M
- **Dependencies:** T-DX-001

### T-QA-004 — لا توجد Coverage نسبة مقاسة أو اختبارات UI component مستقلة

- **Description:** baseline V8 coverage لـ logic القابلة للعزل، branch metrics للمكونات الحرجة API auth/finance/files/shared ؛ اختبارات behavior صغيرة لل forms/hooks ذات bugs فعلية. لا تكتب اختبارات تعكس implementation ولا تستخدم 95% arbitrary whole-repo.
- **Reason / Impact:** عدد الاختبارات الكبير لا يبين branch gaps أو تغطية money/session/retry ؛ form logic أصعب في regression isolation.
- **Classification / Severity:** Confirmed Issue / Medium. Confirmed coverage measurement gap ؛ الاختبارات الموجودة ليست غائبة.
- **Files / Components affected:** [apps/api/vitest.config.ts:3–8](<E:/future-kid-main/future-kid-main/apps/api/vitest.config.ts:3>)؛ [packages/db/vitest.config.ts:3–12](<E:/future-kid-main/future-kid-main/packages/db/vitest.config.ts:3>)؛ [apps/web/package.json:6–15](<E:/future-kid-main/future-kid-main/apps/web/package.json:6>)؛ [.github/workflows/ci.yml:66](<E:/future-kid-main/future-kid-main/.github/workflows/ci.yml:66>).
- **Evidence:** إعدادات الاختبار والمصادر المرتبطة في Location هي دليل هذه الفجوة؛ لم يثبت أثر تشغيلي إضافي.
- **Acceptance Criteria:** تقرير branch/line/function by package محفوظ CI ، threshold يحدد بعد baseline لمنع decline ، سيناريوهات boundary/retry/concurrency/errors واضحة. لا نحول functional completion إلى coverage.
- **Priority / Estimated Complexity:** P2 / M
- **Dependencies:** T-DX-001

### T-OPS-005 — Production readiness غير مثبتة لخدمات المزود والتعافي والحمل

- **Description:** staging release evidence commit/image revision ، real HTTPS/private durable bucket/SMTP أو verified operator delivery ، complete DB+bucket+key restore drill ، SLO/RTO/RPO وال alert ownership ، workload load plan حسب active concurrency لا user count وحده.
- **Reason / Impact:** التطبيق المحلي العامل يمكن أن يفشل في استرجاع الصور أو account delivery/restore في production. دعم مليون سجل أو 100k users غير مثبت بال design فقط.
- **Classification / Severity:** Potential Risk / High. Potential Risk / release gate (ليس absent architecture أو bug مؤكد).
- **Files / Components affected:** [docs/completion-report.md:134–142](<E:/future-kid-main/future-kid-main/docs/completion-report.md:134>)؛ `docker-compose.yml:18–23,93–95`؛ [docs/runbooks/deploy.md:31–43,102–105,128–155](<E:/future-kid-main/future-kid-main/docs/runbooks/deploy.md:31>).
- **Evidence:** default S3 stand-in وقيم local ، manual email defaults ، docs تقول Docker غير متاح لل run التاريخي وخدمات SMTP/HTTPS/bucket provider لم تُختبر؛ CI smoke موجود لكنه لا يثبت configuration staging الحالي.
- **Acceptance Criteria:** failed queues/5xx/dependency alarms تصل operator ، signed private links تعمل/revoke ، SMTP أو manual recovery demonstrable ، restore drill يعيد encryption/TOTP/statement/sample bucket ، p95/errors/resources measured at agreed concurrent workload. لا نطالب نشر/تغيير configs خلال AUDIT MODE.
- **Priority / Estimated Complexity:** P1 / M
- **Dependencies:** T-SEC-001 ، T-SEC-004

### T-DX-006 — تعليق Workspace من خطة migration ملغاة

- **Description:** صحح التعليق وأضف legacy README banner/direct path guidance. 
- **Reason / Impact:** مطور جديد قد يختار pipeline/data migration غير مطلوب.
- **Classification / Severity:** Confirmed Issue / Low. 
- **Files / Components affected:** [pnpm-workspace.yaml:5](<E:/future-kid-main/future-kid-main/pnpm-workspace.yaml:5>) مقابل [README.md:19–23](<E:/future-kid-main/future-kid-main/README.md:19>) و[docs/DECISIONS.md:124–140](<E:/future-kid-main/future-kid-main/docs/DECISIONS.md:124>).
- **Evidence:** until cut-over Phase 7 يوحي بخطة migration قديمة؛ القرار الحالي starts fresh ولا يغير Mongo.
- **Acceptance Criteria:**  جميع run commands تطابق actual directory و ADR-020 بلا cut-over claim obsolete.
- **Priority / Estimated Complexity:** P3 / XS
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.

### T-UX-005 — توجيه تنبيهات اللوحة إلى السجلات المطلوبة مباشرة

- **Description:** استعمل /app/finance?tab=invoices&status=overdue ، واجعل تبويب المرتبات وشهره مطابقين للتنبيه؛ أعد قراءة params في الصفحة.
- **Reason / Impact:** الوصول من التنبيه للفواتير المتأخرة يحتاج رابط التنبيه ثم اختيار التبويب ثم الفلتر، بدلاً من تعامل واحد.
- **Classification / Severity:** Recommendation / Medium. Recommendation
- **Files / Components affected:** [apps/web/src/app/(dashboard)/app/page.tsx](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/page.tsx:46>)؛ [apps/web/src/app/(dashboard)/app/finance/page.tsx](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/finance/page.tsx:63>)
- **Evidence:** ALERT_HREF ينقل إلى /app/finance فقط و FinancePage يبدأ tab=summary. هذه قراءة تدفق واجهة؛ ليست قياس تجربة مستخدم لمجموعة أشخاص.
- **Acceptance Criteria:** ضغط تنبيه التأخر يعرض تبويب الفواتير مع status=overdue في نقرة واحدة؛ Refresh و Back يحافظان على الحالة.
- **Priority / Estimated Complexity:** P2 / S
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.

### T-ARC-001 — استخراج منطق المجالات ومفاتيح query من الملفات الكبيرة تدريجياً

- **Description:** ابدأ finance command services و queries مستقلة مع router thin ، ثم typed endpoint/query-key registry و form adapters ؛ حافظ على withTenant والحدود والصلاحيات.
- **Reason / Impact:** يصبح تغيير قاعدة حفظ واحدة محتاجاً لتعديل عدة نقاط، وتزيد احتمالات نسيان invariant أو invalidate.
- **Classification / Severity:** Recommendation / Medium. Recommendation
- **Files / Components affected:** [apps/api/src/modules/finance.ts](<E:/future-kid-main/future-kid-main/apps/api/src/modules/finance.ts:177>)؛ [apps/api/src/modules/students.ts](<E:/future-kid-main/future-kid-main/apps/api/src/modules/students.ts:101>)؛ [apps/web/src/app/(dashboard)/app/students/new/page.tsx](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/students/new/page.tsx:1>)
- **Evidence:** الملفات متعددة مئات الأسطر؛ الاختلافات المثبتة في error mapping و cache invalidation والنجاح الجزئي توضح أثر التكرار. عدد الأسطر وحده ليس عيباً.
- **Acceptance Criteria:** نقل مجال واحد مع بقاء HTTP contract و RLS/audit كما هما؛ تمر regression tests الحرجة ولا توجد نسخ متكررة من قاعدة idempotency أو money error mapping.
- **Priority / Estimated Complexity:** P2 / L
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.

### T-PERF-003 — عزل Session و React Query عن الصفحات العامة عند إثبات كلفة الإنتاج

- **Description:** قِس production first ؛ افصل query/session providers إلى account/dashboard/portal وحافظ على طريقة دخول مشتركة و nonce CSP ؛ لا تغيّر سياسة CSP لتسريع غير مقاس.
- **Reason / Impact:** تكلفة طلب و JavaScript لكل زيارة؛ حجم 1.197MB المقاس كان من dev وفيه next-devtools ولا يمثل production bundle.
- **Classification / Severity:** Recommendation / Low. Recommendation
- **Files / Components affected:** [apps/web/src/app/layout.tsx](<E:/future-kid-main/future-kid-main/apps/web/src/app/layout.tsx:43>)؛ [apps/web/src/app/providers.tsx](<E:/future-kid-main/future-kid-main/apps/web/src/app/providers.tsx:1>)؛ [apps/web/src/lib/session.tsx](<E:/future-kid-main/future-kid-main/apps/web/src/lib/session.tsx:113>)
- **Evidence:** فحص القراءة حظر 25 POST /api/auth/refresh في 25 تنقلاً عاماً. بلا cookie ، السيرفر مصمم ليجيب 204 ؛ لم يكن هذا فشلاً في الأمان أو حساباً جديداً.
- **Acceptance Criteria:** المحتوى العام يعرض كما هو، ولا يرسل refresh إذا لم يحتج session ؛ دخول الموظفين وتجديد الجلسة لا يتغيران؛ يوضح bundle trace المكسب الحقيقي.
- **Priority / Estimated Complexity:** P3 / M
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.

### T-SEO-002 — إضافة structured data وصورة مشاركة معتمدة للموقع العام

- **Description:** EducationalOrganization/LocalBusiness بالبيانات العامة المعتمدة فقط، OG/Twitter image بأبعاد مناسبة، article date/author عند وجودهما. لا تضع بيانات أطفال ولا invent awards/reviews.
- **Reason / Impact:** معلومات المؤسسة ومظهر معاينة مشاركة الروابط أقل اكتمالاً، دون أن يمنع ذلك فهرسة الصفحات.
- **Classification / Severity:** Recommendation / Low. Recommendation
- **Files / Components affected:** [apps/web/src/app/(site)/page.tsx](<E:/future-kid-main/future-kid-main/apps/web/src/app/(site)/page.tsx:5>)؛ [apps/web/src/app/(site)/[...segments]/page.tsx](<E:/future-kid-main/future-kid-main/apps/web/src/app/(site)/[...segments]/page.tsx:1>)
- **Evidence:** مراجعة generateMetadata والمكونات الحالية؛ مكتبة schema في website القديمة لا تُستخدم في apps/web.
- **Acceptance Criteria:** Structured-data validator بلا أخطاء؛ مشاركة العربية والإنجليزية تعرض عنواناً ووصفاً وصورة صحيحة؛ لا يوجد JSON-LD داخل /app أو /portal.
- **Priority / Estimated Complexity:** P3 / S
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.

### T-OPS-001 — إثبات صيانة partitions و retention وتنظيف الملفات اليتيمة

- **Description:** حدد retention مع المؤسسة، ثم lifecycle و sweeper system-scoped محدود مع dry-run و audit واستثناء legal hold ، وجدولة maintenance ومراقبة default partitions.
- **Reason / Impact:** نمو تخزين وسجلات auth/default partitions وتأخر التخلص من بيانات لم تعد مطلوبة؛ الأثر يحتاج قياس البيئة والسياسة.
- **Classification / Severity:** Potential Risk / Medium. Potential Risk
- **Files / Components affected:** [apps/api/src/modules/files.ts](<E:/future-kid-main/future-kid-main/apps/api/src/modules/files.ts:237>)؛ [packages/db/src/cli.ts](<E:/future-kid-main/future-kid-main/packages/db/src/cli.ts:1>)؛ [docs/runbooks/database.md](<E:/future-kid-main/future-kid-main/docs/runbooks/database.md:1>)
- **Evidence:** ملف delete يكتب deleted_at ولا يحذف object ؛ وجود runbook و CLI لا يثبت جدولة منفذة. سياسة قانونية أو retention المؤسسة لم تُفترض.
- **Acceptance Criteria:** dry-run يعرض counts بلا معلومات شخصية؛ fixtures expired/orphan فقط تحذف بعد window المعتمد؛ الملفات المرتبطة والـ ledger تبقى؛ partition job monitoring موثق.
- **Priority / Estimated Complexity:** P2 / M
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.

### T-LEG-001 — عزل النسخة القديمة وعدم نشرها بحدود أمان المنصة الحالية

- **Description:** ضع banner legacy-only وحدود pipeline واضحة؛ أبقِ النسخة مؤرشفة أو راجع auth/files/logging بشكل مستقل إذا احتاجت المؤسسة صيانتها.
- **Reason / Impact:** إعادة تشغيل النسخة التاريخية كإنتاج قد تعيد مخاطر عالجتها المنصة الجديدة. P3 للتوثيق/العزل إذا مؤرشفة؛ تعامل معها P1 قبل أي نشر legacy.
- **Classification / Severity:** Potential Risk / High. Potential Risk
- **Files / Components affected:** [dashboard/src/lib/token-storage.ts](<E:/future-kid-main/future-kid-main/dashboard/src/lib/token-storage.ts:1>)؛ [backend/src/modules/uploads/upload.routes.ts](<E:/future-kid-main/future-kid-main/backend/src/modules/uploads/upload.routes.ts:155>)؛ [backend/src/app.ts](<E:/future-kid-main/future-kid-main/backend/src/app.ts:102>)
- **Evidence:** tokens في localStorage ، serveUpload يتطلب authentication دون فحص ownership/branch مماثل للمنصة الحالية، و middleware legacy قد يرجع passthrough. لم تُفحص خدمة legacy منشورة ولم يُثبت إفشاء ملف.
- **Acceptance Criteria:** default build/deploy لا يشغل legacy ؛ وثائق التشغيل تفرق قواعد وبيانات كل منصة؛ إن نُشرت، تعاد اختبارات ملكية الملفات والجلسات منفصلة.
- **Priority / Estimated Complexity:** P3 / M
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.


## مهام المنتج و AI — توصيات 6 مستقلة عن عدد العيوب

### T-PROD-001 — سجل check-in/check-out وتسليم الطفل لمستلم مخول

- **Classification:** Recommendation ؛ ميزة جديدة لا bug.
- **Description:** أضف أحداثاً مؤرخة واستلاماً مخولاً ومراجعة استثناء وقناة عرض للأهل، بعد تحديد سياسة المؤسسة.
- **Reason:** حالة حاضر/غائب لا تثبت وقت التسليم أو هوية المستلم؛ تضيف قيمة حين تتبنى المؤسسة التسليم الرقمي.
- **Files / Components affected:** [apps/api/src/modules/attendance.ts](<E:/future-kid-main/future-kid-main/apps/api/src/modules/attendance.ts>)؛ [apps/api/src/modules/students.ts](<E:/future-kid-main/future-kid-main/apps/api/src/modules/students.ts>)؛ [apps/web/src/app/(dashboard)/app/attendance/page.tsx](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/attendance/page.tsx>)
- **Acceptance Criteria:** لا يقبل حدث الاستلام شخصاً خارج authorization الفعال؛ نفس event key لا يكرر الحدث؛ الأب يرى أطفاله فقط؛ يظهر الوقت والفاعل والتدقيق؛ لا تغيّر السجلات الصحية تلقائياً.
- **Priority / Estimated Complexity:** P2 / L
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي. سياسة المؤسسة للاستلام والتفويض قبل التنفيذ.

### T-PROD-002 — تواصل scoped بين الأسرة والموظفين وتنبيهات قابلة للضبط

- **Classification:** Recommendation ؛ ميزة جديدة لا bug.
- **Description:** conversation per child/recipient مع class/guardian permissions ، inbox/read-state ، تسليم retryable وتفضيلات ومراجعة staff.
- **Reason:** البوابة تعرض معلومات ولا تستبدل المتابعة الخارجية؛ تنبيه درس/موعد أو رد موثق يقلل اتصالات الإدارة.
- **Files / Components affected:** [apps/api/src/modules/portal.ts](<E:/future-kid-main/future-kid-main/apps/api/src/modules/portal.ts>)؛ [apps/worker/src/notifications.ts](<E:/future-kid-main/future-kid-main/apps/worker/src/notifications.ts>)؛ [packages/shared/src/queues.ts](<E:/future-kid-main/future-kid-main/packages/shared/src/queues.ts>)
- **Acceptance Criteria:** ولي أمر الأسرة الأخرى لا يقرأ أو يرد؛ teacher خارج class يرفض؛ notifications retry دون duplicate ؛ حالة queued/delivered/failed واضحة؛ اشتراك الرسائل اختياري بحسب policy.
- **Priority / Estimated Complexity:** P2 / L
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي. 

### T-PROD-003 — يوميات رعاية وتعلم مرتبطة بملاحظات فعلية

- **Classification:** Recommendation ؛ ميزة جديدة لا bug.
- **Description:** daily observation مع learning areas/next step ، draft/review/publish وحقول رعاية تناسب العمر والبرنامج، media consent منفصل.
- **Reason:** التقييم الشهري وحده لا يعطي الأسرة سياق يوم الطفل أو المعلمة أدلة تطور.
- **Files / Components affected:** [apps/api/src/modules/evaluations.ts](<E:/future-kid-main/future-kid-main/apps/api/src/modules/evaluations.ts>)؛ [apps/api/src/modules/behavior.ts](<E:/future-kid-main/future-kid-main/apps/api/src/modules/behavior.ts>)؛ [apps/web/src/app/(portal)/portal/children/[id]/page.tsx](<E:/future-kid-main/future-kid-main/apps/web/src/app/(portal)/portal/children/[id]/page.tsx>)
- **Acceptance Criteria:** كل ملخص يحيل إلى entry منشور؛ رفض نشر media بلا consent ؛ tenant/class isolation مثبت؛ الأهل لا يرون draft أو health/identity ؛ يمكن للمعلمة تسجيل observation دون أكثر من شاشة واحدة.
- **Priority / Estimated Complexity:** P2 / L
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي. 

### T-PROD-004 — كشف رسوم اختياري للأهل وفق payer permissions

- **Classification:** Recommendation ؛ ميزة جديدة لا bug.
- **Description:** افصل financial payer entitlement عن guardian link ، feature switch default off و read-only endpoint قبل الدفع الإلكتروني.
- **Reason:** فجوة مقارنة منتجات وليست bug ؛ ADR-038 يخفي الرسوم افتراضياً لحماية الأسرة.
- **Files / Components affected:** [apps/api/src/modules/finance.ts](<E:/future-kid-main/future-kid-main/apps/api/src/modules/finance.ts>)؛ [apps/api/src/modules/portal.ts](<E:/future-kid-main/future-kid-main/apps/api/src/modules/portal.ts>)؛ [packages/db/migrations/0124_rls_finance_ledger.sql](<E:/future-kid-main/future-kid-main/packages/db/migrations/0124_rls_finance_ledger.sql>)
- **Acceptance Criteria:** الوضع الافتراضي لا يكشف أي رسوم؛ payer مخول يرى كشفه فقط؛ guardian دون entitlement وأي أسرة أخرى يرفضان؛ الإجماليات تطابق ledger الكامل ولا تحتوي health/identity.
- **Priority / Estimated Complexity:** P2 / M
- **Dependencies:** T-FIN-001 ، T-FIN-003 ، T-FIN-004 قرار منتج موثق يراجع ADR-038 قبل توسيع الوصول.

### T-PROD-005 — تصدير تقارير كبيرة كوظائف خلفية

- **Classification:** Recommendation ؛ ميزة جديدة لا bug.
- **Description:** job authorization snapshot/revalidation و progress/cancel/retry ، bounded streaming generation ورابط تنزيل مؤقت و retention.
- **Reason:** التصدير الحالي محدود 20,000 صف ومتزامن؛ يفيد التشغيل الكبير دون تجميد API.
- **Files / Components affected:** [apps/api/src/modules/reports.ts](<E:/future-kid-main/future-kid-main/apps/api/src/modules/reports.ts>)؛ [apps/api/src/exports/excel.ts](<E:/future-kid-main/future-kid-main/apps/api/src/exports/excel.ts>)؛ [apps/worker/src/processors.ts](<E:/future-kid-main/future-kid-main/apps/worker/src/processors.ts>)
- **Acceptance Criteria:** 100k fixture rows تُصدّر عبر job دون DOM ضخم؛ لا يتجاوز memory budget المتفق؛ unauthorized download يرفض؛ cancel/expiry/retry idempotent ؛ formula-safe cells و audit محفوظان.
- **Priority / Estimated Complexity:** P2 / M
- **Dependencies:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي. 

### T-AI-001 — مسودة تقرير شهري موثقة يراجعها المعلم

- **Classification:** Recommendation ؛ ميزة جديدة لا bug.
- **Description:** scoped retrieval للملاحظات المسموح بها، citations ، provider/privacy policy معتمدة، staff review قبل النشر؛ لا تشخيص أو تقييم آلي للطفل.
- **Reason:** تقلل وقت كتابة التقرير عندما توجد observations صحيحة؛ لا قيمة لملخص يخترع وقائع.
- **Files / Components affected:** [apps/api/src/modules/evaluations.ts](<E:/future-kid-main/future-kid-main/apps/api/src/modules/evaluations.ts>)؛ [apps/api/src/modules/portal.ts](<E:/future-kid-main/future-kid-main/apps/api/src/modules/portal.ts>)
- **Acceptance Criteria:** كل جملة واقعية تربط evidence entry ؛ مئة عينة عربية تُراجع بدقة معيار معلن؛ لا نشر تلقائي ولا health/identity في prompts ؛ 0 cross-tenant retrieval في tests ؛ تقاس الدقائق المحفوظة مقابل baseline.
- **Priority / Estimated Complexity:** P3 / M
- **Dependencies:** T-PROD-003 مزود وسياسة خصوصية معتمدان؛ أولوية P3 هنا لل pilot بعد جودة البيانات.
