# Consolidated audit matrix — Future Kid

تاريخ إعداد المصفوفة: 7 أكتوبر 2026. المرجع هو نسخة التدقيق المؤرخة 5–6 أكتوبر، لا قائمة تغييرات Git الحالية. هذه المصفوفة تغطي **55 معرفاً فريداً**: 49 نتيجة (31 Confirmed Issue، 13 Potential Risk، 5 Recommendation) و6 توصيات منتج/AI مستقلة. لا يوجد Severity Critical مثبت في المصدر. يظل DX-001 هو P0 قبل اتصال اختبار بالقاعدة.

أُقرئت AUDIT_REPORT وISSUES_BACKLOG كاملين، مع ROADMAP وEXECUTIVE_SUMMARY. نصوص AUDIT MODE في تقارير المدقق تصف عمله السابق؛ طلب المستخدم الحالي يجيز التطوير المباشر والتحقق. أسماء الملفات والأسطر الواردة أدناه أدلة تاريخية من التدقيق وقد تتحرك مع الإصلاحات؛ لا تعني أن كل عيب ما زال قائماً في النسخة المعدلة.

حقول **الحل** و**التحقق المطلوب** تحفظ معايير القبول الأصلية. الحالات الحالية أدناه مسندة إلى [audit-verification.json](audit-verification.json) بتاريخ 8 أكتوبر 2026: Verified locally يعني تحقق الإصلاح محلياً، وImplemented / partial acceptance يعني تنفيذ الإصلاح مع فجوة قبول محددة، وDeferred يعني تأجيلاً معللاً. لا تعني أي حالة جاهزية إنتاج أو شهادة WCAG. تقرير النتائج: [audit-engineering-report.md](audit-engineering-report.md).

## فهرس الأولويات والمسؤولية

