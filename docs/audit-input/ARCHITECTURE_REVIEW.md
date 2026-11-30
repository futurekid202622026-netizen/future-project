# Architecture Review — Future Kid Academy

تاريخ المراجعة: 5–6 أكتوبر 2026. **الدرجات الموحدة: Architecture 84/100، Backend 78/100، Database 82/100.** تقديرات مراجعة؛ السعة الإنتاجية لم تُقَس. القرار المقترح: **Keep & Improve**. البنية الحالية تفصل تطبيق الويب عن API والـ worker وطبقة البيانات والتخزين، وتملك ضوابط واختبارات وعقودًا تستحق الاحتفاظ بها. الأولوية هي إكمال قواعد صحة المال وحدود التعافي من الأعطال، ثم استخراج منطق الأعمال تدريجيًا وقياس الحمل، مع توضيح حدود المسار التاريخي وفق ADR-020.

## بنية المشروع الفعلية

المشروع الفعلي في `E:/future-kid-main/future-kid-main`. الـ workspace يضم `apps/*`, `packages/*`, `tools/*`، ويحتفظ بـ `website`, `dashboard`, `backend` كتطبيقات تاريخية مستقلة ومرجع، وفق [ADR-020](E:/future-kid-main/future-kid-main/docs/DECISIONS.md:121): بداية جديدة دون نقل بيانات MongoDB. تشغيل `dev` الحالي يستهدف web/API/worker؛ التشغيل القديم له أمر منفصل. [workspace](E:/future-kid-main/future-kid-main/pnpm-workspace.yaml:1)، [scripts](E:/future-kid-main/future-kid-main/package.json:12).

| الطبقة | التقنية الظاهرة في manifests والكود | المسؤولية |
|---|---|---|
| apps/web | Next.js 16، React 19، TypeScript، Tailwind 4، TanStack Query، React Hook Form/Zod، Radix UI | الموقع العربي/الإنجليزي، dashboard، بوابة ولي الأمر، auth/CMS |
| apps/api | Node 24، Express 5، jose، Argon2id، Helmet، Pino | JSON APIs، auth/RBAC، أوامر الأعمال، تقارير PDF/Excel، روابط موقعة |
| apps/worker | BullMQ/Redis، Nodemailer | فحص الملفات، رسائل الحساب، وظائف النظام |
| packages/shared | Zod 4، types، roles/permissions، normalization/pagination | عقود مدخلات وتفويض مشتركة |
| packages/db | PostgreSQL، pg، Drizzle schema، SQL migrations | tenant transactions، RLS، schema، crypto، provision/migration |
| packages/files | S3 SDK، file-type، Sharp، pdf-lib | private storage، فحص النوع، تنظيف الملفات، PDF scanner معزول |
| packages/node / ui | logging/Redis/Sentry؛ UI primitives/tokens | خدمات runtime وعناصر واجهة مشتركة |
| infra | Docker، Caddy، PgBouncer، PostgreSQL، Redis | TLS/routing/connection pooling/deployment |
| legacy | Vite website/dashboard، Express/Mongoose/MongoDB | التطبيقات القديمة؛ منفصلة عن المسار الحالي |

هذه major versions معلنة في manifests، وليست تدقيقًا لكل resolved dependency أو تأكيدًا لآخر إصدار عالمي. [web manifest](E:/future-kid-main/future-kid-main/apps/web/package.json:18)، [API manifest](E:/future-kid-main/future-kid-main/apps/api/package.json:20).

## مسار الطلب والبيانات

```mermaid
flowchart LR
    U[المتصفح: موقع / موظف / ولي أمر] --> C[Caddy / TLS]
    C --> W[Next.js web]
    C --> A[Express API]
    W --> A
    A --> R[Redis: limits / revocations / queues]
    A --> P[PgBouncer]
    P --> D[PostgreSQL: RLS / ledger / audit]
    A --> S[Private S3 storage]
    R --> J[Worker: files / notifications]
    J --> D
    J --> S
    J --> E[SMTP]
```

الطلب المحمي يتحقق من JWT ومؤشر إبطال الجلسة، ثم يقرأ هوية المستخدم ودوره وفروعه وفصوله وأبناءه من DB. الاستعلام يعمل داخل transaction مع tenant settings محلية؛ RLS يحدد الصفوف المسموحة حتى إذا أخطأ API filter. تعديل البيانات و audit row يثبتان معًا. الموقع العام يستخدم مؤسسة محددة من configuration؛ العميل لا يختار tenant.