| ID                    | Type                         | Severity      | Priority / Effort | المسؤول                   | Evidence status                  |
| --------------------- | ---------------------------- | ------------- | ----------------- | ------------------------- | -------------------------------- |
| [FE-001](#fe-001)     | Confirmed Issue              | High          | P1 / S            | Frontend                  | Verified locally                 |
| [FE-002](#fe-002)     | Confirmed Issue              | High          | P1 / S            | Frontend                  | Verified locally                 |
| [FE-003](#fe-003)     | Confirmed Issue              | High          | P1 / M            | Frontend                  | Verified locally                 |
| [FE-004](#fe-004)     | Confirmed Issue              | High          | P1 / M            | Frontend                  | Implemented / partial acceptance |
| [FE-005](#fe-005)     | Confirmed Issue              | High          | P1 / S            | Frontend                  | Verified locally                 |
| [FE-006](#fe-006)     | Confirmed Issue              | High          | P1 / S            | Frontend                  | Verified locally                 |
| [FE-007](#fe-007)     | Confirmed Issue              | Medium        | P2 / XS           | Frontend                  | Verified locally                 |
| [FE-008](#fe-008)     | Confirmed Issue              | Medium        | P2 / S            | Frontend                  | Verified locally                 |
| [FE-009](#fe-009)     | Potential Risk               | High          | P1 / M            | Frontend                  | Verified locally                 |
| [FE-010](#fe-010)     | Confirmed Issue              | High          | P1 / S            | Frontend                  | Verified locally                 |
| [FE-011](#fe-011)     | Confirmed Issue              | Medium        | P2 / S            | Frontend                  | Verified locally                 |
| [FE-012](#fe-012)     | Confirmed Issue              | Medium        | P2 / S            | Frontend                  | Verified locally                 |
| [FE-013](#fe-013)     | Confirmed Issue              | Medium        | P2 / S            | Frontend                  | Implemented / partial acceptance |
| [UX-001](#ux-001)     | Confirmed Issue              | Medium        | P2 / M            | Frontend                  | Verified locally                 |
| [FE-014](#fe-014)     | Confirmed Issue              | Medium        | P2 / S            | Frontend                  | Verified locally                 |
| [UX-002](#ux-002)     | Confirmed Issue              | Medium        | P2 / M            | Frontend                  | Implemented / partial acceptance |
| [UX-003](#ux-003)     | Confirmed Issue              | Medium        | P2 / S            | Frontend                  | Implemented / partial acceptance |
| [A11Y-001](#a11y-001) | Confirmed Issue              | High          | P1 / XS           | Frontend                  | Verified locally                 |
| [A11Y-002](#a11y-002) | Confirmed Issue              | Medium        | P2 / S            | Frontend                  | Implemented / partial acceptance |
| [A11Y-003](#a11y-003) | Recommendation               | Medium        | P2 / S            | Frontend                  | Implemented / partial acceptance |
| [UX-004](#ux-004)     | Confirmed Issue              | Medium        | P2 / S            | Frontend                  | Verified locally                 |
| [PERF-002](#perf-002) | Confirmed Issue              | Medium        | P2 / M            | Root / Operations / QA    | Implemented / partial acceptance |
| [FE-015](#fe-015)     | Confirmed Issue              | Low           | P3 / S            | Frontend                  | Implemented / partial acceptance |
| [SEO-001](#seo-001)   | Confirmed Issue              | Medium        | P2 / M            | Frontend                  | Verified locally                 |
| [FIN-001](#fin-001)   | Confirmed Issue              | High          | P1 / M            | Backend / Security        | Verified locally                 |
| [FIN-002](#fin-002)   | Potential Risk               | High          | P1 / M            | Backend / Security        | Verified locally                 |
| [FIN-005](#fin-005)   | Confirmed Issue              | High          | P1 / S            | Backend / Security        | Verified locally                 |
| [FIN-003](#fin-003)   | Potential Risk               | High          | P1 / M            | Backend / Security        | Verified locally                 |
| [FIN-004](#fin-004)   | Potential Risk               | High          | P1 / M            | Backend / Security        | Verified locally                 |
| [BE-001](#be-001)     | Potential Risk               | High          | P1 / S            | Backend / Security        | Verified locally                 |
| [SEC-001](#sec-001)   | Confirmed Issue              | High          | P1 / M            | Backend / Security        | Verified locally                 |
| [BE-002](#be-002)     | Confirmed Issue              | Medium        | P2 / S            | Backend / Security        | Verified locally                 |
| [SEC-002](#sec-002)   | Potential Risk               | High          | P1 / M            | Backend / Security        | Verified locally                 |
| [SEC-003](#sec-003)   | Potential Risk               | Medium        | P2 / S            | Backend / Security        | Verified locally                 |
| [PERF-001](#perf-001) | Potential Risk               | Medium        | P2 / M            | Backend / Security        | Implemented / partial acceptance |
| [DB-001](#db-001)     | Confirmed Issue              | Medium        | P2 / S            | Backend / Security        | Implemented / partial acceptance |
| [DB-002](#db-002)     | Potential Risk               | Medium        | P2 / S            | Backend / Security        | Verified locally                 |
| [DX-001](#dx-001)     | Confirmed Issue              | High          | P0 / S            | Root / Operations / QA    | Verified locally                 |
| [SEC-004](#sec-004)   | Potential Risk               | High          | P1 / S            | Root / Operations / QA    | Implemented / partial acceptance |
| [QA-003](#qa-003)     | Confirmed Issue              | Medium        | P2 / M            | Root / Operations / QA    | Implemented / partial acceptance |
| [QA-004](#qa-004)     | Confirmed Issue              | Medium        | P2 / M            | Root / Operations / QA    | Implemented / partial acceptance |
| [OPS-005](#ops-005)   | Potential Risk               | High          | P1 / M            | Root / Operations / QA    | Deferred                         |
| [DX-006](#dx-006)     | Confirmed Issue              | Low           | P3 / XS           | Root / Operations / QA    | Verified locally                 |
| [UX-005](#ux-005)     | Recommendation               | Medium        | P2 / S            | Frontend                  | Implemented / partial acceptance |
| [ARC-001](#arc-001)   | Recommendation               | Medium        | P2 / L            | Root / Operations / QA    | Implemented / partial acceptance |
| [PERF-003](#perf-003) | Recommendation               | Low           | P3 / M            | Root / Operations / QA    | Deferred                         |
| [SEO-002](#seo-002)   | Recommendation               | Low           | P3 / S            | Frontend                  | Implemented / partial acceptance |
| [OPS-001](#ops-001)   | Potential Risk               | Medium        | P2 / M            | Root / Operations / QA    | Implemented / partial acceptance |
| [LEG-001](#leg-001)   | Potential Risk               | High          | P3 / M            | Root / Operations / QA    | Implemented / partial acceptance |
| [PROD-001](#prod-001) | Recommendation (new feature) | غير مصنف كعيب | P2 / L            | Deferred product / policy | Deferred                         |
| [PROD-002](#prod-002) | Recommendation (new feature) | غير مصنف كعيب | P2 / L            | Deferred product / policy | Deferred                         |
| [PROD-003](#prod-003) | Recommendation (new feature) | غير مصنف كعيب | P2 / L            | Deferred product / policy | Deferred                         |
| [PROD-004](#prod-004) | Recommendation (new feature) | غير مصنف كعيب | P2 / M            | Deferred product / policy | Deferred                         |
| [PROD-005](#prod-005) | Recommendation (new feature) | غير مصنف كعيب | P2 / M            | Deferred product / policy | Deferred                         |
| [AI-001](#ai-001)     | Recommendation (new feature) | غير مصنف كعيب | P3 / M            | Deferred product / policy | Deferred                         |

## علاقات التنفيذ وحدود الأدلة

- التبعيات المصدرية: QA-003/004 بعد DX-001؛ OPS-005 بعد SEC-001/004؛ PROD-004 بعد FIN-001/003/004 مع قرار موثق يراجع ADR-038؛ AI-001 بعد PROD-003 مع مزود وسياسة خصوصية معتمدين.
- حاجز اختبار إضافي عام: أي verification يفتح PG/Redis أو ينفذ reset/migration/seed/fault injection يحتاج بيئة disposable مصطنعة مثبتة وguard ناجح. يسمح هذا بإصلاحات المصدر المستقلة بالتوازي ولا يفرض تبعيات كودية وهمية.
- تنسيق الملفات المشتركة: UX-001/FE-014/PERF-002 تتشارك reports/DataTable؛ FE-003/004/006 تتشارك attendance؛ BE-002 يحتاج استهلاك delivery في UI؛ FIN-004 وFE-010 يحتاجان مفتاح أمر ثابت بين المحاولات. هذه روابط تنسيق وليست حواجز تأجيل في المصدر.
- FIN-001 مستقل عن FIN-005؛ FIN-003 مستقل عن FIN-004؛ FE-009/013 لا ينتظران ARC-001. لا تجمع تقديرات الجهد لتكوين موعد تسليم.
- لا ادعاء WCAG AA كاملاً أو readiness إنتاج أو INP/load improvement بلا القياسات المحددة. لا تفتح رسوم الأسرة افتراضياً، ولا تغير FORCE RLS أو append-only ledger أو العقود لزيادة عدد البنود المغلقة.

## FE-001

**T-FE-001 — حفظ ركاب الحافلة قبل تحميل القائمة قد يمسح جميع الروابط**

- **المصدر:** [ISSUES_BACKLOG:83](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:83)؛ [AUDIT_REPORT:470](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:470)
- **النوع وحد الدليل:** Confirmed Issue / High. Confirmed Issue (النمط وقبول API مثبتان؛ لم ننفّذ mutation).
- **Severity / Priority / Effort:** High / P1 / S
- **المجال / المسؤول:** Integrity + UX / Frontend
- **السبب الجذري:** تُشتق قائمة قابلة للحفظ من [] قبل توفر detail ناجح، فلا يفصل الحفظ بين التحميل والتفريغ المقصود.
- **أثر المستخدم/البيانات:** ضغط حفظ أثناء الشبكة البطيئة/فشل التحميل يستطيع إفراغ خط قائم، مع رسالة نجاح؛ هذا مرتبط بسلامة استلام/نقل أطفال المؤسسة.
- **الحل المقترح:** لا تهيئة المسودة حتى نجاح detail ؛ disable الحفظ حتى اكتمال GET والخيارات ووجود تعديل؛ error/retry ؛ تأكيد صريح لتفريغ خط يحمل أطفالاً؛ optional optimistic version للمقارنة.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/transport/page.tsx:305](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/transport/page.tsx:305>) و`:328`؛ API [E:/future-kid-main/future-kid-main/apps/api/src/modules/transport.ts:198](E:/future-kid-main/future-kid-main/apps/api/src/modules/transport.ts:198) و`:209`.
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** تأخير/failure GET في اختبار mocked يمنع كل PUT ؛ إفراغ مقصود يتطلب تأكيداً؛ تغير طفل واحد يحافظ على بقية الركاب.
- **دليل التدقيق الأصلي:** current = picked ?? detail.data?.riders... ?? []، و Save لا disabled وقت تحميل GET أو خطئه. يرسل PUT studentIds=current. الخادم يقبل المصفوفة الفارغة ويحذف كل الروابط غير الموجودة فيها.
- **الحالة الحالية للدليل:** Verified locally
- **الملفات الحالية:** [apps/web/src/app/(dashboard)/app/transport/page.tsx](<../apps/web/src/app/(dashboard)/app/transport/page.tsx>)؛ [apps/web/e2e/admin.spec.ts](../apps/web/e2e/admin.spec.ts)
- **التحقق الفعلي:** GET فاشل لقائمة ركاب حقيقية: الحفظ معطل، Retry ظاهر، صفر PUT. مراجعة الحفظ تؤكد baseline ناجحًا وتأكيد الإفراغ.
- **الحدود المتبقية:** لا توجد فجوة محلية معروفة في الإصلاح المحدد؛ تنطبق بوابات النشر العامة.

## FE-002

**T-FE-002 — تغيير الفرع يبقي الفصل القديم مختاراً في الحضور والمنهج والفلاتر**

- **المصدر:** [ISSUES_BACKLOG:94](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:94)؛ [AUDIT_REPORT:482](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:482)
- **النوع وحد الدليل:** Confirmed Issue / High. Confirmed Issue ؛ integrity impact within authorized branches ، ليس تجاوز RBAC مثبتاً.
- **Severity / Priority / Effort:** High / P1 / S
- **المجال / المسؤول:** State + UX / Frontend
- **السبب الجذري:** classId محلي لا يعاد ضبطه أو فحص عضويته عند تبديل branchId.
- **أثر المستخدم/البيانات:** مدير له عدة فروع يرى شريط الفرع B بينما بيانات/حفظ الفصل A تستمر؛ قوائم الطلاب والتقارير قد تظهر «لا نتائج» بسبب فرع وفصل متعارضين.
- **الحل المقترح:** selectedClass لا يقبل ID غير موجود في نتيجة الفرع الحالية؛ reset subject/drafts بشكل محكوم؛ disable mutation أثناء تبديل scope.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/attendance/page.tsx:102](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/attendance/page.tsx:102>)–`:110`؛ [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/lms/page.tsx:57](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/lms/page.tsx:57>)–`:69`؛ students/page.tsx:43 و reports/page.tsx:111.
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** اختيار فصل A ثم الفرع B لا يرسل أي طلب roster/subjects يحمل ID من A ؛ Select/query وسياق عنوان المحرر متطابقة.
- **دليل التدقيق الأصلي:** classId local state ؛ selected=classId || classes[0].id. classes يتغير مع branchId بينما classId لا reset ولا فحص membership. requests للحضور والمنهج تستخدم selected فقط.
- **الحالة الحالية للدليل:** Verified locally
- **الملفات الحالية:** [apps/web/src/app/(dashboard)/app/attendance/page.tsx](<../apps/web/src/app/(dashboard)/app/attendance/page.tsx>)؛ [apps/web/src/app/(dashboard)/app/lms/page.tsx](<../apps/web/src/app/(dashboard)/app/lms/page.tsx>)؛ [apps/web/src/app/(dashboard)/app/reports/page.tsx](<../apps/web/src/app/(dashboard)/app/reports/page.tsx>)؛ [apps/web/e2e/admin.spec.ts](../apps/web/e2e/admin.spec.ts)
- **التحقق الفعلي:** اختبار المدير يبدل فرعين فعليين: roster الحضور وفصول/subjects المنهج تتبع الفرع الحالي؛ مرشح التقرير لا يحتفظ بفصل الفرع السابق. نجح اختبار المتصفح.
- **الحدود المتبقية:** لا توجد فجوة محلية معروفة في الإصلاح المحدد؛ تنطبق بوابات النشر العامة.

## FE-003

**T-FE-003 — شاشات مهمة لا تتبع nextCursor وتخفي بقية السجلات**

- **المصدر:** [ISSUES_BACKLOG:105](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:105)؛ [AUDIT_REPORT:494](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:494)
- **النوع وحد الدليل:** Confirmed Issue / High. Confirmed Issue ؛ يبدأ الأثر بعد الحدود المحددة.
- **Severity / Priority / Effort:** High / P1 / M
- **المجال / المسؤول:** Pagination / Frontend
- **السبب الجذري:** واجهات تعرض أول صفحة أو first100 دون استعمال nextCursor الموجود في API.
- **أثر المستخدم/البيانات:** لا يمكن اختيار الطفل 101 للحافلة/المعلم 101 لفصل؛ بعض رواتب الموظفين غير قابلة للوصول؛ الاجتماعات بعد الصفحة الأولى مخفية.
- **الحل المقترح:** Load More للمجموعات التاريخية؛ searchable server-paginated pickers للمرشحين؛ bulk roster endpoint كامل أو pages مع إجمالي واضح؛ عرض حدود التاريخ صراحة.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/meetings/page.tsx:51](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/meetings/page.tsx:51>) ثم`:137`–`:141`؛ payroll/page.tsx:69–75 ،:143–179 ؛ classes/page.tsx:188–194 ؛ attendance/page.tsx:308–322 ؛ transport/page.tsx:298–303 ؛ students/[id]/care-tabs.tsx:108 ،:303 ؛ account/page.tsx:22.
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** fixtures 31 meeting و 101 staff/teacher/student تجعل آخر سجل قابلاً للوصول؛ لا تتوقف الواجهة إن nextCursor != null ؛ لا duplicate rows.
- **دليل التدقيق الأصلي:** meetings يستعمل usePagedList الافتراضي 30 دون أي fetchNextPage UI ؛ payroll يعرض first100 فقط؛ teachers/staff/rider candidates first100 فقط؛ تقييمات الطفل first24 والسلوك first50 ؛ mine first12 دون notice/history. الـ API يعيد nextCursor بالفعل (meetings.ts:79 ، payroll.ts:165 ، teachers.ts:64 ، students.ts:312). لا ينطبق هذا النقد على classes endpoint غير paginated.
- **الحالة الحالية للدليل:** Verified locally
- **الملفات الحالية:** [apps/web/src/lib/hooks.ts](../apps/web/src/lib/hooks.ts)؛ [apps/web/src/app/(dashboard)/app/meetings/page.tsx](<../apps/web/src/app/(dashboard)/app/meetings/page.tsx>)؛ [apps/web/src/app/(dashboard)/app/users/page.tsx](<../apps/web/src/app/(dashboard)/app/users/page.tsx>)؛ [apps/web/src/app/(dashboard)/app/students/page.tsx](<../apps/web/src/app/(dashboard)/app/students/page.tsx>)؛ [apps/web/src/app/(dashboard)/app/classes/page.tsx](<../apps/web/src/app/(dashboard)/app/classes/page.tsx>)؛ [apps/web/src/app/(dashboard)/app/transport/page.tsx](<../apps/web/src/app/(dashboard)/app/transport/page.tsx>)؛ [apps/web/src/app/(dashboard)/app/attendance/page.tsx](<../apps/web/src/app/(dashboard)/app/attendance/page.tsx>)؛ [apps/web/src/app/(dashboard)/app/account/page.tsx](<../apps/web/src/app/(dashboard)/app/account/page.tsx>)؛ [apps/web/e2e/admin.spec.ts](../apps/web/e2e/admin.spec.ts)
- **التحقق الفعلي:** Edge: fixtures HTTP لـ31 اجتماعًا و101 مستخدم وطالب ومعلم ومرشح نقل وموظف وعلامة حضور؛ آخر سجل متاح، بلا تكرار، retry للcursor الفاشل بـ500؛ المعلم المعين والراكب السابق مرة واحدة، ومحرر الموظفين ينتظر اكتمال saved marks ويحتفظ بعلامة الشخص101.
- **الحدود المتبقية:** لا توجد فجوة محلية معروفة في الإصلاح المحدد؛ تنطبق بوابات النشر العامة.

## FE-004

**T-FE-004 — تبديل يوم/فصل الحضور يفقد التغييرات غير المحفوظة بلا تنبيه**

- **المصدر:** [ISSUES_BACKLOG:116](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:116)؛ [AUDIT_REPORT:506](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:506)
- **النوع وحد الدليل:** Confirmed Issue / High. Confirmed Issue.
- **Severity / Priority / Effort:** High / P1 / M
- **المجال / المسؤول:** Draft handling / Frontend
- **السبب الجذري:** تبديل selector/date وإعادة mount keyed على dataUpdatedAt يتجاوزان حالة dirty.
- **أثر المستخدم/البيانات:** المعلم يغير يوم/فصل بالخطأ فيفقد العمل رغم أن الصفحة تعرض «تغيير غير محفوظ»؛ refetch نتيجة reconnect يمكنه إعادة mount وتصفير draft أيضاً.
- **الحل المقترح:** dirty confirmation Save/Discard/Stay للفصل/اليوم والتنقل؛ merge fresh server rows مع draft أو banner version conflict ؛ لا تخزن بيانات صحية في localStorage كحل سريع.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/attendance/page.tsx:124](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/attendance/page.tsx:124>)،`:140`،`:169`،`:189`،`:290`؛ تسجيل الطفل new/page.tsx:556.
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** draft عشر علامات يبقى عند اختيار Stay ؛ Discard يمسحه فقط بعد الموافقة؛ network reconnect لا يلغي draft ؛ Save يعرض نجاح قبل الانتقال.
- **دليل التدقيق الأصلي:** تغيير selector/date فوري، ومحرر roster keyed على class/date/dataUpdatedAt ؛ marks محلية. لا guard مع changed.length. التنقل/تبديل tab/إلغاء تسجيل الطفل كذلك فوري.
- **الحالة الحالية للدليل:** Implemented / partial acceptance
- **الملفات الحالية:** [apps/web/src/app/(dashboard)/app/attendance/page.tsx](<../apps/web/src/app/(dashboard)/app/attendance/page.tsx>)؛ [apps/web/src/components/draft-guard.tsx](../apps/web/src/components/draft-guard.tsx)؛ [apps/web/src/lib/history-draft.ts](../apps/web/src/lib/history-draft.ts)؛ [apps/web/e2e/audit-regressions.spec.ts](../apps/web/e2e/audit-regressions.spec.ts)؛ [apps/web/e2e/admin.spec.ts](../apps/web/e2e/admin.spec.ts)؛ [apps/web/e2e/attendance-draft-cases.ts](../apps/web/e2e/attendance-draft-cases.ts)
- **التحقق الفعلي:** Edge: عشر علامات وملاحظات عبر تغيير اليوم والفصل والفرع والرابط الداخلي × Stay/Discard/Save؛ فشل503 ثم انقطاع نقل يبقي المسودة، retry الناجح يحفظ النطاق الأصلي؛ setOffline فعلي يوقف طلب الحفظ حتى reconnect دون فقد؛ فشل503 لتحديث قائمة الفصول بعد reconnect يحتفظ بالعلامات ويمنع Save حتى Retry ناجح. Edge وWebKit: Back/Forward وStay/Discard/Save الفاشل ثم الناجح دون زيادة history length.
- **الحدود المتبقية:** مصفوفة عشر العلامات مثبتة في Edge فقط؛ المتصفحات الأقدم دون Navigation API لم يتحقق من Back/Forward فيها. حماية beforeunload والروابط الداخلية قائمة، ولا يدعي الدليل توافقًا شاملاً.

## FE-005

**T-FE-005 — مسح حقل الشهر في إصدار الفواتير يسبب RangeError أثناء render**

- **المصدر:** [ISSUES_BACKLOG:127](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:127)؛ [AUDIT_REPORT:518](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:518)
- **النوع وحد الدليل:** Confirmed Issue / High. Confirmed Issue ؛ pure Node reproduction أعطى `RangeError: Invalid time value` دون API/DB.
- **Severity / Priority / Effort:** High / P1 / S
- **المجال / المسؤول:** Crash + validation / Frontend
- **السبب الجذري:** حقل month يقبل قيمة فارغة ويمرر تاريخاً غير صالح إلى Intl أثناء render.
- **أثر المستخدم/البيانات:** تفاعل إدخال عادي يستطيع إسقاط نافذة/شاشة الحسابات؛ disabled issuance لا يشترط month أصلاً (:348).
- **الحل المقترح:** guard formatter على valid calendar date ؛ Field error للشهر و disable إصدار حتى month/dueOn صالحين؛ route boundary قابل للاسترداد.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/finance/page.tsx:371](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/finance/page.tsx:371>) و`:386`؛ [E:/future-kid-main/future-kid-main/apps/web/src/lib/format.ts:46](E:/future-kid-main/future-kid-main/apps/web/src/lib/format.ts:46).
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** مسح month لا يولد console/page error ؛ زر إصدار disabled ؛ كتابة YYYY-MM الصحيح تستعيد preview والإصدار.
- **دليل التدقيق الأصلي:** onChange يقبل ''؛ JSX دائماً formatMonth(`${month}-01`)؛ formatMonth يمرر Date('-01T12:00:00Z') إلى Intl.format. لا يوجد app error.tsx/global-error.tsx مخصص.
- **الحالة الحالية للدليل:** Verified locally
- **الملفات الحالية:** [apps/web/src/components/finance-dialogs.tsx](../apps/web/src/components/finance-dialogs.tsx)؛ [apps/web/e2e/audit-regressions.spec.ts](../apps/web/e2e/audit-regressions.spec.ts)
- **التحقق الفعلي:** Edge وWebKit: مسح الشهر يعرض خطأ ويعطل الإصدار بلا RangeError؛ إعادة الشهر الصحيح تزيل الخطأ وتعيد تفعيل الإصدار.
- **الحدود المتبقية:** لا توجد فجوة محلية معروفة في الإصلاح المحدد؛ تنطبق بوابات النشر العامة.

## FE-006

**T-FE-006 — فشل تحميل بيانات الحضور والمنهج يُعرض كفراغ حقيقي**

- **المصدر:** [ISSUES_BACKLOG:138](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:138)؛ [AUDIT_REPORT:530](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:530)
- **النوع وحد الدليل:** Confirmed Issue / High. Confirmed Issue.
- **Severity / Priority / Effort:** High / P1 / S
- **المجال / المسؤول:** Error-state accuracy / Frontend
- **السبب الجذري:** فروع render لا تفحص isError وبعض محررات الكتابة تتلقى saved=[] بعد فشل GET.
- **أثر المستخدم/البيانات:** يظن الموظف أن بيانات المؤسسة غير موجودة ويعيد إنشاء/تسجيل بيانات؛ أخطر حالة تحرير حضور الموظفين من أساس فارغ رغم فشل تحميل المحفوظ.
- **الحل المقترح:** QueryState في جميع queries ، إبقاء data القديمة مع تحذير stale ؛ لا إنشاء محرر write حتى نجاح saved query ؛ Retry.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/attendance/page.tsx:114](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/attendance/page.tsx:114>)–`:117` و`:356`–`:366`؛ lms/page.tsx:91–99 ،:130–149 ،:183–227 ؛ account/page.tsx:36–55 ؛ classes/page.tsx:321–341.
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** 403/500/offline لكل query لا يظهر EmptyState ؛ staff editor/save غائبان عند saved GET failure ؛ Retry يعيد العمل.
- **دليل التدقيق الأصلي:** absence of isError checks ؛ classes failure => «لا فصول»؛ subjects failure => «لا مواد»؛ lessons error => «لا دروس»؛ staff failure => «لا موظفين»؛ existing staff error ينتقل إلى StaffEditor saved=[]؛ salary error => «لا كشوف».
- **الحالة الحالية للدليل:** Verified locally
- **الملفات الحالية:** [apps/web/src/components/query-state.tsx](../apps/web/src/components/query-state.tsx)؛ [apps/web/src/app/(dashboard)/app/attendance/page.tsx](<../apps/web/src/app/(dashboard)/app/attendance/page.tsx>)؛ [apps/web/src/app/(dashboard)/app/lms/page.tsx](<../apps/web/src/app/(dashboard)/app/lms/page.tsx>)؛ [apps/web/src/app/(dashboard)/app/account/page.tsx](<../apps/web/src/app/(dashboard)/app/account/page.tsx>)؛ [apps/web/src/app/(dashboard)/app/classes/page.tsx](<../apps/web/src/app/(dashboard)/app/classes/page.tsx>)؛ [apps/web/e2e/admin.spec.ts](../apps/web/e2e/admin.spec.ts)؛ [apps/web/e2e/admin-query-errors.ts](../apps/web/e2e/admin-query-errors.ts)؛ [apps/web/e2e/query-error-cases.ts](../apps/web/e2e/query-error-cases.ts)؛ [apps/web/e2e/audit-query-errors.spec.ts](../apps/web/e2e/audit-query-errors.spec.ts)؛ [apps/web/e2e/audit-regressions.spec.ts](../apps/web/e2e/audit-regressions.spec.ts)
- **التحقق الفعلي:** 403/500/route.abort offline لكل قراءة متأثرة: class lookup وroster وقائمة الفصول وحساب الراتب في Edge/WebKit؛ users وsaved staff marks ومعلمي المحرر وclasses/subjects/lessons في Edge. لا false EmptyState ولا حفظ قبل baseline ناجح؛ Retry يستعيد القراءة. setOffline فعلي مع Retry الراتب يظهر اتصالًا متوقفًا ويستعيد القراءة بعد reconnect في المحركين. البيانات السابقة تعرض فقط لفشل عابر؛ cached403 لا يعرضها.
- **الحدود المتبقية:** لا توجد فجوة محلية معروفة في الإصلاح المحدد؛ تنطبق بوابات النشر العامة.

## FE-007

**T-FE-007 — فشل فتح درس ولي الأمر يبقي Spinner إلى الأبد**

- **المصدر:** [ISSUES_BACKLOG:149](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:149)؛ [AUDIT_REPORT:542](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:542)
- **النوع وحد الدليل:** Confirmed Issue / Medium. Confirmed Issue.
- **Severity / Priority / Effort:** Medium / P2 / XS
- **المجال / المسؤول:** Error state / Frontend
- **السبب الجذري:** اختيار Spinner مرتبط بغياب data دون معالجة isError في نافذة درس الأسرة.
- **أثر المستخدم/البيانات:** الأسرة لا تعرف أن الدرس غير متاح وتنتظر بلا نهاية.
- **الحل المقترح:** QueryState أو errorMessage+Retry داخل dialog ؛ تحذير مناسب 404 مع back.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [E:/future-kid-main/future-kid-main/apps/web/src/app/(portal)/portal/children/[id]/page.tsx:359](<E:/future-kid-main/future-kid-main/apps/web/src/app/(portal)/portal/children/[id]/page.tsx:359>)–`:363`.
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** mocked failed GET يستبدل loading برسالة خلال retry budget ؛ Retry يفتح المحتوى بعد recovery.
- **دليل التدقيق الأصلي:** !lesson.data يختار Spinner بدون lesson.isError ؛ فشل 401/404/500 بعد retry لا يغير هذا الفرع.
- **الحالة الحالية للدليل:** Verified locally
- **الملفات الحالية:** [apps/web/src/app/(portal)/portal/children/[id]/page.tsx](<../apps/web/src/app/(portal)/portal/children/[id]/page.tsx>)؛ [apps/web/e2e/audit-regressions.spec.ts](../apps/web/e2e/audit-regressions.spec.ts)
- **التحقق الفعلي:** Edge وWebKit: GET الدرس المصطنع الفاشل بـ500 يظهر رسالة وRetry؛ بعد تعافي الاستجابة يعرض المحتوى بدل spinner دائم، دون كتابة fixture إلى DB.
- **الحدود المتبقية:** لا توجد فجوة محلية معروفة في الإصلاح المحدد؛ تنطبق بوابات النشر العامة.

## FE-008

**T-FE-008 — نطاق تاريخ عكسي يوقف query لكنه يعرض loading دائم**

- **المصدر:** [ISSUES_BACKLOG:160](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:160)؛ [AUDIT_REPORT:554](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:554)
- **النوع وحد الدليل:** Confirmed Issue / Medium. Confirmed Issue (React Query disabled fresh query يبقى pending).
- **Severity / Priority / Effort:** Medium / P2 / S
- **المجال / المسؤول:** Validation + states / Frontend
- **السبب الجذري:** تعطيل query لنطاق غير صالح مع استمرار عرض pending كمؤشر تحميل وعدم حجب التصدير.
- **أثر المستخدم/البيانات:** نطاق مُدخل بالخطأ يبدو تحميل لا ينتهي؛ Excel يعيد خطأ منفصلاً بلا توجيه حقل.
- **الحل المقترح:** range schema + inline error ، required guards ؛ render invalid state قبل QueryState و disable export.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/reports/page.tsx:218](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/reports/page.tsx:218>) و`:235`،`:299` و`:323`؛ finance/page.tsx:98 ،:137 ؛ `components/query-state.tsx:18`.
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** from>to/empty يطلق zero requests ويعرض خطأ على الحقل؛ لا spinner ؛ تصحيح range يعيد fetch مرة واحدة.
- **دليل التدقيق الأصلي:** enabled=from<=to ؛ Inputs في التقارير بلا min/max وتقبل empty ؛ QueryState يختار Spinner إذا isPending. ExportButton يبقى enabled للنطاق غير الصالح.
- **الحالة الحالية للدليل:** Verified locally
- **الملفات الحالية:** [apps/web/src/app/(dashboard)/app/reports/page.tsx](<../apps/web/src/app/(dashboard)/app/reports/page.tsx>)؛ [apps/web/e2e/audit-regressions.spec.ts](../apps/web/e2e/audit-regressions.spec.ts)
- **التحقق الفعلي:** التاريخ العكسي يعرض رسالة ويعطل Excel في Edge/WebKit؛ query معطل حتى صلاحية النطاق.
- **الحدود المتبقية:** لا توجد فجوة محلية معروفة في الإصلاح المحدد؛ تنطبق بوابات النشر العامة.

## FE-009

**T-FE-009 — حفظ الفصل/ولي الأمر في طلبين يمكنه النجاح الجزئي**

- **المصدر:** [ISSUES_BACKLOG:171](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:171)؛ [AUDIT_REPORT:566](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:566)
- **النوع وحد الدليل:** Potential Risk / High. Potential Risk ؛ تسلسل منفصل مثبت، لم ننفّذ فشلاً متعمداً.
- **Severity / Priority / Effort:** High / P1 / M
- **المجال / المسؤول:** Transaction boundary / Frontend
- **السبب الجذري:** عمليتا حفظ مستقلتان دون transaction مشتركة، وتحديث cache مشروط بنجاحهما معاً.
- **أثر المستخدم/البيانات:** انقطاع/validation في الطلب الثاني يعني الجزء الأول محفوظ بينما UI يقول خطأ ويحتفظ بصورة قديمة؛ حالة صلاحية الاستلام حساسة.
- **الحل المقترح:** composite API transaction للعمليات ذات معنى حفظ واحد؛ أو عرض نتائج كل خطوة و invalidate للنجاح الجزئي وحالة recovery واضحة.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/classes/page.tsx:203](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/classes/page.tsx:203>)–`:208`؛ students/[id]/guardians-tab.tsx:318–331.
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** forced failure للخطوة الثانية في isolated test يجعل العملية atomic أو يقدم نجاحاً جزئياً صريحاً وتحديثاً صحيحاً؛ retry لا يعيد إنشاء duplicate.
- **دليل التدقيق الأصلي:** PATCH class ثم PUT teachers ؛ PATCH guardian details ثم PATCH student link ، كل طلب مستقل. onError toast فقط؛ invalidation تحصل في onSuccess بعد نجاح الاثنين.
- **الحالة الحالية للدليل:** Verified locally
- **الملفات الحالية:** [apps/api/src/modules/classes.ts](../apps/api/src/modules/classes.ts)؛ [apps/api/src/modules/students.ts](../apps/api/src/modules/students.ts)؛ [apps/api/test/guardian-atomic.test.ts](../apps/api/test/guardian-atomic.test.ts)؛ [apps/api/test/classes.test.ts](../apps/api/test/classes.test.ts)؛ [apps/web/src/app/(dashboard)/app/students/[id]/guardians-tab.tsx](<../apps/web/src/app/(dashboard)/app/students/[id]/guardians-tab.tsx>)
- **التحقق الفعلي:** تفاصيل الفصل/المعلمين وولي الأمر/الروابط في transaction واحدة؛ فشل الربط لا يترك نجاحًا جزئيًا.
- **الحدود المتبقية:** لا توجد فجوة محلية معروفة في الإصلاح المحدد؛ تنطبق بوابات النشر العامة.

## FE-010

**T-FE-010 — أزرار مكافأة/صرف مرتب لا تُقفل أثناء mutation**

- **المصدر:** [ISSUES_BACKLOG:182](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:182)؛ [AUDIT_REPORT:578](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:578)
- **النوع وحد الدليل:** Confirmed Issue / High. Confirmed Issue للطلبات المتكررة؛ تكرار القيد المالي Potential Risk يتأكد مع backend idempotency.
- **Severity / Priority / Effort:** High / P1 / S
- **المجال / المسؤول:** Double-submit / Frontend
- **السبب الجذري:** أزرار مكافأة وصرف لا تمرر حالة pending إلى Button ولا تمنع استدعاء mutation متكرر.
- **أثر المستخدم/البيانات:** double-click يطلق عدة POST بنفس amount ؛ يمكن إضافة المكافأة مرتين أو صرف دفعة جزئية مرتين إذا لم يُستخدم idempotency.
- **الحل المقترح:** loading/disabled لكل action group و valid amount/remaining ؛ command idempotencyKey على الخادم؛ disable finalize/delete concurrent.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/payroll/page.tsx:199](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/payroll/page.tsx:199>)،`:314`–`:333`،`:400`–`:417`.
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** خمس clicks سريعة تنتج طلباً واحداً؛ إعادة إرسال نفس command key تعيد نفس نتيجة/قيد؛ المبلغ الأكبر من المتبقي خطأ inline.
- **دليل التدقيق الأصلي:** mutation run مشتركة؛ Add disabled فقط ب Number(amount)>0 ، Payout لا loading/disabled ؛ field clear بعد success. Button primitive يقفل عندما loading لكن هؤلاء لا يمررونه.
- **الحالة الحالية للدليل:** Verified locally
- **الملفات الحالية:** [apps/web/src/app/(dashboard)/app/payroll/page.tsx](<../apps/web/src/app/(dashboard)/app/payroll/page.tsx>)؛ [apps/api/src/modules/payroll.ts](../apps/api/src/modules/payroll.ts)؛ [apps/api/test/audit-finance.test.ts](../apps/api/test/audit-finance.test.ts)؛ [apps/api/test/payroll-race.test.ts](../apps/api/test/payroll-race.test.ts)؛ [apps/web/e2e/admin.spec.ts](../apps/web/e2e/admin.spec.ts)؛ [apps/web/e2e/payroll-click-cases.ts](../apps/web/e2e/payroll-click-cases.ts)
- **التحقق الفعلي:** Edge: خمس نقرات متزامنة للمكافأة والصرف = POST واحد، والإجراءات المتعارضة معطلة؛ response503 بعد commit ثم retry بنفس المفتاح/body = قيد واحد في HTTPfixture. مبلغ751 عند remaining750 يعرض خطأ عربيًا مرتبطًا بـaria-invalid دون POST، وتصحيح250 يزيله. API:20 طلبًا متزامنًا لكل bonus/deduction/payout تعيد نفس النتيجة بقيد/audit واحد؛ payload المختلف409 والمفتاح الجديد تعديل مستقل.
- **الحدود المتبقية:** لا توجد فجوة محلية معروفة في الإصلاح المحدد؛ تنطبق بوابات النشر العامة.

## FE-011

**T-FE-011 — رسائل بعض أخطاء التسجيل تُربط بمفاتيح غير موجودة في النموذج**

- **المصدر:** [ISSUES_BACKLOG:193](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:193)؛ [AUDIT_REPORT:590](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:590)
- **النوع وحد الدليل:** Confirmed Issue / Medium. Confirmed Issue.
- **Severity / Priority / Effort:** Medium / P2 / S
- **المجال / المسؤول:** Form feedback / Frontend
- **السبب الجذري:** تحويل مسارات API عام ولا يطابق أسماء حقول المال، وأخطاء جذور القوائم غير معروضة.
- **أثر المستخدم/البيانات:** المستخدم يتلقى «تحقق من الحقول المظللة» بينما لا يوجد حقل مظلل أو شرح للخطأ الحقيقي.
- **الحل المقترح:** explicit API-to-form map وتحويل money minor paths ، section errors لقوائم guardians/pickups ، unmapped messages في summary وروابط focus ؛ reuse schema constraints phone/email/dob.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/students/new/page.tsx:189](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/students/new/page.tsx:189>)–`:204`؛`:440`،`:451`؛ shared/students.ts:93 ،:108.
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** duplicate guardian phone ،>10 pickups ، invalid fee تظهر كل واحدة برسالة مرتبطة بالحقل/القسم؛ لا يظهر وعد ب highlight دون موضع؛ focus يصل للمشكلة الأولى.
- **دليل التدقيق الأصلي:** mapping يزيل enrollment./health. فقط؛ enrollment.monthlyFeeMinor تصبح monthlyFeeMinor رغم UI errors.monthlyFee ؛ annual كذلك. root guardians error لتكرار phone لا يُعرض في section ؛ errors.pickups root max10 لا عرض له؛ mapped=true حتى المسار غير مرئي.
- **الحالة الحالية للدليل:** Verified locally
- **الملفات الحالية:** [apps/web/src/app/(dashboard)/app/students/new/page.tsx](<../apps/web/src/app/(dashboard)/app/students/new/page.tsx>)؛ [apps/web/e2e/admin.spec.ts](../apps/web/e2e/admin.spec.ts)
- **التحقق الفعلي:** اختبار المدير يحقن 422 لرقم ولي الأمر وجذر pickups ورسوم monthlyFeeMinor: الحقول aria-invalid، رسالة القسم ظاهرة، وتركيز أول خطأ صحيح. الاستجابة اختبار HTTP فقط ولا تسجل طفلًا وهميًا.
- **الحدود المتبقية:** لا توجد فجوة محلية معروفة في الإصلاح المحدد؛ تنطبق بوابات النشر العامة.

## FE-012

**T-FE-012 — إلغاء تعديل الصحة/الراتب لا يعيد المسودة للقيم المحفوظة**

- **المصدر:** [ISSUES_BACKLOG:204](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:204)؛ [AUDIT_REPORT:602](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:602)
- **النوع وحد الدليل:** Confirmed Issue / Medium. Confirmed Issue.
- **Severity / Priority / Effort:** Medium / P2 / S
- **المجال / المسؤول:** Cancel semantics / Frontend
- **السبب الجذري:** Cancel يبدل editing فقط، بينما draft مهيأ من props مرة واحدة ويبقى بعد الإلغاء.
- **أثر المستخدم/البيانات:** يمكن حفظ قيمة صحية/راتب اعتقد المستخدم أنه ألغاه؛ props refreshed من مستخدم آخر لا تزامن draft.
- **الحل المقترح:** initialise snapshot عند بداية edit ، reset عند cancel ، dirty/version protection.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/students/[id]/health-tab.tsx:16](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/students/[id]/health-tab.tsx:16>)،`:37`،`:80`؛ users/[id]/page.tsx:355–358 ،:378 ،:411.
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** كتابة قيمة ثم Cancel ثم Edit يعرض latest saved values ؛ تحديث server أثناء closed لا يعيد القديمة؛ editing dirty يعرض conflict بدل overwrite.
- **دليل التدقيق الأصلي:** state initialise من props مرة واحدة؛ Cancel يغير editing=false فقط؛ Edit يغير true فقط. تعديل غير محفوظ ثم إلغاء ثم Edit يعيد التعديل الملغى.
- **الحالة الحالية للدليل:** Verified locally
- **الملفات الحالية:** [packages/db/migrations/0138_edit_revisions.sql](../packages/db/migrations/0138_edit_revisions.sql)؛ [packages/db/src/schema/core.ts](../packages/db/src/schema/core.ts)؛ [packages/db/src/schema/students.ts](../packages/db/src/schema/students.ts)؛ [packages/shared/src/common.ts](../packages/shared/src/common.ts)؛ [packages/shared/src/students.ts](../packages/shared/src/students.ts)؛ [packages/shared/src/users.ts](../packages/shared/src/users.ts)؛ [packages/shared/test/edit-revisions.test.ts](../packages/shared/test/edit-revisions.test.ts)؛ [apps/api/src/modules/students.ts](../apps/api/src/modules/students.ts)؛ [apps/api/src/modules/users.ts](../apps/api/src/modules/users.ts)؛ [apps/api/test/edit-revisions.test.ts](../apps/api/test/edit-revisions.test.ts)؛ [apps/web/src/app/(dashboard)/app/students/[id]/health-tab.tsx](<../apps/web/src/app/(dashboard)/app/students/[id]/health-tab.tsx>)؛ [apps/web/src/app/(dashboard)/app/users/[id]/page.tsx](<../apps/web/src/app/(dashboard)/app/users/[id]/page.tsx>)؛ [apps/web/e2e/admin.spec.ts](../apps/web/e2e/admin.spec.ts)؛ [apps/web/e2e/edit-conflict-cases.ts](../apps/web/e2e/edit-conflict-cases.ts)
- **التحقق الفعلي:** مراجعات bigint دقيقة تزيد عند كل UPDATE؛ GET snapshots خاصة no-store وexpectedRevision إلزامي عند PUT. API:20 محررًا للصحة/الراتب = فائز واحد،10 منشئين لنفس الصف = فائز واحد، حذف token400 والنسخة القديمة أو missing مقابل صف قائم409 دون كتابة أو audit، token أكبر من2^53 دقيق، RLS/role/class/AAD محفوظة. Edge: Edit يقرأ أحدث القيم، تعديل خارجي يعرض تعارضًا مع بقاء المسودة، Reload يحتاج تأكيدًا،409 بعد GET يحفظ المسودة، القراءة المعلقة/503/offline تعطل Save؛ reconnect ينتظر GET جديدًا قبل الحفظ.
- **الحدود المتبقية:** لا توجد فجوة محلية معروفة في الإصلاح المحدد؛ تنطبق بوابات النشر العامة.

## FE-013

**T-FE-013 — فواتير الشهر وتغيير حالة الطالب لا يبطلان KPIs المرتبطة**

- **المصدر:** [ISSUES_BACKLOG:215](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:215)؛ [AUDIT_REPORT:614](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:614)
- **النوع وحد الدليل:** Confirmed Issue / Medium. Confirmed Issue ؛ فترة stale تعتمد على mount/30sec default.
- **Severity / Priority / Effort:** Medium / P2 / S
- **المجال / المسؤول:** Cache consistency / Frontend
- **السبب الجذري:** invalidation يقتصر على السجلات المباشرة ويغفل KPIs والملخصات والتغييرات خارج التبويب.
- **أثر المستخدم/البيانات:** بعد إجراء ناجح تعرض الرئيسية/الملخص رصيداً أو عدد نشطين قديماً داخل staleTime ؛ ومع فتح dashboard من مستخدم آخر لا يوجد interval/manual-refresh و window focus false فتظل KPIs قديمة حتى remount.
- **الحل المقترح:** query-key registry/domain invalidation map ؛ timestamp+manual refresh ؛ dashboard light interval/SSE حسب احتياج التشغيل.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/finance/page.tsx:332](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/finance/page.tsx:332>)–`:337`؛ students/[id]/actions.tsx:290–294 ؛ providers.tsx:15–16.
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** العودة للملخص بعد الإصدار مباشرة تُحدّث outstanding ؛ withdrawal يحدث activeStudents ؛ عرض lastUpdated ؛ mock تغيير خارج التبويب يظهر خلال SLA معلن دون إعادة دخول.
- **دليل التدقيق الأصلي:** Generate invalidates invoices فقط؛ status change invalidates student/students فقط؛ dashboard/finance-summary/report-finance لا invalidation. بقية shared PaymentDialog لديه refresh domains أوسع.
- **الحالة الحالية للدليل:** Implemented / partial acceptance
- **الملفات الحالية:** [apps/web/src/app/(dashboard)/app/page.tsx](<../apps/web/src/app/(dashboard)/app/page.tsx>)؛ [apps/web/src/components/finance-dialogs.tsx](../apps/web/src/components/finance-dialogs.tsx)؛ [apps/web/src/app/(dashboard)/app/students/[id]/actions.tsx](<../apps/web/src/app/(dashboard)/app/students/[id]/actions.tsx>)
- **التحقق الفعلي:** invalidate للملخصات والمالية والطلاب والتقارير بعد mutations؛ browser للدفع ناجح. Dashboard يعرض وقت التحديث ويقرأ كل60000ms أثناء فتح الشاشة.
- **الحدود المتبقية:** قياس SLA لتغيرات مستخدم خارجي وتوقيتها في المتصفح دون إعادة الدخول متبقٍ.

## UX-001

**T-UX-001 — إتاحة تقرير الحضور بعد الصف 300 وإظهار حدود النتائج**

- **المصدر:** [ISSUES_BACKLOG:226](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:226)؛ [AUDIT_REPORT:626](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:626)
- **النوع وحد الدليل:** Confirmed Issue / Medium. Confirmed Issue.
- **Severity / Priority / Effort:** Medium / P2 / M
- **المجال / المسؤول:** Reporting accuracy / Frontend
- **السبب الجذري:** slice(0,300) صامت وDTO العميل يغفل truncated؛ لا paging أو عدد ظاهر للتفاصيل.
- **أثر المستخدم/البيانات:** لا يستطيع المدير معرفة أن تفاصيلها أقصر من summary أو الوصول للصف 301 ؛ تقرير قد يبدو كاملاً وهو جزئي.
- **الحل المقترح:** server pagination ، display «عرض X من Y» و paging ؛ واضح caps/export ؛ لا تحميل آلاف ثم slice في المتصفح.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/reports/page.tsx:264](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/reports/page.tsx:264>)؛ API reports.ts:265–266 يعيد truncated.
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** dataset301 يجعل row301 قابل الوصول ويبين count ؛ summary=all / page labels=visible ؛ truncated cap موضح قبل التصدير.
- **دليل التدقيق الأصلي:** rows=data.rows.slice(0,300)؛ response frontend type لا يتضمن truncated ولا توجد رسالة limit. Summary يحسب النطاق كله.
- **الحالة الحالية للدليل:** Verified locally
- **الملفات الحالية:** [apps/web/src/app/(dashboard)/app/reports/page.tsx](<../apps/web/src/app/(dashboard)/app/reports/page.tsx>)؛ [apps/api/src/modules/reports.ts](../apps/api/src/modules/reports.ts)؛ [apps/api/test/reports-pagination.test.ts](../apps/api/test/reports-pagination.test.ts)؛ [apps/web/e2e/audit-regressions.spec.ts](../apps/web/e2e/audit-regressions.spec.ts)
- **التحقق الفعلي:** API يصفح 5185 علامة ويصدر Excel كاملًا حتى20000. Edge وWebKit يصلان إلى صف305 في تقريري الطلاب والحضور عبر صفحات50؛ الإجمالي ظاهر، الملاحظة الثانوية الأخيرة ظاهرة، وNext معطل في النهاية. fixture HTTP لا يكتب إلى DB.
- **الحدود المتبقية:** لا توجد فجوة محلية معروفة في الإصلاح المحدد؛ تنطبق بوابات النشر العامة.

## FE-014

**T-FE-014 — مفتاح صف تقرير الحضور يعتمد على الاسم القابل للتكرار**

- **المصدر:** [ISSUES_BACKLOG:237](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:237)؛ [AUDIT_REPORT:638](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:638)
- **النوع وحد الدليل:** Confirmed Issue / Medium. Confirmed Issue للهوية غير الفريدة؛ duplicate output risk عند تطابق أسماء.
- **Severity / Priority / Effort:** Medium / P2 / S
- **المجال / المسؤول:** Rendering identity / Frontend
- **السبب الجذري:** هوية صف مبنية على تاريخ واسم قابل للتكرار، وDTO التقرير لا يحمل studentId/attendanceId.
- **أثر المستخدم/البيانات:** React warning وقد reuse خطأ عند filter/refetch ؛ ملائمة name لتحديد الهوية غير صحيحة.
- **الحل المقترح:** return attendanceId/studentId واستخدام attendanceId أو date+studentId ؛ لا index كحل للهوية.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/reports/page.tsx:265](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/reports/page.tsx:265>)؛ API [E:/future-kid-main/future-kid-main/apps/api/src/modules/reports.ts:48](E:/future-kid-main/future-kid-main/apps/api/src/modules/reports.ts:48).
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** طفلان بنفس الاسم والتاريخ يظهران distinct rows عند reorder/filter ، zero duplicate-key console warnings.
- **دليل التدقيق الأصلي:** key=`${date}-${student}` حيث student اسم؛ API لا يرجع attendanceId/studentId لهذا التقرير. طفلان بنفس الاسم واليوم يتشاركان key عبر classes/branches.
- **الحالة الحالية للدليل:** Verified locally
- **الملفات الحالية:** [apps/api/src/modules/reports.ts](../apps/api/src/modules/reports.ts)؛ [apps/web/src/app/(dashboard)/app/reports/page.tsx](<../apps/web/src/app/(dashboard)/app/reports/page.tsx>)؛ [apps/api/test/reports-pagination.test.ts](../apps/api/test/reports-pagination.test.ts)؛ [apps/web/e2e/audit-regressions.spec.ts](../apps/web/e2e/audit-regressions.spec.ts)
- **التحقق الفعلي:** attendanceId/studentId/classId بدل الاسم؛ API يصفح الأسماء المتكررة بلا فقد أو تكرار. Edge وWebKit يصفحان305 علامات لـ20 هوية طالب بأسماء متكررة مع الملاحظات الثانوية.
- **الحدود المتبقية:** لا توجد فجوة محلية معروفة في الإصلاح المحدد؛ تنطبق بوابات النشر العامة.

## UX-002

**T-UX-002 — فتح ملف طالب والعودة يعيدان البحث/الفلاتر إلى البداية**

- **المصدر:** [ISSUES_BACKLOG:248](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:248)؛ [AUDIT_REPORT:650](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:650)
- **النوع وحد الدليل:** Confirmed Issue / Medium. Confirmed Issue.
- **Severity / Priority / Effort:** Medium / P2 / M
- **المجال / المسؤول:** Navigation continuity / Frontend
- **السبب الجذري:** البحث والفلاتر state محلية والعودة رابط ثابت، دون سياق URL/scroll/page محفوظ.
- **أثر المستخدم/البيانات:** المستخدم يعيد كتابة search وإعادة اختيار filters بعد كل طفل؛ رحلة roster->detail->roster أكثر clicks بشكل متكرر.
- **الحل المقترح:** query params لل q/status/classId/cursor أو returnTo نسبي آمن؛ حفظ scroll/page UX في cache ؛ breadcrumb يعود للسياق الصحيح.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/students/page.tsx:41](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/students/page.tsx:41>)–`:44`،`:129`؛ students/[id]/page.tsx:57–62 ؛ users/page.tsx:44–48 ،:121.
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** search+filters+page ثم open student ثم back يحافظ على جميع القيم والصف المرئي؛ reload/share URL يستعيد الفلاتر.
- **دليل التدقيق الأصلي:** search/status محلية فقط، classId قراءة URL أولية لا تحديث URL ؛ ملف الطالب back Link ثابت /app/students ؛ pagination loaded pages ليست موثقة URL.
- **الحالة الحالية للدليل:** Implemented / partial acceptance
- **الملفات الحالية:** [apps/web/src/lib/list-context.ts](../apps/web/src/lib/list-context.ts)؛ [apps/web/src/lib/navigation.ts](../apps/web/src/lib/navigation.ts)؛ [apps/web/src/app/(dashboard)/app/students/page.tsx](<../apps/web/src/app/(dashboard)/app/students/page.tsx>)؛ [apps/web/e2e/admin.spec.ts](../apps/web/e2e/admin.spec.ts)
- **التحقق الفعلي:** البحث محفوظ في URL؛ فتح الطالب بـEnter والعودة يعيدان نتيجة البحث؛ history.replaceState(null) يحدث Next فعليًا.
- **الحدود المتبقية:** اختبار كل فلاتر/cursor/موضع scroll وBack عبر المتصفح متبقٍ.

## UX-003

**T-UX-003 — حذف درس/ملاحظة سلوك/مسموح له بالاستلام مباشر بلا تأكيد**

- **المصدر:** [ISSUES_BACKLOG:259](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:259)؛ [AUDIT_REPORT:662](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:662)
- **النوع وحد الدليل:** Confirmed Issue / Medium. Confirmed Issue (missing error prevention ؛ لا ادعاء فقد دائم لأن backend قد soft-delete).
- **Severity / Priority / Effort:** Medium / P2 / S
- **المجال / المسؤول:** Destructive action UX / Frontend
- **السبب الجذري:** حذف مباشر onClick=mutate دون Confirm/Undo متسق مع بقية الشاشات.
- **أثر المستخدم/البيانات:** لمس عرضي يحذف محتوى/حدث سلوك أو رابط استلام الطفل من العرض؛ عدم تناسق واضح بين العمليات.
- **الحل المقترح:** confirmation بالاسم/التبعات للمحتوى وروابط الاستلام؛ undo لل notes حيث مناسب؛ pending lock.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/lms/page.tsx:379](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/lms/page.tsx:379>)–`:385`؛ care-tabs.tsx:354–360 ؛ details-tab.tsx:143–148.
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** first click لا يرسل DELETE ؛ Cancel zero requests ؛ Confirm one request ؛ undo يعيد note إذا تم تبني الخيار.
- **دليل التدقيق الأصلي:** onClick=remove.mutate فوراً؛ بينما classes/branches/meetings لديها ConfirmDialog ؛ لا undo UI في هذه الشاشات.
- **الحالة الحالية للدليل:** Implemented / partial acceptance
- **الملفات الحالية:** [apps/web/src/app/(dashboard)/app/lms/page.tsx](<../apps/web/src/app/(dashboard)/app/lms/page.tsx>)؛ [apps/web/src/app/(dashboard)/app/students/[id]/care-tabs.tsx](<../apps/web/src/app/(dashboard)/app/students/[id]/care-tabs.tsx>)؛ [apps/web/src/app/(dashboard)/app/students/[id]/guardians-tab.tsx](<../apps/web/src/app/(dashboard)/app/students/[id]/guardians-tab.tsx>)
- **التحقق الفعلي:** ConfirmDialog يسبق الحذف في الدروس والسلوك والمستلمين؛ مراجعة المصدر والبناء ناجحان.
- **الحدود المتبقية:** حقن عداد DELETE لاختبار Cancel/Confirm في المسارات الثلاثة لم ينفذ.

## A11Y-001

**T-A11Y-001 — إجراءات بأيقونة فقط تفتقد accessible name**

- **المصدر:** [ISSUES_BACKLOG:270](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:270)؛ [AUDIT_REPORT:674](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:674)
- **النوع وحد الدليل:** Confirmed Issue / High. Confirmed Issue من شروط DOM ؛ رابط الأسرة لم يُفحص بحساب parent ، وزر المادة يظهر فقط عند وجود صفوف مواد. هذه الحالات لم تظهر في فحوص axe للشاشات الأساسية الحالية؛ تحقق WCAG2.4.4/4.1.2 النهائي يتطلب السيناريوهات المحددة.
- **Severity / Priority / Effort:** High / P1 / XS
- **المجال / المسؤول:** Accessibility / Frontend
- **السبب الجذري:** رابط حساب الأسرة على الجوال وزر حذف المادة يحتويان أيقونات decorative دون اسم قابل للوصول.
- **أثر المستخدم/البيانات:** قارئ الشاشة لا يحدد الوجهة/الحذف؛ التحذير متعلق بإجراءات فعلية لا مجرد ديكور.
- **الحل المقترح:** aria-label «حسابي» و«حذف مادة [اسم]»، icons decorative ؛ تقرير buttons/links name audit.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [E:/future-kid-main/future-kid-main/apps/web/src/app/(portal)/portal/layout.tsx:23](<E:/future-kid-main/future-kid-main/apps/web/src/app/(portal)/portal/layout.tsx:23>)–`:29`؛ lms/page.tsx:168–175.
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** accessibility tree يعطي اسماً غير فارغ عند 320px و desktop ؛ getByRole(link,{name:'حسابي'})؛ automated axe zero button-name/link-name لهذه الحالات.
- **دليل التدقيق الأصلي:** account link: CircleUser aria-hidden و name hidden تحت sm ،ولا aria-label => فارغ في شجرة accessibility على mobile. subject delete button يحتوي Trash2 aria-hidden فقط ولا اسم بكل الأحجام.
- **الحالة الحالية للدليل:** Verified locally
- **الملفات الحالية:** [apps/web/src/components/app-shell.tsx](../apps/web/src/components/app-shell.tsx)؛ [apps/web/src/app/(portal)/portal/layout.tsx](<../apps/web/src/app/(portal)/portal/layout.tsx>)؛ [apps/web/e2e/audit-regressions.spec.ts](../apps/web/e2e/audit-regressions.spec.ts)
- **التحقق الفعلي:** أسماء روابط/أزرار الرموز أضيفت؛ axe على الحضور والمالية والأسرة والتقرير بلا serious/critical في المحركين.
- **الحدود المتبقية:** لا توجد فجوة محلية معروفة في الإصلاح المحدد؛ تنطبق بوابات النشر العامة.

## A11Y-002

**T-A11Y-002 — حلقة التركيز وحدود المدخلات منخفضة التباين**

- **المصدر:** [ISSUES_BACKLOG:281](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:281)؛ [AUDIT_REPORT:686](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:686)
- **النوع وحد الدليل:** Confirmed Issue / Medium. Confirmed token contrast ؛ تقييم WCAG1.4.11 يتضمن أسلوب العرض النهائي.
- **Severity / Priority / Effort:** Medium / P2 / S
- **المجال / المسؤول:** Accessibility contrast / Frontend
- **السبب الجذري:** ألوان focus وحدود control الضرورية لا تحقق تباين 3:1 مع بعض الخلفيات المجاورة.
- **أثر المستخدم/البيانات:** صعوبة رؤية keyboard focus/محيط input لدى ضعيف البصر على light theme ؛ لا ادعاء أن النص الأساسي كله منخفض التباين.
- **الحل المقترح:** accessible focus token مستقل داكن (مثال link color بعد قياس) و control border3:1 ؛ إبقاء decorative borders الحالية إن لم تحدد control ؛ hover/dark تحقق منفصل.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [E:/future-kid-main/future-kid-main/packages/ui/src/tokens.css:45](E:/future-kid-main/future-kid-main/packages/ui/src/tokens.css:45)–`:46`،`:98`–`:100`؛ field.tsx:11–14.
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** ratio≥3 ring vs adjacent surfaces في light/dark ؛ controls ذات حدود لازمة≥3 ؛ keyboard tab focus واضح على جميع templates.
- **دليل التدقيق الأصلي:** إعدادات الاختبار والمصادر المرتبطة في Location هي دليل هذه الفجوة؛ لم يثبت أثر تشغيلي إضافي.
- **الحالة الحالية للدليل:** Implemented / partial acceptance
- **الملفات الحالية:** [packages/ui/src/tokens.css](../packages/ui/src/tokens.css)؛ [packages/ui/src/field.tsx](../packages/ui/src/field.tsx)؛ [packages/ui/src/button.tsx](../packages/ui/src/button.tsx)
- **التحقق الفعلي:** حدود وفوكس أوضح؛ نجاح/تحذير بدرجات أغمق؛ axe للألوان ناجح في الشاشات المحددة.
- **الحدود المتبقية:** قياس شامل ring/controls بنسبة3:1 في light/dark واختبار لوحة مفاتيح يدوي لكل قالب متبقيان.

## A11Y-003

**T-A11Y-003 — radio تقييم الطفل لا يطبق تنقل radiogroup المعتاد**

- **المصدر:** [ISSUES_BACKLOG:292](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:292)؛ [AUDIT_REPORT:698](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:698)
- **النوع وحد الدليل:** Recommendation / Medium. Confirmed radio implementation gap ؛ Tab+Space يعملان، والتحسين هو تنقل الأسهم المعتاد.
- **Severity / Priority / Effort:** Medium / P2 / S
- **المجال / المسؤول:** Keyboard efficiency / Frontend
- **السبب الجذري:** عناصر role=radio كلها محطات Tab دون roving/arrow؛ primary-guardian radios بلا name مشترك.
- **أثر المستخدم/البيانات:** تعبئة التقييم أطول؛ سلوك المجموعة لا يوافق توقع المستخدم من دلالة radio.
- **الحل المقترح:** native radio group مع name و legend ، أو Radix RadioGroup يدعم RTL ؛ محطة Tab واحدة لكل معيار و Space للاختيار.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/students/[id]/care-tabs.tsx:262](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/students/[id]/care-tabs.tsx:262>)–`:274`؛ new/page.tsx:367–374.
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** Tab يدخل المجموعة ويخرجها مرة واحدة؛ الأسهم تنتقل وتختار وفق RTL ؛ قارئ الشاشة يعلن اسم المعيار والدرجة «1 من 6»؛ مجموعات عشرة معايير لا تضيف أكثر من عشر محطات Tab.
- **دليل التدقيق الأصلي:** `role=radio` على ستة أزرار، كلها محطات Tab ، بلا معالجات الأسهم أو roving tabindex ؛ مدخلات اختيار ولي الأمر الأساسي بلا `name` مشترك. عشرة معايير تُضيف ستين محطة Tab.
- **الحالة الحالية للدليل:** Implemented / partial acceptance
- **الملفات الحالية:** [apps/web/src/app/(dashboard)/app/lms/page.tsx](<../apps/web/src/app/(dashboard)/app/lms/page.tsx>)؛ [apps/web/src/app/(dashboard)/app/students/[id]/care-tabs.tsx](<../apps/web/src/app/(dashboard)/app/students/[id]/care-tabs.tsx>)؛ [apps/web/e2e/audit-regressions.spec.ts](../apps/web/e2e/audit-regressions.spec.ts)
- **التحقق الفعلي:** Radix RadioGroup بدل ستة tab stops لكل معيار. صحح onFocus اختيار قيمة الأسهم في RTL؛ Edge وWebKit يثبتان تغير القيمة بالسهم واستعادتها بالسهم الآخر وTab إلى المعيار التالي مع axe.
- **الحدود المتبقية:** فحص قارئ الشاشة وعبور عشرة معايير كاملًا بلوحة المفاتيح متبقيان.

## UX-004

**T-UX-004 — Card view يخفي أعمدة التقارير بلا بديل للوصول**

- **المصدر:** [ISSUES_BACKLOG:303](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:303)؛ [AUDIT_REPORT:710](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:710)
- **النوع وحد الدليل:** Confirmed Issue / Medium. Confirmed rendering behavior ؛ حجم/وضوح النص يحتاج فحص مرئي.
- **Severity / Priority / Effort:** Medium / P2 / S
- **المجال / المسؤول:** Mobile information parity / Frontend
- **السبب الجذري:** DataTable يحذف secondary من بطاقة الجوال ويختصر النص دون كشف بديل.
- **أثر المستخدم/البيانات:** يفقد التقرير حقولاً عملية على الجوال؛ النصوص الطويلة تُختصر بلا وسيلة كشف داخل البطاقة.
- **الحل المقترح:** قسم «تفاصيل» قابل للفتح في البطاقة؛ إبقاء الحالة ظاهرة؛ السماح بلف النصوص الأساسية، أو إجراء يفتح تفاصيل كاملة.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [E:/future-kid-main/future-kid-main/packages/ui/src/table.tsx:89](E:/future-kid-main/future-kid-main/packages/ui/src/table.tsx:89)–`:94`؛ reports/page.tsx:170–185 ؛ users/page.tsx:135–139.
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** عند 320px يمكن قراءة جميع قيم تقرير سطح المكتب بلمسة واحدة إضافية لكل بطاقة كحد أقصى؛ يمكن كشف الأسماء والأرقام كاملة دون overflow أفقي.
- **دليل التدقيق الأصلي:** أعمدة `secondary` لا تُركّب في بطاقة الجوال؛ `dd` يستخدم truncate. تقرير الطلاب يجعل guardian و status ثانويين، والصفوف بلا onRowClick أو رابط تفاصيل؛ لا يمكن قراءة هذين الحقلين داخل التقرير المحمول.
- **الحالة الحالية للدليل:** Verified locally
- **الملفات الحالية:** [packages/ui/src/table.tsx](../packages/ui/src/table.tsx)؛ [apps/web/e2e/audit-regressions.spec.ts](../apps/web/e2e/audit-regressions.spec.ts)
- **التحقق الفعلي:** قيم الأعمدة الثانوية تظهر في بطاقات الهاتف؛ تقرير305 يعرض ولي الأمر؛ لا overflow في320/390/768/1280 على شاشة الأسرة.
- **الحدود المتبقية:** لا توجد فجوة محلية معروفة في الإصلاح المحدد؛ تنطبق بوابات النشر العامة.

## PERF-002

**T-PERF-002 — تقليل DOM التقارير وإلغاء تركيب العرضين معاً**

- **المصدر:** [ISSUES_BACKLOG:314](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:314)؛ [AUDIT_REPORT:722](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:722)
- **النوع وحد الدليل:** Confirmed Issue / Medium. Confirmed rendering pattern / Potential performance impact ؛ لم ننفذ benchmark أو نقس INP لهذه الصفحة.
- **Severity / Priority / Effort:** Medium / P2 / M
- **المجال / المسؤول:** Rendering scalability / Root / Operations / QA
- **السبب الجذري:** rows.map يركب desktop والجوال معاً، مع آلاف الصفوف وإخفاء CSS دون paging/windowing.
- **أثر المستخدم/البيانات:** تكلفة render و DOM وذاكرة مرتفعة على الجوال والحاسوب حتى مع إخفاء النسخة الأخرى؛ الأثر الفعلي على INP يحتاج قياساً في production build.
- **الحل المقترح:** server pagination من 50 إلى 100 صف؛ تركيب عرض واحد متجاوب أو virtualization عند الحاجة؛ تصدير Excel يستعمل جميع الصفوف خارج DOM.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/reports/page.tsx:158](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/reports/page.tsx:158>)–`:189`؛ [E:/future-kid-main/future-kid-main/packages/ui/src/table.tsx:50](E:/future-kid-main/future-kid-main/packages/ui/src/table.tsx:50) و`:84`.
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** بيانات 5000 طفل لا تُركّب أكثر من 200 صف منطقي في DOM ؛ تسجيل profile على جهاز متوسط، مع هدف INP لا يزيد عن 200ms وعدم نمو الذاكرة بلا حدود عند التنقل بين الصفحات.
- **دليل التدقيق الأصلي:** DataTable ينفذ rows.map مرتين؛ إحدى النسختين مخفية بـ CSS فقط. عند حد التقرير البالغ 5000 صف، تُركّب 5000 tr و 5000 بطاقة، إضافة إلى الخلايا وعناصر الوصف، دون pagination أو virtualization.
- **الحالة الحالية للدليل:** Implemented / partial acceptance
- **الملفات الحالية:** [packages/ui/src/table.tsx](../packages/ui/src/table.tsx)؛ [apps/web/src/app/(dashboard)/app/reports/page.tsx](<../apps/web/src/app/(dashboard)/app/reports/page.tsx>)؛ [apps/api/src/modules/reports.ts](../apps/api/src/modules/reports.ts)؛ [apps/web/e2e/audit-regressions.spec.ts](../apps/web/e2e/audit-regressions.spec.ts)
- **التحقق الفعلي:** صفحة التقرير50 صفًا، نهاية305 بخمسة؛ عرض واحد في DOM حسب viewport، اختبارات Edge/WebKit ناجحة.
- **الحدود المتبقية:** profile لـ5000 طفل وINP/ذاكرة على جهاز متوسط لم يقاسا؛ لا ادعاء زمن محسّن.

## FE-015

**T-FE-015 — طبقة API تدعم AbortSignal ولا تمرره queries**

- **المصدر:** [ISSUES_BACKLOG:325](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:325)؛ [AUDIT_REPORT:734](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:734)
- **النوع وحد الدليل:** Confirmed Issue / Low. Confirmed implementation omission / Potential wasted network ؛ لا يُثبت سباقاً يستبدل نتائج البحث لأن React Query يفصل query keys.
- **Severity / Priority / Effort:** Low / P3 / S
- **المجال / المسؤول:** Request lifecycle / Frontend
- **السبب الجذري:** queryFn لا يمرر context.signal رغم أن طبقة API تدعم AbortSignal.
- **أثر المستخدم/البيانات:** طلبات الفلاتر والتنقل وتغيير الحساب تستمر على الشبكة والخادم بعد انتفاء الحاجة إليها، حتى عندما يلغي التطبيق queries.
- **الحل المقترح:** تمرير signal من queryFn إلى api لطلبات القراءة؛ لا اعتماد إلغاء المتصفح كوسيلة لإلغاء mutation مالي على الخادم.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [E:/future-kid-main/future-kid-main/apps/web/src/lib/hooks.ts:24](E:/future-kid-main/future-kid-main/apps/web/src/lib/hooks.ts:24)–`:25`؛ api.ts:105 ،:124 ؛ session.tsx:86.
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** إلغاء البحث أو التنقل يوقف طلب القراءة السابق؛ لا يظهر toast لـ AbortError ؛ تبقى نتائج آخر query صحيحة.
- **دليل التدقيق الأصلي:** queryFn يتلقى pageParam فقط؛ api يدعم signal ، لكن context.signal لا يُمرر. غالبية useQuery بالصفحات تتبع النمط نفسه.
- **الحالة الحالية للدليل:** Implemented / partial acceptance
- **الملفات الحالية:** [apps/web/src/lib/hooks.ts](../apps/web/src/lib/hooks.ts)؛ [apps/web/src/app/(dashboard)/app/reports/page.tsx](<../apps/web/src/app/(dashboard)/app/reports/page.tsx>)؛ [apps/web/src/app/(dashboard)/app/attendance/page.tsx](<../apps/web/src/app/(dashboard)/app/attendance/page.tsx>)؛ [apps/web/src/lib/api.ts](../apps/web/src/lib/api.ts)
- **التحقق الفعلي:** signal ممرر لاستعلامات القراءة المتأثرة؛ مفاتيح query تتبع الفلاتر؛ typecheck ناجح.
- **الحدود المتبقية:** اختبار network abort للتنقل/البحث وعدم toast لكل query متبقٍ.

## SEO-001

**T-SEO-001 — تمييز تعطل CMS عن اختفاء الصفحة والحفاظ على آخر محتوى صالح**

- **المصدر:** [ISSUES_BACKLOG:336](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:336)؛ [AUDIT_REPORT:746](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:746)
- **النوع وحد الدليل:** Confirmed Issue / Medium. Confirmed code behavior ؛ لم ننفذ انقطاعاً حياً للخدمة.
- **Severity / Priority / Effort:** Medium / P2 / M
- **المجال / المسؤول:** Reliability + SEO / Frontend
- **السبب الجذري:** فشل fetch يتحول إلى null ويختلط بانعدام الصفحة المخصصة؛ sitemap يسقط محتوى CMS أثناء الانقطاع.
- **أثر المستخدم/البيانات:** انقطاع مؤقت قد يبدو حذفاً للصفحات المخصصة للزائر ومحرك البحث؛ يمكن فهرسة صفحة التحذير مكان المحتوى.
- **الحل المقترح:** الاحتفاظ بآخر public snapshot صالح مع سياسة stale-on-error ؛ تمييز تعطل المصدر عن عدم وجود الصفحة؛ 503 و Retry-After عند تعطل المصدر دون snapshot ؛ منع نشر sitemap مبتور.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [E:/future-kid-main/future-kid-main/apps/web/src/lib/public-site.ts:17](E:/future-kid-main/future-kid-main/apps/web/src/lib/public-site.ts:17)–`:20`؛ site-page.tsx:108–124 ؛ sitemap.ts:12–32.
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** محاكاة CMS offline في بيئة معزولة لا تحول published custom URL إلى 404 ؛ يعود محتوى سابق محدد الصلاحية أو 503 ؛ يحافظ sitemap على آخر عناوين سليمة.
- **دليل التدقيق الأصلي:** getPublicSite يحول فشل fetch إلى null ؛ معرفة slug المخصص تتطلب site.content قبل فرع عرض التحذير؛ عند تعطل المصدر يُستدعى notFound لصفحة مخصصة. المسارات المعروفة تعرض تحذيراً في استجابة 200 ؛ sitemap يفقد الصفحات المخصصة إذا فشل المصدر.
- **الحالة الحالية للدليل:** Verified locally
- **الملفات الحالية:** [apps/web/src/lib/public-site-source.ts](../apps/web/src/lib/public-site-source.ts)؛ [apps/web/src/lib/public-site.ts](../apps/web/src/lib/public-site.ts)؛ [apps/web/src/proxy.ts](../apps/web/src/proxy.ts)؛ [apps/web/test/public-site-source.test.mjs](../apps/web/test/public-site-source.test.mjs)
- **التحقق الفعلي:** 7 اختبارات: snapshot أخير حتى ساعة، single-flight، recovery، رفض malformed، outage أولي؛ proxy يرسل503 وRetry-After بدل404.
- **الحدود المتبقية:** لا توجد فجوة محلية معروفة في الإصلاح المحدد؛ تنطبق بوابات النشر العامة.

## FIN-001

**T-FIN-001 — إجماليات كشف الطالب محسوبة من أحدث 200 صف فقط**

- **المصدر:** [ISSUES_BACKLOG:347](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:347)؛ [AUDIT_REPORT:758](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:758)
- **النوع وحد الدليل:** Confirmed Issue / High. **Confirmed Issue (static)**
- **Severity / Priority / Effort:** High / P1 / M
- **المجال / المسؤول:** Financial correctness / API / Scalability / Backend / Security
- **السبب الجذري:** totals تحسب reduce على قوائم invoices/payments المحدودة بآخر 200 صف.
- **أثر المستخدم/البيانات:** بعد 201+ invoice أو payment يصبح إجمالي الالتزامات/القبض غير شامل؛ reversal في أحدث القائمة قد لا يقابله original payment الذي خرج منها، فتتأثر unallocated. ليس ادعاء أن بيانات اليوم تجاوزت 200.
- **الحل المقترح:** SQL aggregate شامل لنفس نطاق المؤسسة/الطفل منفصل عن pagination ؛ أضف `nextCursor`/count لقوائم التاريخ؛ لا تستخدم capped rows لحساب totals.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** `GET /api/finance/students/:studentId/statement`، [finance.ts](E:/future-kid-main/future-kid-main/apps/api/src/modules/finance.ts:141) و[aggregation](E:/future-kid-main/future-kid-main/apps/api/src/modules/finance.ts:734).
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** fixture مع 250 invoices و 250 payments/reversals يعطي نفس إجمالي ledger SQL ؛ paging لا يغير totals ؛ لا توجد صفوف مكررة/مفقودة بين الصفحات.
- **دليل التدقيق الأصلي:** queries invoices/payments تحمل `LIMIT 200` مستقلين؛ billed/paid/outstanding/received/unallocated كلها `.reduce()` على هذه القوائم فقط، بدون `truncated` أو cursor. حد القوائم يُطبَّق أيضًا على totals.
- **الحالة الحالية للدليل:** Verified locally
- **الملفات الحالية:** [packages/db/migrations/0134_financial_invariants.sql](../packages/db/migrations/0134_financial_invariants.sql)؛ [apps/api/src/modules/finance.ts](../apps/api/src/modules/finance.ts)؛ [apps/api/test/audit-finance.test.ts](../apps/api/test/audit-finance.test.ts)
- **التحقق الفعلي:** 250 فاتورة/دفعة مع reversal من صفحة أخرى: الإجماليات مستقلة عن paging وتتفق مع SQL الكامل.
- **الحدود المتبقية:** لا توجد فجوة محلية معروفة في الإصلاح المحدد؛ تنطبق بوابات النشر العامة.

## FIN-002

**T-FIN-002 — توليد الفاتورة الشهرية يعتمد على NOT EXISTS دون uniqueness**

- **المصدر:** [ISSUES_BACKLOG:358](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:358)؛ [AUDIT_REPORT:770](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:770)
- **النوع وحد الدليل:** Potential Risk / High. **Potential Risk (concurrency; missing invariant confirmed statically)**
- **Severity / Priority / Effort:** High / P1 / M
- **المجال / المسؤول:** Billing / Concurrency / Backend / Security
- **السبب الجذري:** منع التكرار يعتمد على NOT EXISTS ووصف نصي دون مفتاح فريد لفترة الفوترة.
- **أثر المستخدم/البيانات:** طلبا generate متزامنان قد يريان غياب الفواتير ويصدران فاتورتين للطفل/الشهر.
- **الحل المقترح:** explicit billing_period + invoice source ؛ UNIQUE partial key `(organization_id,student_id,fee_type,billing_period)` للتوليد الدوري، `ON CONFLICT DO NOTHING`؛ migration مدروسة للبيانات الحالية؛ lock branch+month يمكن أن يكون دعمًا إضافيًا.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** `POST /api/finance/invoices/generate`، [finance.ts](E:/future-kid-main/future-kid-main/apps/api/src/modules/finance.ts:132)، [route](E:/future-kid-main/future-kid-main/apps/api/src/modules/finance.ts:285)، [schema](E:/future-kid-main/future-kid-main/packages/db/migrations/0005_finance.sql:10).
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** 10 concurrent generates على test DB مخصصة لاحقًا → فاتورة واحدة لكل طالب وفترة؛ إعادة الطلب ترجع created=0 ؛ فواتير يدوية مستقلة لا تتعطل.
- **دليل التدقيق الأصلي:** `INSERT … SELECT … NOT EXISTS` يختبر `fee_type='tuition' AND description=$3`، بدون row/advisory lock أو billing-period UNIQUE index. invoices لها PK و`UNIQUE(organization_id,id)` فقط. التكرار المتسلسل يتجنب الإضافة؛ التزامن غير محمي بالـ NOT EXISTS وحدها في READ COMMITTED.
- **الحالة الحالية للدليل:** Verified locally
- **الملفات الحالية:** [packages/db/migrations/0134_financial_invariants.sql](../packages/db/migrations/0134_financial_invariants.sql)؛ [apps/api/src/modules/finance.ts](../apps/api/src/modules/finance.ts)؛ [apps/api/test/audit-finance.test.ts](../apps/api/test/audit-finance.test.ts)
- **التحقق الفعلي:** 10 توليدات متزامنة: فاتورة واحدة لكل فترة؛ التكرارcreated=0؛ manual مستقل وlegacy محفوظ.
- **الحدود المتبقية:** لا توجد فجوة محلية معروفة في الإصلاح المحدد؛ تنطبق بوابات النشر العامة.

## FIN-005

**T-FIN-005 — cursor المصروفات لا يطابق ترتيب القائمة، فتُتخطى سجلات صحيحة**

- **المصدر:** [ISSUES_BACKLOG:369](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:369)؛ [AUDIT_REPORT:782](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:782)
- **النوع وحد الدليل:** Confirmed Issue / High. **Confirmed Issue (static + pure in-memory reproduction)**
- **Severity / Priority / Effort:** High / P1 / S
- **المجال / المسؤول:** Financial list / Pagination / Backend / Security
- **السبب الجذري:** cursor يحمل createdAt/id فقط بينما ORDER BY يبدأ spentOn ثم createdAt/id.
- **أثر المستخدم/البيانات:** المحاسب قد لا يرى مصروفًا عبر pagination عند إدخال مصروف بتاريخ قديم/مختلف عن يوم التسجيل؛ financial summary المنفصل لا يتأثر بهذا المثال، لكن القائمة لا تعرض كل ledger entries.
- **الحل المقترح:** cursor مشفر/validated يحمل `(spentOn,createdAt,id)`؛ predicate tuple وترتيب ORDER BY مطابقان بالكامل؛ index يتبع نفس أعمدة order وفق EXPLAIN.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** `GET /api/finance/expenses`، [query](E:/future-kid-main/future-kid-main/apps/api/src/modules/finance.ts:89) و[cursor](E:/future-kid-main/future-kid-main/apps/api/src/modules/finance.ts:558).
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** fixture مع 20 backdated expenses ، تواريخ متساوية و IDs مختلفة؛ traversal بكل page sizes1/2/5 يعيد نفس full sorted IDs مرة واحدة، بلا skip/duplicate ؛ رفض malformed cursor400.
- **دليل التدقيق الأصلي:** `ORDER BY spent_on DESC, created_at DESC, id DESC`، بينما cursor يحمل `(created_at,id)` فقط و WHERE يقارن هذا الزوج. لا يحمل `spent_on`، وهو أول مفتاح ترتيب. مثال ذاكرة فقط: A(spent 5 أكتوبر، created 1 أكتوبر)، B(spent 4 أكتوبر، created 5 أكتوبر)، C(spent 3 أكتوبر، created 30 سبتمبر). الترتيب الصحيح A ثم B ثم C. صفحة بحجم 1 تعيد A ، لكن created_at < created(A) يعيد C ويتخطى B. لم يُكتب هذا المثال إلى قاعدة البيانات.
- **الحالة الحالية للدليل:** Verified locally
- **الملفات الحالية:** [apps/api/src/modules/finance.ts](../apps/api/src/modules/finance.ts)؛ [apps/api/test/audit-finance.test.ts](../apps/api/test/audit-finance.test.ts)
- **التحقق الفعلي:** cursor كامل spent_on/created_at/id؛ traversal لتواريخ سابقة/متساوية بلا skip/duplicate، malformed مرفوض.
- **الحدود المتبقية:** لا توجد فجوة محلية معروفة في الإصلاح المحدد؛ تنطبق بوابات النشر العامة.

## FIN-003

**T-FIN-003 — race بين credit note وتسوية invoice**

- **المصدر:** [ISSUES_BACKLOG:380](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:380)؛ [AUDIT_REPORT:794](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:794)
- **النوع وحد الدليل:** Potential Risk / High. **Potential Risk (concurrency; code path documented)**
- **Severity / Priority / Effort:** High / P1 / M
- **المجال / المسؤول:** Financial invariant / DB / Backend / Security
- **السبب الجذري:** فحص outstanding يحدث قبل lock، وtrigger الائتمان لا يعيد فحص allocations تحت قفل الفاتورة.
- **أثر المستخدم/البيانات:** سيناريو محتمل لم يُنفذ: credit note يقرأ 100 غير مسددة؛ payment يسدد 100 ويعمل commit ؛ credit INSERT يأخذ القفل بعد ذلك ويقبل-100 لأن trigger يقارن الائتمان بأصل الفاتورة فقط. يصبح billed=0 و paid=100. القفل يأتي بعد precheck ولا يعيد فحص الرصيد الحالي.
- **الحل المقترح:** تحقق DB invariant `credited + allocated ≤ original invoice amount` داخل trigger بعد نفس lock ، أو acquire invoice lock قبل قراءة الرصيد مع invariant DB كدفاع إضافي.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [credit note route](E:/future-kid-main/future-kid-main/apps/api/src/modules/finance.ts:315)، [DB reversal trigger](E:/future-kid-main/future-kid-main/packages/db/migrations/0005_finance.sql:115)، [allocation lock](E:/future-kid-main/future-kid-main/packages/db/migrations/0005_finance.sql:202).
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** concurrent payment/credit في الاتجاهين لا يسمح ب negative outstanding ؛ طلب زائد يعيد 409/422 ؛ query invariant على test ledger تعيد صفر مخالفات. لا يُشغَّل هذا الاختبار على DB الحالية أثناء audit.
- **دليل التدقيق الأصلي:** API يقرأ outstanding ثم يقارنه قبل `INSERT`. DB invoice reversal acquires invoice lock لكنه يفحص `Σcredit ≤ original amount` فقط، ولا يعيد فحص paid allocations/outstanding. Allocation trigger يفحص billed/paid تحت نفس invoice lock.
- **الحالة الحالية للدليل:** Verified locally
- **الملفات الحالية:** [packages/db/migrations/0134_financial_invariants.sql](../packages/db/migrations/0134_financial_invariants.sql)؛ [apps/api/src/modules/finance.ts](../apps/api/src/modules/finance.ts)؛ [apps/api/test/audit-finance.test.ts](../apps/api/test/audit-finance.test.ts)
- **التحقق الفعلي:** القفل المشترك وDB invariant يمنعان سالب المتبقي في سباق credit/payment في الاتجاهين.
- **الحدود المتبقية:** لا توجد فجوة محلية معروفة في الإصلاح المحدد؛ تنطبق بوابات النشر العامة.

## FIN-004

**T-FIN-004 — أوامر قبض/مصروف/payout بلا idempotency key**

- **المصدر:** [ISSUES_BACKLOG:391](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:391)؛ [AUDIT_REPORT:806](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:806)
- **النوع وحد الدليل:** Potential Risk / High. **Potential Risk (retry failure mode; API contract gap confirmed)**
- **Severity / Priority / Effort:** High / P1 / M
- **المجال / المسؤول:** API design / Finance / Backend / Security
- **السبب الجذري:** POST يولد UUID جديداً لكل retry؛ لا سجل idempotency/hash داخل معاملة الأمر.
- **أثر المستخدم/البيانات:** timeout بعد commit ثم إعادة المحاولة قد يكرر سجل المال أو يترك credit زائد. هذه ليست gateway double-charge مثبتة؛ التطبيق يسجل payments.
- **الحل المقترح:** idempotency على كتابة الأموال scoped organization+actor+operation ؛ hash canonical payload ؛ persistence في نفس transaction ، ترجع response السابق؛ conflicting same-key payload →409.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [payment creation](E:/future-kid-main/future-kid-main/apps/api/src/modules/finance.ts:405)، [expense creation](E:/future-kid-main/future-kid-main/apps/api/src/modules/finance.ts:585)، [payout](E:/future-kid-main/future-kid-main/apps/api/src/modules/payroll.ts:339)، [payment schema](E:/future-kid-main/future-kid-main/packages/shared/src/finance.ts:79).
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** 20 إعادة لنفس المفتاح ومنها concurrent → transaction واحدة ونفس ID ؛ payload مختلف لنفس المفتاح 409 ؛ audit entry واحدة؛ مفتاح جديد يسمح بعملية مقصودة جديدة.
- **دليل التدقيق الأصلي:** كل POST ينشئ UUID جديدًا؛ لا Idempotency-Key header/store/request hash أو unique operation key. `reference` نص افتراضي فارغ وغير unique. advisory locks تمنع over-allocation لكنها لا تمنع تكرار إدخال القبض غير الموزع أو مصروف.
- **الحالة الحالية للدليل:** Verified locally
- **الملفات الحالية:** [apps/api/src/http/idempotency.ts](../apps/api/src/http/idempotency.ts)؛ [apps/api/src/modules/finance.ts](../apps/api/src/modules/finance.ts)؛ [apps/api/src/modules/payroll.ts](../apps/api/src/modules/payroll.ts)؛ [apps/api/test/audit-finance.test.ts](../apps/api/test/audit-finance.test.ts)
- **التحقق الفعلي:** 20 retry متزامن للقبض والمصروف وpayout والمكافأة والخصم: ID/نتيجة وقيد/audit واحد؛ hash canonical؛ تغيير payload409؛ مفتاح جديد يسمح بأمر مستقل.
- **الحدود المتبقية:** لا توجد فجوة محلية معروفة في الإصلاح المحدد؛ تنطبق بوابات النشر العامة.

## BE-001

**T-BE-001 — enqueue ملف قد ينتظر Redis بلا حد في request path**

- **المصدر:** [ISSUES_BACKLOG:402](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:402)؛ [AUDIT_REPORT:818](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:818)
- **النوع وحد الدليل:** Potential Risk / High. **Potential Risk (availability; configuration gap confirmed)**
- **Severity / Priority / Effort:** High / P1 / S
- **المجال / المسؤول:** Background jobs / Resilience / Backend / Security
- **السبب الجذري:** producer يستعمل maxRetriesPerRequest:null وawait queue.add بلا deadline؛ compensation scope يحتاج إثباتاً.
- **أثر المستخدم/البيانات:** انقطاع Redis بين rate-limit/upload/enqueue يحتجز الطلب وال buffer ؛ catch الذي يغير scan_status قد لا يصل إليه بسرعة، ويتبعه orphan/pending behavior.
- **الحل المقترح:** producer fail-fast ب connectTimeout/maxRetries bounded و enqueue deadline ؛ outbox أو compensation/reconciliation للملف وال job ؛ تحقق أن status compensation يتم بسياق يسمح بـ UPDATE ، لأن teacher/accountant upload policies لا تمنحهما UPDATE files.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [queue.ts](E:/future-kid-main/future-kid-main/apps/api/src/files/queue.ts:14)، [upload waits](E:/future-kid-main/future-kid-main/apps/api/src/modules/files.ts:141).
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** Redis غير متاح أثناء enqueue → جواب 503 خلال≤5 ث مع status قابل للاسترداد؛ عودة Redis تعالج/تعيد scan مرة واحدة؛ لا pending صامتة ولا promises غير محدودة.
- **دليل التدقيق الأصلي:** queue producer نفسه `maxRetriesPerRequest:null` ثم `await queue.add()` دون timeout/abort ؛ BullMQ worker يحتاج unlimited retries ، producer داخل HTTP لا يحتاجها. توجد آلية notification queue ذات maxRetries=1/deadline5s لكنها غير مستخدمة هنا.
- **الحالة الحالية للدليل:** Verified locally
- **الملفات الحالية:** [packages/db/migrations/0137_file_scan_dispatch.sql](../packages/db/migrations/0137_file_scan_dispatch.sql)؛ [apps/api/src/files/queue.ts](../apps/api/src/files/queue.ts)؛ [apps/worker/src/file-dispatch.ts](../apps/worker/src/file-dispatch.ts)؛ [apps/worker/test/file-dispatch.test.ts](../apps/worker/test/file-dispatch.test.ts)؛ [apps/api/test/audit-security-unit.test.ts](../apps/api/test/audit-security-unit.test.ts)
- **التحقق الفعلي:** producer غير جاهز يفشل فورًا؛ مهلة4ث؛ dispatch intent محفوظ ومعالج مرة بعد تعافي Redis.
- **الحدود المتبقية:** لا توجد فجوة محلية معروفة في الإصلاح المحدد؛ تنطبق بوابات النشر العامة.

## SEC-001

**T-SEC-001 — دعم key versions موجود في المكتبة لكنه غير موصل إلى API/worker**

- **المصدر:** [ISSUES_BACKLOG:413](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:413)؛ [AUDIT_REPORT:830](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:830)
- **النوع وحد الدليل:** Confirmed Issue / High. **Confirmed Issue (rotation capability gap); consequence conditional on key replacement**
- **Severity / Priority / Effort:** High / P1 / M
- **المجال / المسؤول:** Cryptographic lifecycle / Backend / Security
- **السبب الجذري:** API وworker يثبتان currentVersion=1 ومفتاحاً واحداً؛ إمكانات keyring/rotation بالمكتبة غير موصولة.
- **أثر المستخدم/البيانات:** تغيير env key مباشرة يبقي ciphertext معلّمًا v1 ويجعل health/national IDs/TOTP/queued emails القديمة غير قابلة للفك بالمفتاح الجديد؛ إبقاء المفتاح بلا خطة يصعّب التعامل مع compromise.
- **الحل المقترح:** KEYRING متوافق API/worker مع current version configurable ، old versions read-only ، migration worker resumable يغير row ciphertext/AAD بأمان؛ backup keys و rotation runbook.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [app.ts](E:/future-kid-main/future-kid-main/apps/api/src/app.ts:62)، [worker](E:/future-kid-main/future-kid-main/apps/worker/src/main.ts:29)، [cipher](E:/future-kid-main/future-kid-main/packages/db/src/crypto.ts:38).
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** v1 data تُقرأ بعد تفعيل v2 ؛ كل write جديد v2 ؛ batch rotation idempotent وقابل للاستئناف؛ count(v1)=0 ثم retirer v1 بعد queue/backup retention ؛ TOTP/رسائل قديمة لا تنقطع. يتفق ذلك مع [OWASP Key Management](https://cheatsheetseries.owasp.org/cheatsheets/Key_Management_Cheat_Sheet.html).
- **دليل التدقيق الأصلي:** كلاهما `currentVersion:1, keys:{1:keyFromBase64(DATA_ENCRYPTION_KEY)}`؛ لا keyring configuration أو re-encryption job ؛ `needsRotation` غير مستخدم في callers المقروءين.
- **الحالة الحالية للدليل:** Verified locally
- **الملفات الحالية:** [packages/db/src/rotate-encryption.ts](../packages/db/src/rotate-encryption.ts)؛ [packages/db/src/encryption-cli.ts](../packages/db/src/encryption-cli.ts)؛ [apps/api/src/config.ts](../apps/api/src/config.ts)؛ [apps/worker/src/config.ts](../apps/worker/src/config.ts)؛ [apps/api/test/audit-rotation.test.ts](../apps/api/test/audit-rotation.test.ts)؛ [apps/api/test/audit-security-unit.test.ts](../apps/api/test/audit-security-unit.test.ts)
- **التحقق الفعلي:** v2 writes/v1 reads تشمل TOTP والرسائل؛ dry-run لا يكتب؛ دفعات bounded قابلة للاستئناف وإعادة التشغيل مع AAD سليم.
- **الحدود المتبقية:** تدوير أسرار الإنتاج والتخلص من المفاتيح القديمة بعد queue/backup retention يحتاجان تشغيلًا مقصودًا.

## BE-002

**T-BE-002 — handover اليدوي للحساب يحتاج CLI وحالة التسليم مخفية في إعادة الإصدار**

- **المصدر:** [ISSUES_BACKLOG:424](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:424)؛ [AUDIT_REPORT:842](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:842)
- **النوع وحد الدليل:** Confirmed Issue / Medium. **Confirmed Issue (workflow/API feedback gap)**
- **Severity / Priority / Effort:** Medium / P2 / S
- **المجال / المسؤول:** Account onboarding / API / Backend / Security
- **السبب الجذري:** خدمة التسليم تعيد delivery بينما users links response يخفيه؛ fallback اليدوي عبر CLI غير موضح في UI.
- **أثر المستخدم/البيانات:** الإدارة تحتاج تدخل operator للوصول إلى CLI ، والـ reissue screen لا تميز emailed/queued/manual ؛ مستخدم phone-only ليس لديه رحلة مكتملة ذاتيًا من dashboard.
- **الحل المقترح:** أعِد delivery بكل endpoints ؛ handover مع authorization/re-auth/session audit ومرة واحدة أو قناة OTP/رسالة آمنة؛ وضح CLI fallback عندما لا تتوفر قناة، ولا تعرض URLs داخل logs.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [notifier](E:/future-kid-main/future-kid-main/apps/api/src/notify.ts:38)، [no email fallback](E:/future-kid-main/future-kid-main/apps/api/src/notify.ts:92)، [queue fallback](E:/future-kid-main/future-kid-main/apps/api/src/notify.ts:115)، [user links response](E:/future-kid-main/future-kid-main/apps/api/src/modules/users.ts:390).
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** manual result يبين instruction/action قابلة للتنفيذ؛ staff يعرف عدم إرسال بريد؛ إعادة الإصدار لا توحي email sent ؛ token لا يُعرض ل role غير مخول ولا يُنسخ في logs.
- **دليل التدقيق الأصلي:** manual/no-email/queue-failure تُرجع manual بلا handover URL في dashboard ؛ raw token لا يُحفظ خارج الاختبار. `/users/:id/links` يعيد expiresAt فقط رغم أن service يعيد delivery. يوجد CLI صالح `activation-link` و`password-reset-link` في [cli.ts](E:/future-kid-main/future-kid-main/apps/api/src/cli.ts:144)، يعيد إصدار رابط جديد؛ لذلك ليست استحالة تفعيل الحساب.
- **الحالة الحالية للدليل:** Verified locally
- **الملفات الحالية:** [apps/api/src/modules/users.ts](../apps/api/src/modules/users.ts)؛ [apps/api/src/cli.ts](../apps/api/src/cli.ts)؛ [apps/web/src/app/(dashboard)/app/users/[id]/page.tsx](<../apps/web/src/app/(dashboard)/app/users/[id]/page.tsx>)؛ [apps/api/test/users.test.ts](../apps/api/test/users.test.ts)؛ [docs/runbooks/accounts.md](../docs/runbooks/accounts.md)
- **التحقق الفعلي:** manual delivery يظهر الرابط والتعليمات والحالة للحساب المخول؛ API وCLI متاحان دون ادعاء إرسال بريد.
- **الحدود المتبقية:** لا توجد فجوة محلية معروفة في الإصلاح المحدد؛ تنطبق بوابات النشر العامة.

## SEC-002

**T-SEC-002 — سلطة revocation موزعة بين PostgreSQL و Redis دون fallback موثوق**

- **المصدر:** [ISSUES_BACKLOG:435](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:435)؛ [AUDIT_REPORT:854](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:854)
- **النوع وحد الدليل:** Potential Risk / High. **Potential Risk (partial failure/recovery)**
- **Severity / Priority / Effort:** High / P1 / M
- **المجال / المسؤول:** Session lifecycle / Backend / Security
- **السبب الجذري:** إلغاء DB ثم Redis غير ذري وauthenticate يعتمد marker Redis دون تحقق family من DB أو معالجة فقد العلامة.
- **أثر المستخدم/البيانات:** إذا فشل وضع marker بعد DB commit أو فقد Redis marker ثم عاد متاحًا، يمكن JWT قديم لحساب ما زال active العمل حتى انتهاء access TTL (الافتراضي 600 ث) رغم logout/password reset. أثناء outage نفسه الطلبات fail closed ، وهذه نقطة جيدة. Compose AOF يقلل loss risk لكنه لا يجعل commit بين المخزنين atomic.
- **الحل المقترح:** DB-authoritative session version/family validity check أو durable outbox لمؤشرات invalidation مع fallback DB عند الشك؛ تحقق exec result ؛ لا تعتبر missing Redis marker دائمًا دليل valid بعد recovery.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [logout](E:/future-kid-main/future-kid-main/apps/api/src/auth/service.ts:524)، [password change](E:/future-kid-main/future-kid-main/apps/api/src/auth/service.ts:573)، [revocation store](E:/future-kid-main/future-kid-main/apps/api/src/auth/revocation.ts:23)، [request authentication](E:/future-kid-main/future-kid-main/apps/api/src/auth/middleware.ts:58).
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** injected marker-write failure + Redis restart ثم recovery لا يقبل revoked access token ؛ logout/password-reset response يصف النتيجة بدقة؛ لا يعود token للعمل بعد الخدمة. مرجع [OWASP Session Management](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html).
- **دليل التدقيق الأصلي:** DB sessions revoke commits أولًا ثم Redis marker ؛ authenticate checks Redis marker فقط ثم active user context ، ولا يقرأ session family DB. Redis `multi().exec()` results لا تُفحص للأخطاء الفردية.
- **الحالة الحالية للدليل:** Verified locally
- **الملفات الحالية:** [apps/api/src/auth/middleware.ts](../apps/api/src/auth/middleware.ts)؛ [apps/api/src/auth/service.ts](../apps/api/src/auth/service.ts)؛ [apps/api/src/auth/revocation.ts](../apps/api/src/auth/revocation.ts)؛ [apps/api/test/auth.test.ts](../apps/api/test/auth.test.ts)
- **التحقق الفعلي:** PG سلطة session family؛ فقد markers/فشل كتابتها لا يعيد token ملغى، outages fail closed، session مزيفة مرفوضة.
- **الحدود المتبقية:** لا توجد فجوة محلية معروفة في الإصلاح المحدد؛ تنطبق بوابات النشر العامة.

## SEC-003

**T-SEC-003 — contract bearer token في path غير محجوب صراحةً في Sentry**

- **المصدر:** [ISSUES_BACKLOG:446](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:446)؛ [AUDIT_REPORT:866](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:866)
- **النوع وحد الدليل:** Potential Risk / Medium. **Potential Risk (deployment/integration; no telemetry captured)**
- **Severity / Priority / Effort:** Medium / P2 / S
- **المجال / المسؤول:** Sensitive token exposure / Backend / Security
- **السبب الجذري:** beforeSend لا يحجب bearer token داخل URL path في كل request/breadcrumb/span/exception field.
- **أثر المستخدم/البيانات:** عند تفعيل Sentry وتسجيل error متعلق بمسار share contract ، integration قد يلحق URL يحوي bearer link. لا توجد DSN/production telemetry راجَعناها ولا يُعلن أنه تسرب فعلي.
- **الحل المقترح:** scrub event.request.url و breadcrumbs/spans/exception URL strings بنفس helper مع allowlist ؛ synthetic telemetry regression test دون outbound transport.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [contract URL](E:/future-kid-main/future-kid-main/apps/api/src/modules/contracts.ts:160)، [Sentry scrub](E:/future-kid-main/future-kid-main/packages/node/src/sentry.ts:31).
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** synthetic error على contract route ب token وهمي لا يحتوي envelope النهائي على token في أي field ؛ requestId والمسار normalized يبقيان صالحين للتشخيص.
- **دليل التدقيق الأصلي:** public contract URL يحمل raw token في path `/api/public/contracts/:token`. request logger يحجبه عبر `maskUrl`، بينما beforeSend يحذف query_string/cookies/data لكن لا يحجب request.url path ؛ تعطيل `urlQueryParams` لا يعبر عن path token.
- **الحالة الحالية للدليل:** Verified locally
- **الملفات الحالية:** [packages/node/src/url-sanitizer.ts](../packages/node/src/url-sanitizer.ts)؛ [packages/node/src/logger.ts](../packages/node/src/logger.ts)؛ [packages/node/src/sentry.ts](../packages/node/src/sentry.ts)؛ [apps/api/test/audit-security-unit.test.ts](../apps/api/test/audit-security-unit.test.ts)
- **التحقق الفعلي:** token وهمي لا يبقى في URL/events/exceptions/breadcrumbs/spans المتداخلة؛ requestId محفوظ.
- **الحدود المتبقية:** لا توجد فجوة محلية معروفة في الإصلاح المحدد؛ تنطبق بوابات النشر العامة.

## PERF-001

**T-PERF-001 — uploads buffered في RAM دون حد aggregate concurrency**

- **المصدر:** [ISSUES_BACKLOG:457](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:457)؛ [AUDIT_REPORT:878](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:878)
- **النوع وحد الدليل:** Potential Risk / Medium. **Potential Risk (capacity)**
- **Severity / Priority / Effort:** Medium / P2 / M
- **المجال / المسؤول:** Upload performance / Availability / Backend / Security
- **السبب الجذري:** uploads وstorage reads buffered دون ميزانية inflight aggregate؛ backlog تجزئة كلمات المرور غير محدود.
- **أثر المستخدم/البيانات:** 100 uploads عند الحجم الأقصى تحتاج نظريًا≥1.5GiB قبل copies/processing ؛ النتيجة الفعلية تعتمد replica memory/traffic ولم تُقَس. queue stall يضاعف أثر الطلبات المحتجزة.
- **الحل المقترح:** bounded per-actor+replica inflight uploads ، streaming quarantine/direct signed upload عبر bucket محدد مع finalization checks ، max queue depth لل hash jobs مع 503/Retry-After ؛ retain existing MIME/sanitization checks.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [multer](E:/future-kid-main/future-kid-main/apps/api/src/modules/files.ts:30)، [S3 buffering](E:/future-kid-main/future-kid-main/packages/files/src/storage.ts:86)، [password wait queue](E:/future-kid-main/future-kid-main/apps/api/src/auth/password.ts:29).
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** load test آمن على fixture لاحقًا (مثلاً 50 parallel15MiB) لا يتجاوز memory budget المحدد ولا يؤثر p95 read API فوق budget ؛ saturation returns429/503 ؛ orphan quarantine cleanup موثق.
- **دليل التدقيق الأصلي:** كل upload يصل إلى 15MiB داخل memoryStorage ؛ storage.get يعيد كامل Buffer ؛ لا semaphore لل uploads/inflight aggregate bytes. Global IP request rate هو عدد طلبات وليس memory admission control. hash concurrency محدود لكن انتظار hashes array بلا max backlog.
- **الحالة الحالية للدليل:** Implemented / partial acceptance
- **الملفات الحالية:** [apps/api/src/files/admission.ts](../apps/api/src/files/admission.ts)؛ [apps/api/src/modules/files.ts](../apps/api/src/modules/files.ts)؛ [apps/api/src/auth/password.ts](../apps/api/src/auth/password.ts)؛ [apps/api/test/audit-security-unit.test.ts](../apps/api/test/audit-security-unit.test.ts)
- **التحقق الفعلي:** admission قبل multer:4 للعملية/2 للفاعل؛ رفض saturation وتحرير مرة واحدة؛ queue Argon bounded32.
- **الحدود المتبقية:** 60MiB حد source buffers فقط؛ load50×15MiB وRSS/p95 وتنظيف orphan حسب retention لم يتحققا.

## DB-001

**T-DB-001 — اليوم المالي لا يستخدم timezone المؤسسة في جميع المسارات**

- **المصدر:** [ISSUES_BACKLOG:468](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:468)؛ [AUDIT_REPORT:890](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:890)
- **النوع وحد الدليل:** Confirmed Issue / Medium. **Confirmed Issue (inconsistent implementation); runtime effect conditional on DB timezone**
- **Severity / Priority / Effort:** Medium / P2 / S
- **المجال / المسؤول:** Financial dates / Reports / Backend / Security
- **السبب الجذري:** current_date العام مختلط بتاريخ المؤسسة المحلي في views/defaults مقابل aging.
- **أثر المستخدم/البيانات:** إذا DB UTC ، الفترة بين منتصف ليل القاهرة ومنتصف ليل UTC قد تختلف overdue counts/aging وتاريخ expense الافتراضي. في multi-timezone organizations لا يمكن DB global timezone أن يلائم الكل.
- **الحل المقترح:** موحد organization-local calendar date في views/defaults/API ؛ احتفظ timestampsUTC للأحداث مع display المحلي.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [invoice overdue view](E:/future-kid-main/future-kid-main/packages/db/migrations/0005_finance.sql:244)، [org day helper](E:/future-kid-main/future-kid-main/apps/api/src/http/kit.ts:63)، [finance defaults](E:/future-kid-main/future-kid-main/apps/api/src/modules/finance.ts:601).
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** frozen clocks حول Cairo midnight و DST boundaries تعطي نفس overdue state في dashboard/list/aging ؛ expense date=org-local date ؛ مؤسسة ثانية timezone مختلفة تعمل بنفس DB.
- **دليل التدقيق الأصلي:** `invoice_balances.overdue = due_on < current_date`، بينما attendance/report aging يستخدم `(now() AT TIME ZONE organization.timezone)::date`؛ expense/credit note default dates أيضًا current_date. provisioning default Africa/Cairo ؛ لم يُفحص timezone الحي للـ DB.
- **الحالة الحالية للدليل:** Implemented / partial acceptance
- **الملفات الحالية:** [packages/db/migrations/0135_organization_calendar.sql](../packages/db/migrations/0135_organization_calendar.sql)؛ [apps/api/test/audit-rotation.test.ts](../apps/api/test/audit-rotation.test.ts)؛ [apps/api/test/calendar-acceptance.test.ts](../apps/api/test/calendar-acceptance.test.ts)
- **التحقق الفعلي:** 15 اختبار تقويم:10 instants مجمدة عند Cairo midnight شتاءً/صيفًا وحدود DST ×3session timezones؛ نفس instant لمؤسستين Cairo/Kiritimati. API بالساعة الحقيقية: dashboard/list/aging تتفق عبر buckets1/30/31/60/61/90/91 مع استبعاد settled وعزل المؤسسة؛ تاريخ المصروف الافتراضي محلي، والتاريخ الصريح محفوظ.
- **الحدود المتبقية:** تجميد الساعة في كامل API حول منتصف الليل وحدود DST لكل dashboard/list/aging متبقٍ؛ الدالة SQL مجمدة لكن اختبارات المسارات تستخدم now الحقيقي.

## DB-002

**T-DB-002 — runtime app_user مُنح partition DDL عبر SECURITY DEFINER**

- **المصدر:** [ISSUES_BACKLOG:479](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:479)؛ [AUDIT_REPORT:902](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:902)
- **النوع وحد الدليل:** Potential Risk / Medium. **Potential Risk (least privilege; grant confirmed)**
- **Severity / Priority / Effort:** Medium / P2 / S
- **المجال / المسؤول:** DB privilege boundaries / Backend / Security
- **السبب الجذري:** app_user يملك EXECUTE لـ SECURITY DEFINER الخاص بpartition DDL دون allowlist/span كافيين.
- **أثر المستخدم/البيانات:** من يحمل runtime DB credentials لديه indirect DDL وتأثير availability يتجاوز CRUD ؛ ليس exploit HTTP مثبتًا ولا SQLi مثبتًا. طلب from قديم جدًا يوسع loops/DDL.
- **الحل المقترح:** grant فقط dedicated maintenance role/owner ، allowlist four known parent tables ، bounded span/count ، owner-safe search_path كما هو؛ أبقِ runtime DB role بلا DDL.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [partition helper](E:/future-kid-main/future-kid-main/packages/db/migrations/0001_extensions_and_helpers.sql:170)، [grant](E:/future-kid-main/future-kid-main/packages/db/migrations/0001_extensions_and_helpers.sql:222).
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** استدعاء app_user يرجع permission denied ؛ دور الصيانة ينشئ partitions للجداول المعتمدة فقط، ضمن الحد المسموح للفترة؛ المدى التاريخي المفرط مرفوض؛ migrations الحالية تعمل.
- **دليل التدقيق الأصلي:** SECURITY DEFINER function ينشئ partitions لأي passed partitioned table ؛ `app_user` له EXECUTE ، بينما deploy runbook يصف owner-only maintenance. فحص الفترة يقيد `p_to ≤ now+5years` و`to≥from` لكنه لا يقيد lower bound أو span/max number of partitions.
- **الحالة الحالية للدليل:** Verified locally
- **الملفات الحالية:** [packages/db/migrations/0136_partition_maintenance_boundary.sql](../packages/db/migrations/0136_partition_maintenance_boundary.sql)؛ [packages/db/test/search-and-partitions.test.ts](../packages/db/test/search-and-partitions.test.ts)
- **التحقق الفعلي:** runtime ممنوع؛4parents فقط؛ نطاق≤36شهر وحدود-10/+5سنوات؛ owner maintenance/idempotency/migrations ناجحة.
- **الحدود المتبقية:** لا توجد فجوة محلية معروفة في الإصلاح المحدد؛ تنطبق بوابات النشر العامة.

## DX-001

**T-DX-001 — منع الاختبارات من الاتصال بقاعدة غير مخصصة للاختبار**

- **المصدر:** [ISSUES_BACKLOG:490](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:490)؛ [AUDIT_REPORT:914](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:914)
- **النوع وحد الدليل:** Confirmed Issue / High. Confirmed Issue (غياب guard ثابت)؛ فقدان بيانات فعلي لم يُختبر ولم يُلاحظ.
- **Severity / Priority / Effort:** High / P0 / S
- **المجال / المسؤول:** QA / Developer Experience / Data safety / Root / Operations / QA
- **السبب الجذري:** reset/helper/test bootstrap لا تثبت disposable target قبل connect، وبعضها يقبل DATABASE_URL fallback.
- **أثر المستخدم/البيانات:** خطأ إعداد أو تشغيل pnpm test من shell له env مختلفة قد يمحو أو يلوث قاعدة حقيقية. setup الحالي يولد futurekid_test كما يجب، لكنه ليس barrier عند env custom.
- **الحل المقترح:** shared test-target guard قبل إنشاء connection: أسماء قواعد allowlisted _test/_e2e ، رفض DATABASE_URL fallback ، التأكد runtime و migration URL لنفس disposable host/database وال role المتوقع؛ اجعل resetDatabase يتطلب purpose/explicit allowed target للـ test path. CLI local reset يملك آلية منفصلة واضحة لا تُستعمل تلقائياً في tests.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [packages/db/test/global-setup.ts:9–12](E:/future-kid-main/future-kid-main/packages/db/test/global-setup.ts:9)؛ [packages/db/src/migrate.ts:159–167](E:/future-kid-main/future-kid-main/packages/db/src/migrate.ts:159)؛ [apps/api/test/helpers.ts:15–21](E:/future-kid-main/future-kid-main/apps/api/test/helpers.ts:15)؛ [apps/worker/test/worker.test.ts:12](E:/future-kid-main/future-kid-main/apps/worker/test/worker.test.ts:12)؛ [packages/db/src/cli.ts:15–22,49–51](E:/future-kid-main/future-kid-main/packages/db/src/cli.ts:15).
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** مع missing TEST_DATABASE_URL أو URL مستقبلية/production-like يفشل test bootstrap قبل استدعاء pg ؛ مع owner/runtime mismatch يفشل؛ unit regressions تثبت no connect/no DROP ؛ المسارات السليمة تعمل على قاعدة disposable. لا تختبر الرفض بالاتصال بقاعدة إنتاج.
- **دليل التدقيق الأصلي:** global setup يمرر TEST_MIGRATION_DATABASE_URL مباشرة إلى resetDatabase الذي ينفذ DROP SCHEMA public/app CASCADE بلا تحقق اسم القاعدة. API و worker helpers يقبلان DATABASE_URL العادي fallback إذا TEST_DATABASE_URL غائب. CLI يكتفي APP_ENV local/test. بالمقابل e2e-prepare.ts:37–38 يتحقق suffix _e2e ؛ الفجوة ليست افتراضاً عامًا.
- **الحالة الحالية للدليل:** Verified locally
- **الملفات الحالية:** [packages/db/src/test-target.mjs](../packages/db/src/test-target.mjs)؛ [packages/db/test/test-target.test.ts](../packages/db/test/test-target.test.ts)؛ [packages/db/test/global-setup.ts](../packages/db/test/global-setup.ts)؛ [apps/api/test/setup.ts](../apps/api/test/setup.ts)؛ [apps/worker/test/setup.ts](../apps/worker/test/setup.ts)؛ [apps/api/src/e2e-prepare.ts](../apps/api/src/e2e-prepare.ts)
- **التحقق الفعلي:** 17 safety tests؛ exact disposable DBs وأدوار/host/port متطابقة، no-production fallback؛ actual DB check قبلDROP؛ e2e_prepare ناجح.
- **الحدود المتبقية:** لا توجد فجوة محلية معروفة في الإصلاح المحدد؛ تنطبق بوابات النشر العامة.

## SEC-004

**T-SEC-004 — استبعاد البيانات الخاصة وملفات الدخول من Docker build context**

- **المصدر:** [ISSUES_BACKLOG:501](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:501)؛ [AUDIT_REPORT:926](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:926)
- **النوع وحد الدليل:** Potential Risk / High. Confirmed configuration gap; exposure potential. لم يثبت تسريب في runtime image.
- **Severity / Priority / Effort:** High / P1 / S
- **المجال / المسؤول:** Security / Deployment / Root / Operations / QA
- **السبب الجذري:** COPY . . يستقبل build context لا تستبعد .dockerignore منه البيانات المحلية وauth/backups وآثار الاختبارات.
- **أثر المستخدم/البيانات:** build محلي/remote يرسل ملفات خاصة إلى daemon/builder وتدخل cached intermediate layers ؛ gitignore لا يحمي Docker context.
- **الحل المقترح:** استبعاد **/.data ، **/e2e/.auth ، **/test-results ، **/playwright-report ، backups ، **/*.dump ، lighthouse و capture artifacts ؛ يفضل COPY allowlist أو build context مصغر.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [.dockerignore:1–12](E:/future-kid-main/future-kid-main/.dockerignore:1)؛ [infra/docker/web.Dockerfile:11](E:/future-kid-main/future-kid-main/infra/docker/web.Dockerfile:11)؛ [infra/docker/node-service.Dockerfile:16,23](E:/future-kid-main/future-kid-main/infra/docker/node-service.Dockerfile:16)؛ [infra/docker/migrate.Dockerfile:14,20](E:/future-kid-main/future-kid-main/infra/docker/migrate.Dockerfile:14)؛ [.gitignore:67,71,79–80](E:/future-kid-main/future-kid-main/.gitignore:67).
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** ملفات marker وهمية داخل تلك المجلدات لا تدخل context/intermediate/runtime images ؛ source/public/migrations لا تزال تصل ويجتاز Compose smoke.
- **دليل التدقيق الأصلي:** COPY . . مع تجاهل env ولكن بلا **/.data أو e2e/.auth أو backups/*.dump أو test-results. وجود .data و apps/api/.data و apps/web/e2e/.auth و test-results تحقق بالأسماء فقط؛ محتواها لم يُفتح. README/docs يحددان .data لتخزين خاص/activation instructions و.auth ل credentials synthetic.
- **الحالة الحالية للدليل:** Implemented / partial acceptance
- **الملفات الحالية:** [.dockerignore](../.dockerignore)؛ [.github/workflows/ci.yml](../.github/workflows/ci.yml)؛ [infra/docker/context-check.Dockerfile](../infra/docker/context-check.Dockerfile)
- **التحقق الفعلي:** تجاهل private data/auth/results/backups nested؛ CI canary يتحقق من exclusion مع وجود source/public/migrations.
- **الحدود المتبقية:** Docker غير مثبت محليًا؛ canary image/Compose smoke لم ينفذا هنا.

## QA-003

**T-QA-003 — نجاح صفحات عامة لا يثبت جودة الشاشات الحساسة**

- **المصدر:** [ISSUES_BACKLOG:512](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:512)؛ [AUDIT_REPORT:938](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:938)
- **النوع وحد الدليل:** Confirmed Issue / Medium. Confirmed test-scope gap ؛ جودة السيناريوهات غير المختبرة ليست فاشلة بالافتراض.
- **Severity / Priority / Effort:** Medium / P2 / M
- **المجال / المسؤول:** QA / Accessibility / Responsive / Performance / Root / Operations / QA
- **السبب الجذري:** النطاق الآلي يركز public/desktop ومحرك واحد ولا يغطي الأدوار الحساسة والحوارات وفشل النماذج.
- **أثر المستخدم/البيانات:** regressions في keyboard/focus/modal/error announcement/finance forms/Safari أو performance signed-in قد تمر CI.
- **الحل المقترح:** role fixtures production build لشاشات student wizard/attendance/finance/payroll و portal child ؛ axe automated + keyboard focus/Tab/Escape وال screen-reader manual ؛ mobile/tablet matrix (320/390/768/1280)، WebKit للمسارات الرئيسية؛ signed-in Lighthouse أو synthetic traces ببيانات وهمية.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [apps/web/lighthouserc.cjs:10–35](E:/future-kid-main/future-kid-main/apps/web/lighthouserc.cjs:10)؛ [apps/web/playwright.config.ts:30–40](E:/future-kid-main/future-kid-main/apps/web/playwright.config.ts:30)؛ [apps/web/e2e/mobile.spec.ts:4–39](E:/future-kid-main/future-kid-main/apps/web/e2e/mobile.spec.ts:4)؛ [apps/web/e2e/site.spec.ts:3–19](E:/future-kid-main/future-kid-main/apps/web/e2e/site.spec.ts:3).
- **التبعيات المصدرية:** T-DX-001
- **التحقق المطلوب / معيار القبول:** صفر serious/critical axe violations على المسارات المحددة؛ كل modal keyboard reachable/trap/return focus ؛ form errors announced ؛ لا overflow عند عروض matrix ؛ critical journey يعمل Chromium و WebKit. لا تعد ذلك شهادة WCAG كاملة.
- **دليل التدقيق الأصلي:** Lighthouse desktop واحد ل public/login ؛ browser engine واحد؛ mobile smoke محدود. اختبار اسمه accessible لا يقيس سوى lang/dir/H1/nav/no pageerror.
- **الحالة الحالية للدليل:** Implemented / partial acceptance
- **الملفات الحالية:** [apps/web/e2e/audit-regressions.spec.ts](../apps/web/e2e/audit-regressions.spec.ts)؛ [apps/web/playwright.config.ts](../apps/web/playwright.config.ts)؛ [.github/workflows/ci.yml](../.github/workflows/ci.yml)؛ [apps/web/e2e/admin.spec.ts](../apps/web/e2e/admin.spec.ts)
- **التحقق الفعلي:** 45 browser tests ناجحة:34desktop/3mobile/8WebKit؛ axe للحضور/المالية/الأسرة/التقرير/التقييم؛ widths320–1280؛ Back/Forward وأخطاء القراءة والتعافي و422 وCancel وتبديل الفرع وتقرير الحضور305.
- **الحدود المتبقية:** اختبارات يدوية لجميع dialogs والمظهر الداكن وقارئ الشاشة وباقي staff templates متبقية؛ لا شهادة WCAG.

## QA-004

**T-QA-004 — لا توجد Coverage نسبة مقاسة أو اختبارات UI component مستقلة**

- **المصدر:** [ISSUES_BACKLOG:523](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:523)؛ [AUDIT_REPORT:950](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:950)
- **النوع وحد الدليل:** Confirmed Issue / Medium. Confirmed coverage measurement gap ؛ الاختبارات الموجودة ليست غائبة.
- **Severity / Priority / Effort:** Medium / P2 / M
- **المجال / المسؤول:** QA / Maintainability / Root / Operations / QA
- **السبب الجذري:** غياب provider/report/threshold فعلي لتغطية الفروع وغياب اختبارات behavior منفصلة للنماذج الحرجة.
- **أثر المستخدم/البيانات:** عدد الاختبارات الكبير لا يبين branch gaps أو تغطية money/session/retry ؛ form logic أصعب في regression isolation.
- **الحل المقترح:** baseline V8 coverage لـ logic القابلة للعزل، branch metrics للمكونات الحرجة API auth/finance/files/shared ؛ اختبارات behavior صغيرة لل forms/hooks ذات bugs فعلية. لا تكتب اختبارات تعكس implementation ولا تستخدم 95% arbitrary whole-repo.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [apps/api/vitest.config.ts:3–8](E:/future-kid-main/future-kid-main/apps/api/vitest.config.ts:3)؛ [packages/db/vitest.config.ts:3–12](E:/future-kid-main/future-kid-main/packages/db/vitest.config.ts:3)؛ [apps/web/package.json:6–15](E:/future-kid-main/future-kid-main/apps/web/package.json:6)؛ [.github/workflows/ci.yml:66](E:/future-kid-main/future-kid-main/.github/workflows/ci.yml:66).
- **التبعيات المصدرية:** T-DX-001
- **التحقق المطلوب / معيار القبول:** تقرير branch/line/function by package محفوظ CI ، threshold يحدد بعد baseline لمنع decline ، سيناريوهات boundary/retry/concurrency/errors واضحة. لا نحول functional completion إلى coverage.
- **دليل التدقيق الأصلي:** إعدادات الاختبار والمصادر المرتبطة في Location هي دليل هذه الفجوة؛ لم يثبت أثر تشغيلي إضافي.
- **الحالة الحالية للدليل:** Implemented / partial acceptance
- **الملفات الحالية:** [tools/qa/coverage.mjs](../tools/qa/coverage.mjs)؛ [tools/qa/coverage-options.mjs](../tools/qa/coverage-options.mjs)؛ [docs/audit-coverage-baseline.json](../docs/audit-coverage-baseline.json)؛ [.github/workflows/ci.yml](../.github/workflows/ci.yml)
- **التحقق الفعلي:** V8 line/branch/function/statement لـ5packages، baseline مقاس وحد عدم انخفاض0.1؛ error/retry/concurrency tests وUI browser.
- **الحدود المتبقية:** لم تضاف React component unit coverage مستقلة؛ FE/browser coverage لا يحول إلى نسبة V8 عامة.

## OPS-005

**T-OPS-005 — Production readiness غير مثبتة لخدمات المزود والتعافي والحمل**

- **المصدر:** [ISSUES_BACKLOG:534](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:534)؛ [AUDIT_REPORT:962](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:962)
- **النوع وحد الدليل:** Potential Risk / High. Potential Risk / release gate (ليس absent architecture أو bug مؤكد).
- **Severity / Priority / Effort:** High / P1 / M
- **المجال / المسؤول:** Deployment / Operations / Scalability / Root / Operations / QA
- **السبب الجذري:** أدلة staging والمزود الحقيقي والاستعادة والحمل والتنبيهات غير مقدمة؛ health/Compose محلي لا يغطيها.
- **أثر المستخدم/البيانات:** التطبيق المحلي العامل يمكن أن يفشل في استرجاع الصور أو account delivery/restore في production. دعم مليون سجل أو 100k users غير مثبت بال design فقط.
- **الحل المقترح:** staging release evidence commit/image revision ، real HTTPS/private durable bucket/SMTP أو verified operator delivery ، complete DB+bucket+key restore drill ، SLO/RTO/RPO وال alert ownership ، workload load plan حسب active concurrency لا user count وحده.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [docs/completion-report.md:134–142](E:/future-kid-main/future-kid-main/docs/completion-report.md:134)؛ `docker-compose.yml:18–23,93–95`؛ [docs/runbooks/deploy.md:31–43,102–105,128–155](E:/future-kid-main/future-kid-main/docs/runbooks/deploy.md:31).
- **التبعيات المصدرية:** T-SEC-001 ، T-SEC-004
- **التحقق المطلوب / معيار القبول:** failed queues/5xx/dependency alarms تصل operator ، signed private links تعمل/revoke ، SMTP أو manual recovery demonstrable ، restore drill يعيد encryption/TOTP/statement/sample bucket ، p95/errors/resources measured at agreed concurrent workload. لا نطالب نشر/تغيير configs خلال AUDIT MODE.
- **دليل التدقيق الأصلي:** default S3 stand-in وقيم local ، manual email defaults ، docs تقول Docker غير متاح لل run التاريخي وخدمات SMTP/HTTPS/bucket provider لم تُختبر؛ CI smoke موجود لكنه لا يثبت configuration staging الحالي.
- **الحالة الحالية للدليل:** Deferred
- **الملفات الحالية:** [docs/runbooks/audit-release-gates.md](../docs/runbooks/audit-release-gates.md)؛ [docs/runbooks/deploy.md](../docs/runbooks/deploy.md)
- **التحقق الفعلي:** بوابات provider/recovery/restore/load/security موثقة؛ الخدمات المحلية والmanual workflow اختبرت.
- **الحدود المتبقية:** SMTP/TLS/private bucket/alert delivery وrestore drill وحمل الإنتاج تتطلب بيئة المزود الفعلية. لا نشر في هذه الجولة.

## DX-006

**T-DX-006 — تعليق Workspace من خطة migration ملغاة**

- **المصدر:** [ISSUES_BACKLOG:545](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:545)؛ [AUDIT_REPORT:974](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:974)
- **النوع وحد الدليل:** Confirmed Issue / Low.
- **Severity / Priority / Effort:** Low / P3 / XS
- **المجال / المسؤول:** Documentation / DX / Root / Operations / QA
- **السبب الجذري:** تعليق workspace يصف cut-over ملغى ويتعارض مع ADR-020 الذي يبدأ المنصة الجديدة مستقلة.
- **أثر المستخدم/البيانات:** مطور جديد قد يختار pipeline/data migration غير مطلوب.
- **الحل المقترح:** صحح التعليق وأضف legacy README banner/direct path guidance.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [pnpm-workspace.yaml:5](E:/future-kid-main/future-kid-main/pnpm-workspace.yaml:5) مقابل [README.md:19–23](E:/future-kid-main/future-kid-main/README.md:19) و[docs/DECISIONS.md:124–140](E:/future-kid-main/future-kid-main/docs/DECISIONS.md:124).
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** جميع run commands تطابق actual directory و ADR-020 بلا cut-over claim obsolete.
- **دليل التدقيق الأصلي:** until cut-over Phase 7 يوحي بخطة migration قديمة؛ القرار الحالي starts fresh ولا يغير Mongo.
- **الحالة الحالية للدليل:** Verified locally
- **الملفات الحالية:** [pnpm-workspace.yaml](../pnpm-workspace.yaml)؛ [README.md](../README.md)؛ [website/README.md](../website/README.md)؛ [backend/README.md](../backend/README.md)؛ [dashboard/README.md](../dashboard/README.md)
- **التحقق الفعلي:** تعليق workspace وrun commands متفقان مع ADR020 والمنصة الجديدة المستقلة؛ build/typecheck/lint الحالي منفصل.
- **الحدود المتبقية:** لا توجد فجوة محلية معروفة في الإصلاح المحدد؛ تنطبق بوابات النشر العامة.

## UX-005

**T-UX-005 — توجيه تنبيهات اللوحة إلى السجلات المطلوبة مباشرة**

- **المصدر:** [ISSUES_BACKLOG:556](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:556)؛ [AUDIT_REPORT:986](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:986)
- **النوع وحد الدليل:** Recommendation / Medium. Recommendation
- **Severity / Priority / Effort:** Medium / P2 / S
- **المجال / المسؤول:** Dashboard navigation / Frontend
- **السبب الجذري:** تنبيه التأخر يفتح /app/finance وtab الافتراضي summary، دون مرشحات موجهة.
- **أثر المستخدم/البيانات:** الوصول من التنبيه للفواتير المتأخرة يحتاج رابط التنبيه ثم اختيار التبويب ثم الفلتر، بدلاً من تعامل واحد.
- **الحل المقترح:** استعمل /app/finance?tab=invoices&status=overdue ، واجعل تبويب المرتبات وشهره مطابقين للتنبيه؛ أعد قراءة params في الصفحة.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [apps/web/src/app/(dashboard)/app/page.tsx](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/page.tsx:46>)؛ [apps/web/src/app/(dashboard)/app/finance/page.tsx](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/finance/page.tsx:63>)
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** ضغط تنبيه التأخر يعرض تبويب الفواتير مع status=overdue في نقرة واحدة؛ Refresh و Back يحافظان على الحالة.
- **دليل التدقيق الأصلي:** ALERT_HREF ينقل إلى /app/finance فقط و FinancePage يبدأ tab=summary. هذه قراءة تدفق واجهة؛ ليست قياس تجربة مستخدم لمجموعة أشخاص.
- **الحالة الحالية للدليل:** Implemented / partial acceptance
- **الملفات الحالية:** [apps/web/src/app/(dashboard)/app/page.tsx](<../apps/web/src/app/(dashboard)/app/page.tsx>)؛ [apps/web/src/lib/list-context.ts](../apps/web/src/lib/list-context.ts)
- **التحقق الفعلي:** تنبيهات المالية والرواتب تفتح tab/status مخصصين؛ history/filter logic اختبر مع search return.
- **الحدود المتبقية:** قبول overdue link ثم Refresh/Back لم ينفذ كسيناريو مستقل.

## ARC-001

**T-ARC-001 — استخراج منطق المجالات ومفاتيح query من الملفات الكبيرة تدريجياً**

- **المصدر:** [ISSUES_BACKLOG:567](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:567)؛ [AUDIT_REPORT:998](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:998)
- **النوع وحد الدليل:** Recommendation / Medium. Recommendation
- **Severity / Priority / Effort:** Medium / P2 / L
- **المجال / المسؤول:** Architecture / maintainability / Root / Operations / QA
- **السبب الجذري:** تكرار قواعد command/query/form/cache في routers وصفحات كبيرة؛ توصية فصل تدريجي وليست حاجة إعادة بناء.
- **أثر المستخدم/البيانات:** يصبح تغيير قاعدة حفظ واحدة محتاجاً لتعديل عدة نقاط، وتزيد احتمالات نسيان invariant أو invalidate.
- **الحل المقترح:** ابدأ finance command services و queries مستقلة مع router thin ، ثم typed endpoint/query-key registry و form adapters ؛ حافظ على withTenant والحدود والصلاحيات.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [apps/api/src/modules/finance.ts](E:/future-kid-main/future-kid-main/apps/api/src/modules/finance.ts:177)؛ [apps/api/src/modules/students.ts](E:/future-kid-main/future-kid-main/apps/api/src/modules/students.ts:101)؛ [apps/web/src/app/(dashboard)/app/students/new/page.tsx](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/students/new/page.tsx:1>)
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** نقل مجال واحد مع بقاء HTTP contract و RLS/audit كما هما؛ تمر regression tests الحرجة ولا توجد نسخ متكررة من قاعدة idempotency أو money error mapping.
- **دليل التدقيق الأصلي:** الملفات متعددة مئات الأسطر؛ الاختلافات المثبتة في error mapping و cache invalidation والنجاح الجزئي توضح أثر التكرار. عدد الأسطر وحده ليس عيباً.
- **الحالة الحالية للدليل:** Implemented / partial acceptance
- **الملفات الحالية:** [apps/api/src/http/idempotency.ts](../apps/api/src/http/idempotency.ts)؛ [apps/web/src/lib/hooks.ts](../apps/web/src/lib/hooks.ts)؛ [apps/web/src/lib/list-context.ts](../apps/web/src/lib/list-context.ts)
- **التحقق الفعلي:** استخراج idempotency وreadAllPages وسياق القوائم يقلل تكرار القواعد؛ financial/RLS tests ناجحة.
- **الحدود المتبقية:** تفكيك finance/payroll/LMS والquery key factories بالكامل متبقٍ؛ الإصلاح لم يصبح إعادة بناء واسعة.

## PERF-003

**T-PERF-003 — عزل Session و React Query عن الصفحات العامة عند إثبات كلفة الإنتاج**

- **المصدر:** [ISSUES_BACKLOG:578](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:578)؛ [AUDIT_REPORT:1010](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:1010)
- **النوع وحد الدليل:** Recommendation / Low. Recommendation
- **Severity / Priority / Effort:** Low / P3 / M
- **المجال / المسؤول:** Public performance / Root / Operations / QA
- **السبب الجذري:** Providers وsession refresh يركبان في layout عام؛ كلفة production لم تقس لإثبات ضرورة الفصل.
- **أثر المستخدم/البيانات:** تكلفة طلب و JavaScript لكل زيارة؛ حجم 1.197MB المقاس كان من dev وفيه next-devtools ولا يمثل production bundle.
- **الحل المقترح:** قِس production first ؛ افصل query/session providers إلى account/dashboard/portal وحافظ على طريقة دخول مشتركة و nonce CSP ؛ لا تغيّر سياسة CSP لتسريع غير مقاس.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [apps/web/src/app/layout.tsx](E:/future-kid-main/future-kid-main/apps/web/src/app/layout.tsx:43)؛ [apps/web/src/app/providers.tsx](E:/future-kid-main/future-kid-main/apps/web/src/app/providers.tsx:1)؛ [apps/web/src/lib/session.tsx](E:/future-kid-main/future-kid-main/apps/web/src/lib/session.tsx:113)
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** المحتوى العام يعرض كما هو، ولا يرسل refresh إذا لم يحتج session ؛ دخول الموظفين وتجديد الجلسة لا يتغيران؛ يوضح bundle trace المكسب الحقيقي.
- **دليل التدقيق الأصلي:** فحص القراءة حظر 25 POST /api/auth/refresh في 25 تنقلاً عاماً. بلا cookie ، السيرفر مصمم ليجيب 204 ؛ لم يكن هذا فشلاً في الأمان أو حساباً جديداً.
- **الحالة الحالية للدليل:** Deferred
- **الملفات الحالية:** [docs/audit-implementation-plan.md](../docs/audit-implementation-plan.md)
- **التحقق الفعلي:** لم يعزل providers العام قبل قياس إنتاج يثبت الكلفة؛ الحفاظ على session renewal الحالي.
- **الحدود المتبقية:** bundle/refresh trace مطلوب قبل قرار الفصل؛ Lighthouse لا يثبت مكسب عزل providers.

## SEO-002

**T-SEO-002 — إضافة structured data وصورة مشاركة معتمدة للموقع العام**

- **المصدر:** [ISSUES_BACKLOG:589](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:589)؛ [AUDIT_REPORT:1022](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:1022)
- **النوع وحد الدليل:** Recommendation / Low. Recommendation
- **Severity / Priority / Effort:** Low / P3 / S
- **المجال / المسؤول:** Public SEO / Frontend
- **السبب الجذري:** النسخة الحالية تحتوي metadata أساسية دون JSON-LD أو صورة مشاركة مخصصة معتمدة.
- **أثر المستخدم/البيانات:** معلومات المؤسسة ومظهر معاينة مشاركة الروابط أقل اكتمالاً، دون أن يمنع ذلك فهرسة الصفحات.
- **الحل المقترح:** EducationalOrganization/LocalBusiness بالبيانات العامة المعتمدة فقط، OG/Twitter image بأبعاد مناسبة، article date/author عند وجودهما. لا تضع بيانات أطفال ولا invent awards/reviews.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [apps/web/src/app/(site)/page.tsx](<E:/future-kid-main/future-kid-main/apps/web/src/app/(site)/page.tsx:5>)؛ [apps/web/src/app/(site)/[...segments]/page.tsx](<E:/future-kid-main/future-kid-main/apps/web/src/app/(site)/[...segments]/page.tsx:1>)
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** Structured-data validator بلا أخطاء؛ مشاركة العربية والإنجليزية تعرض عنواناً ووصفاً وصورة صحيحة؛ لا يوجد JSON-LD داخل /app أو /portal.
- **دليل التدقيق الأصلي:** مراجعة generateMetadata والمكونات الحالية؛ مكتبة schema في website القديمة لا تُستخدم في apps/web.
- **الحالة الحالية للدليل:** Implemented / partial acceptance
- **الملفات الحالية:** [apps/web/src/app/(site)/layout.tsx](<../apps/web/src/app/(site)/layout.tsx>)؛ [apps/web/src/app/(site)/opengraph-image.tsx](<../apps/web/src/app/(site)/opengraph-image.tsx>)
- **التحقق الفعلي:** JSON-LD عام مع nonce/escaping وصورة1200×630؛ production build ناجح؛ لا وضعها في staff/portal.
- **الحدود المتبقية:** Structured-data validator خارجي ومعاينة مشاركة AR/EN في منصة فعلية لم ينفذا.

## OPS-001

**T-OPS-001 — إثبات صيانة partitions و retention وتنظيف الملفات اليتيمة**

- **المصدر:** [ISSUES_BACKLOG:600](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:600)؛ [AUDIT_REPORT:1034](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:1034)
- **النوع وحد الدليل:** Potential Risk / Medium. Potential Risk
- **Severity / Priority / Effort:** Medium / P2 / M
- **المجال / المسؤول:** Operations / privacy lifecycle / Root / Operations / QA
- **السبب الجذري:** metadata soft-delete وصيانة موثقة دون إثبات scheduler/retention/sweeper للobjects والسجلات اليتيمة.
- **أثر المستخدم/البيانات:** نمو تخزين وسجلات auth/default partitions وتأخر التخلص من بيانات لم تعد مطلوبة؛ الأثر يحتاج قياس البيئة والسياسة.
- **الحل المقترح:** حدد retention مع المؤسسة، ثم lifecycle و sweeper system-scoped محدود مع dry-run و audit واستثناء legal hold ، وجدولة maintenance ومراقبة default partitions.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [apps/api/src/modules/files.ts](E:/future-kid-main/future-kid-main/apps/api/src/modules/files.ts:237)؛ [packages/db/src/cli.ts](E:/future-kid-main/future-kid-main/packages/db/src/cli.ts:1)؛ [docs/runbooks/database.md](E:/future-kid-main/future-kid-main/docs/runbooks/database.md:1)
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** dry-run يعرض counts بلا معلومات شخصية؛ fixtures expired/orphan فقط تحذف بعد window المعتمد؛ الملفات المرتبطة والـ ledger تبقى؛ partition job monitoring موثق.
- **دليل التدقيق الأصلي:** ملف delete يكتب deleted_at ولا يحذف object ؛ وجود runbook و CLI لا يثبت جدولة منفذة. سياسة قانونية أو retention المؤسسة لم تُفترض.
- **الحالة الحالية للدليل:** Implemented / partial acceptance
- **الملفات الحالية:** [packages/db/src/maintenance-status.ts](../packages/db/src/maintenance-status.ts)؛ [packages/db/src/maintenance-cli.ts](../packages/db/src/maintenance-cli.ts)؛ [packages/db/test/maintenance-status.test.ts](../packages/db/test/maintenance-status.test.ts)؛ [docs/runbooks/audit-release-gates.md](../docs/runbooks/audit-release-gates.md)
- **التحقق الفعلي:** dry-run counts فقط دون PII/deletion؛ default partition/retention/scan/session counts واختبارDB ناجح؛ دور الصيانة bounded.
- **الحدود المتبقية:** جدولة production مع تنبيهات وسياسة المؤسسة للنوافذ والحذف/أيتام الملفات مطلوبة قبل تشغيل deletion.

## LEG-001

**T-LEG-001 — عزل النسخة القديمة وعدم نشرها بحدود أمان المنصة الحالية**

- **المصدر:** [ISSUES_BACKLOG:611](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:611)؛ [AUDIT_REPORT:1046](E:/future-kid-main/future-kid-main/docs/audit-input/AUDIT_REPORT.md:1046)
- **النوع وحد الدليل:** Potential Risk / High. Potential Risk
- **Severity / Priority / Effort:** High / P3 / M
- **المجال / المسؤول:** Legacy only / deployment / Root / Operations / QA
- **السبب الجذري:** وجود Vite/MongoDB تاريخي بحدود جلسة/ملفات مختلفة قد يوهم أنه مشمول بضمانات apps/packages.
- **أثر المستخدم/البيانات:** إعادة تشغيل النسخة التاريخية كإنتاج قد تعيد مخاطر عالجتها المنصة الجديدة. P3 للتوثيق/العزل إذا مؤرشفة؛ تعامل معها P1 قبل أي نشر legacy.
- **الحل المقترح:** ضع banner legacy-only وحدود pipeline واضحة؛ أبقِ النسخة مؤرشفة أو راجع auth/files/logging بشكل مستقل إذا احتاجت المؤسسة صيانتها.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [dashboard/src/lib/token-storage.ts](E:/future-kid-main/future-kid-main/dashboard/src/lib/token-storage.ts:1)؛ [backend/src/modules/uploads/upload.routes.ts](E:/future-kid-main/future-kid-main/backend/src/modules/uploads/upload.routes.ts:155)؛ [backend/src/app.ts](E:/future-kid-main/future-kid-main/backend/src/app.ts:102)
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** default build/deploy لا يشغل legacy ؛ وثائق التشغيل تفرق قواعد وبيانات كل منصة؛ إن نُشرت، تعاد اختبارات ملكية الملفات والجلسات منفصلة.
- **دليل التدقيق الأصلي:** tokens في localStorage ، serveUpload يتطلب authentication دون فحص ownership/branch مماثل للمنصة الحالية، و middleware legacy قد يرجع passthrough. لم تُفحص خدمة legacy منشورة ولم يُثبت إفشاء ملف.
- **الحالة الحالية للدليل:** Implemented / partial acceptance
- **الملفات الحالية:** [package.json](../package.json)؛ [pnpm-workspace.yaml](../pnpm-workspace.yaml)؛ [website/README.md](../website/README.md)؛ [backend/README.md](../backend/README.md)؛ [dashboard/README.md](../dashboard/README.md)
- **التحقق الفعلي:** default pipeline للمنصة الحالية فقط؛ legacy commands صريحة وقواعد Mongo مستقلة وفقADR020.
- **الحدود المتبقية:** لم يدقق نشر legacy قائم أو يصلح ملكية ملفاته وجلساته؛ لا يحمل ضمان المنصة الحالية.

## PROD-001

**T-PROD-001 — سجل check-in/check-out وتسليم الطفل لمستلم مخول**

- **المصدر:** [ISSUES_BACKLOG:625](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:625)؛ AUDIT_REPORT §§25–27؛ ROADMAP Phase 5
- **النوع وحد الدليل:** Recommendation ؛ ميزة جديدة لا bug.
- **Severity / Priority / Effort:** Severity غير مصنف كعيب / P2 / L
- **المجال / المسؤول:** Product / institutional policy / new workflow / Deferred product / policy
- **السبب الجذري:** attendance status وقائمة مفوضين لا يمثلان أحداث التسليم ووقت وهوية المستلم؛ قرار إجراءات المؤسسة أولاً.
- **أثر المستخدم/البيانات:** حالة حاضر/غائب لا تثبت وقت التسليم أو هوية المستلم؛ تضيف قيمة حين تتبنى المؤسسة التسليم الرقمي.
- **الحل المقترح:** أضف أحداثاً مؤرخة واستلاماً مخولاً ومراجعة استثناء وقناة عرض للأهل، بعد تحديد سياسة المؤسسة.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [apps/api/src/modules/attendance.ts](E:/future-kid-main/future-kid-main/apps/api/src/modules/attendance.ts)؛ [apps/api/src/modules/students.ts](E:/future-kid-main/future-kid-main/apps/api/src/modules/students.ts)؛ [apps/web/src/app/(dashboard)/app/attendance/page.tsx](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/attendance/page.tsx>)
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي. سياسة المؤسسة للاستلام والتفويض قبل التنفيذ.
- **التحقق المطلوب / معيار القبول:** لا يقبل حدث الاستلام شخصاً خارج authorization الفعال؛ نفس event key لا يكرر الحدث؛ الأب يرى أطفاله فقط؛ يظهر الوقت والفاعل والتدقيق؛ لا تغيّر السجلات الصحية تلقائياً.
- **دليل التدقيق الأصلي:** Recommendation في المصدر، وليست bug مثبتة أو وظيفة موجودة. أهداف الملفات أدلة نطاق مقترح؛ يجب فحص وجودها وموقع المنطق الحالي قبل التصميم.
- **الحالة الحالية للدليل:** Deferred
- **الملفات الحالية:** [docs/audit-implementation-plan.md](../docs/audit-implementation-plan.md)؛ [docs/audit-input/ROADMAP.md](../docs/audit-input/ROADMAP.md)
- **التحقق الفعلي:** توصية منتج مستقلة؛ لم تضف وظيفة أو نجاحًا مصطنعًا.
- **الحدود المتبقية:** تحتاج تعريف المنتج والخصوصية والصلاحيات وعقودًا ومعايير قبول؛ finance family يبقى حسب سياسة payer وAI دون نشر تلقائي.

## PROD-002

**T-PROD-002 — تواصل scoped بين الأسرة والموظفين وتنبيهات قابلة للضبط**

- **المصدر:** [ISSUES_BACKLOG:635](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:635)؛ AUDIT_REPORT §§25–27؛ ROADMAP Phase 5
- **النوع وحد الدليل:** Recommendation ؛ ميزة جديدة لا bug.
- **Severity / Priority / Effort:** Severity غير مصنف كعيب / P2 / L
- **المجال / المسؤول:** Product / institutional policy / new workflow / Deferred product / policy
- **السبب الجذري:** البوابة للقراءة وتنبيهات الإدارة وبريد الحسابات لا توفر inbox للطفل/read-state/delivery workflow.
- **أثر المستخدم/البيانات:** البوابة تعرض معلومات ولا تستبدل المتابعة الخارجية؛ تنبيه درس/موعد أو رد موثق يقلل اتصالات الإدارة.
- **الحل المقترح:** conversation per child/recipient مع class/guardian permissions ، inbox/read-state ، تسليم retryable وتفضيلات ومراجعة staff.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [apps/api/src/modules/portal.ts](E:/future-kid-main/future-kid-main/apps/api/src/modules/portal.ts)؛ [apps/worker/src/notifications.ts](E:/future-kid-main/future-kid-main/apps/worker/src/notifications.ts)؛ [packages/shared/src/queues.ts](E:/future-kid-main/future-kid-main/packages/shared/src/queues.ts)
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** ولي أمر الأسرة الأخرى لا يقرأ أو يرد؛ teacher خارج class يرفض؛ notifications retry دون duplicate ؛ حالة queued/delivered/failed واضحة؛ اشتراك الرسائل اختياري بحسب policy.
- **دليل التدقيق الأصلي:** Recommendation في المصدر، وليست bug مثبتة أو وظيفة موجودة. أهداف الملفات أدلة نطاق مقترح؛ يجب فحص وجودها وموقع المنطق الحالي قبل التصميم.
- **الحالة الحالية للدليل:** Deferred
- **الملفات الحالية:** [docs/audit-implementation-plan.md](../docs/audit-implementation-plan.md)؛ [docs/audit-input/ROADMAP.md](../docs/audit-input/ROADMAP.md)
- **التحقق الفعلي:** توصية منتج مستقلة؛ لم تضف وظيفة أو نجاحًا مصطنعًا.
- **الحدود المتبقية:** تحتاج تعريف المنتج والخصوصية والصلاحيات وعقودًا ومعايير قبول؛ finance family يبقى حسب سياسة payer وAI دون نشر تلقائي.

## PROD-003

**T-PROD-003 — يوميات رعاية وتعلم مرتبطة بملاحظات فعلية**

- **المصدر:** [ISSUES_BACKLOG:645](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:645)؛ AUDIT_REPORT §§25–27؛ ROADMAP Phase 5
- **النوع وحد الدليل:** Recommendation ؛ ميزة جديدة لا bug.
- **Severity / Priority / Effort:** Severity غير مصنف كعيب / P2 / L
- **المجال / المسؤول:** Product / institutional policy / new workflow / Deferred product / policy
- **السبب الجذري:** التقييم الشهري والسلوك لا يقدمان يوميات تعلم ورعاية ومراجعة ونشر وموافقة وسائط.
- **أثر المستخدم/البيانات:** التقييم الشهري وحده لا يعطي الأسرة سياق يوم الطفل أو المعلمة أدلة تطور.
- **الحل المقترح:** daily observation مع learning areas/next step ، draft/review/publish وحقول رعاية تناسب العمر والبرنامج، media consent منفصل.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [apps/api/src/modules/evaluations.ts](E:/future-kid-main/future-kid-main/apps/api/src/modules/evaluations.ts)؛ [apps/api/src/modules/behavior.ts](E:/future-kid-main/future-kid-main/apps/api/src/modules/behavior.ts)؛ [apps/web/src/app/(portal)/portal/children/[id]/page.tsx](<E:/future-kid-main/future-kid-main/apps/web/src/app/(portal)/portal/children/[id]/page.tsx>)
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** كل ملخص يحيل إلى entry منشور؛ رفض نشر media بلا consent ؛ tenant/class isolation مثبت؛ الأهل لا يرون draft أو health/identity ؛ يمكن للمعلمة تسجيل observation دون أكثر من شاشة واحدة.
- **دليل التدقيق الأصلي:** Recommendation في المصدر، وليست bug مثبتة أو وظيفة موجودة. أهداف الملفات أدلة نطاق مقترح؛ يجب فحص وجودها وموقع المنطق الحالي قبل التصميم.
- **الحالة الحالية للدليل:** Deferred
- **الملفات الحالية:** [docs/audit-implementation-plan.md](../docs/audit-implementation-plan.md)؛ [docs/audit-input/ROADMAP.md](../docs/audit-input/ROADMAP.md)
- **التحقق الفعلي:** توصية منتج مستقلة؛ لم تضف وظيفة أو نجاحًا مصطنعًا.
- **الحدود المتبقية:** تحتاج تعريف المنتج والخصوصية والصلاحيات وعقودًا ومعايير قبول؛ finance family يبقى حسب سياسة payer وAI دون نشر تلقائي.

## PROD-004

**T-PROD-004 — كشف رسوم اختياري للأهل وفق payer permissions**

- **المصدر:** [ISSUES_BACKLOG:655](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:655)؛ AUDIT_REPORT §§25–27؛ ROADMAP Phase 5
- **النوع وحد الدليل:** Recommendation ؛ ميزة جديدة لا bug.
- **Severity / Priority / Effort:** Severity غير مصنف كعيب / P2 / M
- **المجال / المسؤول:** Product / institutional policy / new workflow / Deferred product / policy
- **السبب الجذري:** عدم عرض الرسوم قرار ADR-038 مقصود؛ توسيع الوصول يحتاج payer entitlement وقرار منتج جديد.
- **أثر المستخدم/البيانات:** فجوة مقارنة منتجات وليست bug ؛ ADR-038 يخفي الرسوم افتراضياً لحماية الأسرة.
- **الحل المقترح:** افصل financial payer entitlement عن guardian link ، feature switch default off و read-only endpoint قبل الدفع الإلكتروني.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [apps/api/src/modules/finance.ts](E:/future-kid-main/future-kid-main/apps/api/src/modules/finance.ts)؛ [apps/api/src/modules/portal.ts](E:/future-kid-main/future-kid-main/apps/api/src/modules/portal.ts)؛ [packages/db/migrations/0124_rls_finance_ledger.sql](E:/future-kid-main/future-kid-main/packages/db/migrations/0124_rls_finance_ledger.sql)
- **التبعيات المصدرية:** T-FIN-001 ، T-FIN-003 ، T-FIN-004 قرار منتج موثق يراجع ADR-038 قبل توسيع الوصول.
- **التحقق المطلوب / معيار القبول:** الوضع الافتراضي لا يكشف أي رسوم؛ payer مخول يرى كشفه فقط؛ guardian دون entitlement وأي أسرة أخرى يرفضان؛ الإجماليات تطابق ledger الكامل ولا تحتوي health/identity.
- **دليل التدقيق الأصلي:** Recommendation في المصدر، وليست bug مثبتة أو وظيفة موجودة. أهداف الملفات أدلة نطاق مقترح؛ يجب فحص وجودها وموقع المنطق الحالي قبل التصميم.
- **الحالة الحالية للدليل:** Deferred
- **الملفات الحالية:** [docs/audit-implementation-plan.md](../docs/audit-implementation-plan.md)؛ [docs/audit-input/ROADMAP.md](../docs/audit-input/ROADMAP.md)
- **التحقق الفعلي:** توصية منتج مستقلة؛ لم تضف وظيفة أو نجاحًا مصطنعًا.
- **الحدود المتبقية:** تحتاج تعريف المنتج والخصوصية والصلاحيات وعقودًا ومعايير قبول؛ finance family يبقى حسب سياسة payer وAI دون نشر تلقائي.

## PROD-005

**T-PROD-005 — تصدير تقارير كبيرة كوظائف خلفية**

- **المصدر:** [ISSUES_BACKLOG:665](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:665)؛ AUDIT_REPORT §§25–27؛ ROADMAP Phase 5
- **النوع وحد الدليل:** Recommendation ؛ ميزة جديدة لا bug.
- **Severity / Priority / Effort:** Severity غير مصنف كعيب / P2 / M
- **المجال / المسؤول:** Product / institutional policy / new workflow / Deferred product / policy
- **السبب الجذري:** التصدير الحالي مباشر بسقف 20 ألف صف؛ async export جديد يحتاج نموذج jobs/scope/retention.
- **أثر المستخدم/البيانات:** التصدير الحالي محدود 20,000 صف ومتزامن؛ يفيد التشغيل الكبير دون تجميد API.
- **الحل المقترح:** job authorization snapshot/revalidation و progress/cancel/retry ، bounded streaming generation ورابط تنزيل مؤقت و retention.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [apps/api/src/modules/reports.ts](E:/future-kid-main/future-kid-main/apps/api/src/modules/reports.ts)؛ [apps/api/src/exports/excel.ts](E:/future-kid-main/future-kid-main/apps/api/src/exports/excel.ts)؛ [apps/worker/src/processors.ts](E:/future-kid-main/future-kid-main/apps/worker/src/processors.ts)
- **التبعيات المصدرية:** لا توجد تبعية حجب؛ يمكن التنفيذ بالتوازي.
- **التحقق المطلوب / معيار القبول:** 100k fixture rows تُصدّر عبر job دون DOM ضخم؛ لا يتجاوز memory budget المتفق؛ unauthorized download يرفض؛ cancel/expiry/retry idempotent ؛ formula-safe cells و audit محفوظان.
- **دليل التدقيق الأصلي:** Recommendation في المصدر، وليست bug مثبتة أو وظيفة موجودة. أهداف الملفات أدلة نطاق مقترح؛ يجب فحص وجودها وموقع المنطق الحالي قبل التصميم.
- **الحالة الحالية للدليل:** Deferred
- **الملفات الحالية:** [docs/audit-implementation-plan.md](../docs/audit-implementation-plan.md)؛ [docs/audit-input/ROADMAP.md](../docs/audit-input/ROADMAP.md)
- **التحقق الفعلي:** توصية منتج مستقلة؛ لم تضف وظيفة أو نجاحًا مصطنعًا.
- **الحدود المتبقية:** تحتاج تعريف المنتج والخصوصية والصلاحيات وعقودًا ومعايير قبول؛ finance family يبقى حسب سياسة payer وAI دون نشر تلقائي.

## AI-001

**T-AI-001 — مسودة تقرير شهري موثقة يراجعها المعلم**

- **المصدر:** [ISSUES_BACKLOG:675](E:/future-kid-main/future-kid-main/docs/audit-input/ISSUES_BACKLOG.md:675)؛ AUDIT_REPORT §§25–27؛ ROADMAP Phase 6
- **النوع وحد الدليل:** Recommendation ؛ ميزة جديدة لا bug.
- **Severity / Priority / Effort:** Severity غير مصنف كعيب / P3 / M
- **المجال / المسؤول:** AI / data quality / privacy / staff review / Deferred product / policy
- **السبب الجذري:** لا توجد observations/policy/provider/review/evaluation معتمدة لتجربة ملخص شهري موثق حالياً.
- **أثر المستخدم/البيانات:** تقلل وقت كتابة التقرير عندما توجد observations صحيحة؛ لا قيمة لملخص يخترع وقائع.
- **الحل المقترح:** scoped retrieval للملاحظات المسموح بها، citations ، provider/privacy policy معتمدة، staff review قبل النشر؛ لا تشخيص أو تقييم آلي للطفل.
- **الوحدات والملفات المتأثرة (أدلة المصدر):** [apps/api/src/modules/evaluations.ts](E:/future-kid-main/future-kid-main/apps/api/src/modules/evaluations.ts)؛ [apps/api/src/modules/portal.ts](E:/future-kid-main/future-kid-main/apps/api/src/modules/portal.ts)
- **التبعيات المصدرية:** T-PROD-003 مزود وسياسة خصوصية معتمدان؛ أولوية P3 هنا لل pilot بعد جودة البيانات.
- **التحقق المطلوب / معيار القبول:** كل جملة واقعية تربط evidence entry ؛ مئة عينة عربية تُراجع بدقة معيار معلن؛ لا نشر تلقائي ولا health/identity في prompts ؛ 0 cross-tenant retrieval في tests ؛ تقاس الدقائق المحفوظة مقابل baseline.
- **دليل التدقيق الأصلي:** Recommendation في المصدر، وليست bug مثبتة أو وظيفة موجودة. أهداف الملفات أدلة نطاق مقترح؛ يجب فحص وجودها وموقع المنطق الحالي قبل التصميم.
- **الحالة الحالية للدليل:** Deferred
- **الملفات الحالية:** [docs/audit-implementation-plan.md](../docs/audit-implementation-plan.md)؛ [docs/audit-input/ROADMAP.md](../docs/audit-input/ROADMAP.md)
- **التحقق الفعلي:** توصية منتج مستقلة؛ لم تضف وظيفة أو نجاحًا مصطنعًا.
- **الحدود المتبقية:** تحتاج تعريف المنتج والخصوصية والصلاحيات وعقودًا ومعايير قبول؛ finance family يبقى حسب سياسة payer وAI دون نشر تلقائي.

## بروتوكول إغلاق نتيجة

يضاف إلى الحالة الحالية: الملفات الحالية التي تحقق التغيير، الأمر/السيناريو، النتيجة الفعلية، والقيود المتبقية. «Implemented» يحتاج مراجعة الكود، و«Verified» يحتاج قبول البند، و«Deferred» يحتاج سبباً محدداً. إذا غاب Docker أو قاعدة اختبار أو المزود الحقيقي أو حساب الدور، تسجل هذه الحدود بدقة وتبقى بوابة القبول مفتوحة. وثيقة الخطة التابعة: [audit-implementation-plan.md](audit-implementation-plan.md).