رفع الملف يسجل `pending` ثم يرسل scan job. بعد التنظيف تصبح حالته `clean`، ومنها يمكن إصدار رابط تنزيل صالح لمدة 60 ثانية. رسائل الحساب داخل Redis مشفرة؛ worker يتحقق من انتهاء الرابط وإبطاله قبيل الإرسال. [module wiring](E:/future-kid-main/future-kid-main/apps/api/src/modules/index.ts:33)، [tenant transaction](E:/future-kid-main/future-kid-main/packages/db/src/tenant.ts:106)، [context loading](E:/future-kid-main/future-kid-main/packages/db/src/auth-context.ts:96)، [worker](E:/future-kid-main/future-kid-main/apps/worker/src/main.ts:61).

## المستخدمون والطبيعة التعليمية

النظام أقرب إلى إدارة حضانة وتعليم مبكر: أطفال وأولياء أمور، pickup authorizations و health، حضور وتقييم وسلوك، ماليات ورواتب و LMS مبسط. الأدوار الفعلية خمسة؛ لا يوجد Student login role مستقل أو دور عام باسم Staff. [roles](E:/future-kid-main/future-kid-main/packages/shared/src/roles.ts:5).

| الدور | الاستخدام الرئيسي | نطاق البيانات |
|---|---|---|
| super_admin | الفروع والموظفون والصلاحيات و CMS والتقارير والعمليات | المؤسسة كاملة؛ TOTP إلزامي |
| branch_manager | تسجيل الأطفال، الفصول والموظفون، الحضور والتقييم والماليات والنقل | الفروع المسندة؛ TOTP إلزامي |
| teacher | roster/attendance، التقييم والسلوك، الحساسية اللازمة للفصل، كشف راتبه؛ LMS عند منح permission | الفصول المسندة؛ هوية ولي الأمر غير متاحة |
| accountant | invoices/payments/expenses/payroll/reports | الفروع المسندة؛ health/national IDs غير متاحة |
| parent | أبناؤه والحضور والتقييم والسلوك والدروس المنشورة والاجتماعات | الأبناء ذوو guardian link فعّال |

رحلات الأعمال الموجودة: تفعيل الحساب ثم login/MFA؛ تسجيل الطفل ثم guardians/enrollment/health/pickups وحساب ولي الأمر؛ إدارة الفصل والمدرس ثم الحضور والتقييم؛ invoice ثم payment/allocation و statement/reversal؛ payroll draft ثم adjustments/finalize/payout؛ CMS ثم published site/enquiries؛ contract PDF/share link؛ upload ثم scan وتنزيل مخول.

وجود هذه المجالات لا يعني عمق gradebook أو exams أو course progress مماثلًا لمنصة مدرسة أو جامعة. تُقيّم فجوات المنتج بحسب عمر الأطفال وحاجات المؤسسة.

## نقاط القوة الهندسية

1. فصل web/API/worker مع shared contracts ومصدر واحد للأدوار، مناسب لفريق صغير أو متوسط.
2. API authorization و DB RLS متكاملان: restrictive tenant boundary، FORCE RLS، composite FKs، runtime role منفصل عن owner.
3. refresh rotation و TOTP و AES-GCM/AAD و quarantine و transactional audit ضوابط فعلية.
4. دفتر مال append-only؛ مبالغ bigint بوحدات صغيرة؛ أرصدة مشتقة؛ reversing entries؛ security_invoker views. يجب الحفاظ على هذه القرارات عند إصلاح FIN issues.
5. keyset pagination و report caps و monthly partitions للحضور والتدقيق والإشعارات، ومهاجرات checksummed مع advisory lock.
6. Docker runtime غير root، health/readiness، graceful shutdown، structured logs؛ نشر production الفعلي يحتاج تحققًا مستقلًا.
7. اختبارات نوعية للأدوار وعزل المؤسسات والـ ledger والتزامن. لم تُشغل DB suites أثناء audit، ولا توجد coverage percentage مقاسة هنا.

نجح فحص الفريق في typecheck و lint للحزم الثماني الحالية، و 32 اختبارًا آمنًا. عينات API المحمية دون جلسة رجعت 401، و live/ready رجعا 200. هذا يثبت خطًا أساسيًا، لا قدرة تحميل مؤسسية أو production security certification.

## نقاط الضعف والدين التقني

| المرجع | المشكلة أو الخطر | أثرها | المعالجة التدريجية |
|---|---|---|---|
| FIN-001 | statement totals من LIMIT 200 | حد القائمة يؤثر في إجماليات الأعمال | aggregate SQL مستقل عن التاريخ المقسم إلى صفحات |
| FIN-005 | cursor المصروفات لا يتبع spent_on order | يمكن تخطي سجلات صحيحة | tuple cursor مطابق للترتيب واختبار backdated fixture |
| FIN-002 | monthly invoices تستخدم NOT EXISTS دون period uniqueness | قاعدة منع التكرار غير ممثلة في schema | billing period/source و unique constraint |
| FIN-003 | فحص credit قبل invoice lock | الرصيد يمكن أن يتغير بعد precheck | DB invariant تحت القفل نفسه |
| FIN-004 | financial retries دون operation key | إعادة المحاولة قد تكرر ledger entry | idempotency محفوظة في transaction |
| BE-001 | file producer ينتظر Redis بلا deadline | حد الفشل في HTTP غير محدد | fail-fast producer و outbox/reconciliation |
| SEC-001/002 | key rotation و revocation بعد partial failure | consistency غير مكتملة بين services | keyring lifecycle ومرجع موثوق لصلاحية الجلسة |
| PERF-001 | RAM uploads و inline exports | استهلاك ذاكرة يتأثر بالتزامن | admission control/streaming/background exports |
| DB-001 | org date مقابل current_date | تقارير مالية قد تختلف عند منتصف الليل | calendar helper موحد للمؤسسة |
| DX-001/SEC-004 | test targets و Docker context | حدود بيانات التطوير والتشغيل ناقصة | destructive guard وسياق بناء محدد |

`students.ts` نحو 754 سطرًا و`finance.ts` نحو 762 سطرًا، يجمعان HTTP و validation و SQL ومنطق الأعمال والتدقيق. يصعب ذلك عزل الاختبارات ومراجعة business invariants. يمكن استخراج commands/query modules حالة بحالة مع الاحتفاظ بـ parameterized SQL و withTenant؛ الحجم وحده لا يبرر framework أو إعادة كتابة شاملة. [students](E:/future-kid-main/future-kid-main/apps/api/src/modules/students.ts:285)، [finance](E:/future-kid-main/future-kid-main/apps/api/src/modules/finance.ts:164).

## البحث والفهارس تحت RLS

المشروع يملك `pg_trgm` للـ similarity ranking، لكنه **لا ينشئ GIN/GiST trigram indexes** في schema الحالية. ADR-025 يشرح قرارًا يستند إلى EXPLAIN سابق في سياق المشروع: LIKE/similarity operators غير leakproof تحت RLS حالت دون الاستفادة المتوقعة من الفهرس، فاعتمد scoped scan على name_normalized مع B-tree indexes للفروع والفصول. [migration comment](E:/future-kid-main/future-kid-main/packages/db/migrations/0001_extensions_and_helpers.sql:6)، [ADR-025](E:/future-kid-main/future-kid-main/docs/DECISIONS.md:162)، [student index](E:/future-kid-main/future-kid-main/packages/db/migrations/0003_students.sql:61).

ADR يسجل نحو 44ms لبحث 30,000 طالب في قياس سابق؛ هذا **دليل وثائقي تاريخي لم نُعد قياسه**. لا يصح تعميم أن trigram indexes لن تعمل مع RLS مطلقًا، أو أن إضافة GIN وحدها ستصلح الأداء. المطلوب EXPLAIN ANALYZE تحت runtime role والسياسات والبيانات الفعلية. إذا احتاج النمو حلًا: prefix search مقسم إلى صفحات على B-tree، أو search index منفصل يحفظ IDs مع authorization قبل عرض النتائج. لا تُخفف RLS لتحسين البحث.

## القدرة على التوسع

عدد registered users لا يساوي concurrent users. لم يُجرَ load test جديد، والخادم المفتوح dev وليس production benchmark.

| السيناريو | ما يساعد | ما يجب إثباته |
|---|---|---|
| 10,000 مستخدم | PostgreSQL/PgBouncer، scopes، keyset، queues، partitions | p95 للقراءة والكتابة، auth queries، DB pool wait، RAM عند upload/export |
| 100,000 مستخدم | API replicas و worker concurrency، Redis limits مشتركة، S3 | الحمل المتزامن، cache/invalidation، tenant skew، query plans، HA/restore |
| مليون سجل+ | monthly partitions و FK/indexes و append-only ledger | partition/default partition monitoring، تكلفة aggregates، retention/purge، report jobs |

الاستعلامات التي تحتاج قياسًا: بناء context لكل طلب؛ dashboard counts/trend؛ lateral finance balances؛ payroll generation لكل موظف؛ optional-filter query plans. LIMIT لا يمنع تكلفة sort/aggregate قبل تقليص النتائج. ملف 15MiB × 100 uploads متزامنة يعني 1.5GiB نظريًا من buffers قبل copies؛ عالج admission control قبل زيادة replicas عشوائيًا.

المقياس التالي في test environment منفصلة: fixtures مع 10,000 طالب و 100,000 مستخدم ومليون سجل حضور وماليات؛ 100 جلسة متزامنة كنقطة بداية؛ قياس p50/p95/p99 و errors و DB pool wait و RSS و queue lag و query plans. أهداف أولية قابلة للاتفاق: CRUD p95 ≤300ms، dashboard ≤1s، errors <1%، صفر data-isolation failures. هذه أهداف مقترحة وليست نتائج حالية.

## العمارة المقترحة

حافظ على الحزم وطبقاتها الحالية، وأضف حدودًا واضحة داخل API:

```text
route: validate + authorize + HTTP response
  → domain command/query: financial/educational rules
    → tenant transaction/query module: SQL + invariants
      → PostgreSQL RLS/FKs/constraints + audit/outbox
```

الأوامر المالية تحتاج atomic idempotency و DB invariants؛ background export/file jobs تحتاج producer محدد الانتظار و reconciliation؛ auth يحتاج session/key lifecycle قابلة لاختبار fault recovery. توليد OpenAPI و contract tests يصبح مهمًا عند mobile/external consumers. `/api` الحالي دون version ليس bug بحد ذاته؛ ضع compatibility policy قبل consumers مستقلين.

أضف caching للمحتوى العام وبعض aggregates بعد القياس. لا تخزن authority/permissions بطريقة تؤخر فك روابط الأبناء أو تعطيل الحسابات. أي استخراج لمنطق الأعمال يحافظ على withTenant/RLS. استخدام worker الحالي أولى من إضافة microservices لمجرد حمل متوقع.

## خطة التنفيذ والقبول

1. **حدود بيانات التطوير:** DX-001 بأولوية P0 قبل أي اختبار كتابي، و SEC-004 بأولوية P1؛ الاختبارات الكتابية ترفض runtime DB قبل الاتصال، وسياق البناء يستبعد canary data.
2. **صحة المال:** FIN-001/005 و FIN-002/003/004 مسارات مستقلة يمكن إصلاحها بالتوازي بعد DX-001؛ إصلاح إجماليات الكشف لا ينتظر cursor المصروفات، وإغلاق credit/payment invariant لا ينتظر idempotency. يعيد pagination كل سجل مرة واحدة، وتبقى totals مستقلة عن pages؛ اختبارات التزامن وإعادة المحاولة تعمل على test DB فقط.
3. **موثوقية التشغيل:** BE-001 و SEC-001/002؛ Redis failure يرجع جوابًا محددًا؛ revoked JWT لا يعود بعد recovery؛ تغيير v1 إلى v2 دون فقدان decryption.
4. **استخراج منطق الأعمال:** ابدأ finance و parent-account workflow؛ حافظ على HTTP contract و transactions و audit؛ عالج invariants قبل refactor واسع.
5. **قياس ونمو:** load fixtures/query plans، background exports، upload admission، مراقبة partitions/queues/retention؛ أحجام replicas يحددها القياس.
6. **عزل legacy كمرجع تاريخي:** وثّق حدود المسارات والبيانات والنشر؛ البداية الجديدة وفق ADR-020 لا تحتاج نقل بيانات MongoDB أو cut-over. يبقى legacy خارج default pipeline، وتُراجع أي خدمة قديمة منشورة بصورة مستقلة.

البنية الحالية قابلة للوصول إلى مستوى مؤسسة حضانة احترافية بإصلاحات محددة. جاهزية enterprise تحتاج أدلة للتزامن والتعافي والأمان والحمل؛ لا تحتاج partial rebuild واسعًا الآن.





