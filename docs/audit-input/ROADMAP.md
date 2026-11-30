# PRIORITIZED DEVELOPMENT ROADMAP — Future Kid

القرار **Keep & Improve**؛ الدرجة العامة 76/100. هذه خطة تنفيذ مستقبلية؛ لم يُغيَّر المشروع أثناء التدقيق. التفاصيل ومعايير القبول لكل مهمة في [ISSUES_BACKLOG.md](<C:/Users/hossa/.codex/visualizations/2026/10/05/01a10ca2-b608-73f3-be66-2909752d867d/ISSUES_BACKLOG.md>).

**Confirmed Issue:** سلوك أو غياب آلية مثبت بالكود أو بإعادة آمنة؛ قد يكون أثره مشروطًا بحجم البيانات أو تفاعل المستخدم. **Potential Risk:** أثر يتطلب تزامنًا أو outage أو deployment، ولم يُنفَّذ على البيانات الحية. **Recommendation:** تحسين، وليس عيبًا مثبتًا. توجد 31 نتيجة Confirmed Issue، و 13 Potential Risk، و 5 Recommendation. لا توجد Critical مثبتة.

Severity تقيس الأثر؛ Priority تحدد ترتيب العمل. P0 هنا لـ DX-001 كحاجز قبل أي اختبار يمس قاعدة بيانات، وليس ادعاء وقوع حذف. P1 قبل توسيع الاستخدام أو الإطلاق، و P2 في دورة التحسين التالية، و P3 بعد قياس الحاجة. تقديرات الجهد لمطور متمكن: XS أقل من نصف يوم، و S يوم إلى يومين، و M ثلاثة إلى خمسة أيام، و L أسبوع إلى أسبوعين، و XL ثلاثة أسابيع فأكثر. مراجعة تفاصيل التنفيذ و QA والتصميم والتنسيق قد تزيد المدة.

## ترتيب بدء الفريق

| # | Task ID | المطلوب | الأولوية / الجهد |
|---:|---|---|---|
| 1 | T-DX-001 | منع الاختبارات من الاتصال بقاعدة غير مخصصة للاختبار | P0 / S |
| 2 | T-SEC-004 | استبعاد البيانات الخاصة وملفات الدخول من Docker build context | P1 / S |
| 3 | T-FE-001 | منع حفظ ركاب الحافلة قبل تحميل القائمة، لتجنب مسح الروابط | P1 / S |
| 4 | T-FIN-002 | منع تكرار الفاتورة الشهرية بقيد uniqueness بدل الاكتفاء بـ NOT EXISTS | P1 / M |
| 5 | T-FIN-003 | إغلاق نافذة التزامن بين credit note وتسوية invoice | P1 / M |
| 6 | T-FIN-001 | حساب إجماليات كشف الطالب من السجل الكامل، بدل أحدث 200 صف فقط | P1 / M |
| 7 | T-FIN-005 | مطابقة cursor المصروفات لترتيب القائمة، لمنع تخطي سجلات صحيحة | P1 / S |
| 8 | T-FIN-004 | إضافة idempotency key لأوامر القبض والمصروف و payout | P1 / M |
| 9 | T-FE-002 | إلغاء اختيار الفصل القديم عند تغيير الفرع في الحضور والمنهج والفلاتر | P1 / S |
| 10 | T-FE-005 | منع RangeError أثناء render عند مسح حقل الشهر في إصدار الفواتير | P1 / S |

DX-001 أول حاجز قبل أي اختبار قاعدة بيانات. تمر مخرجات التطوير ببيئة staging معزولة، ثم review و CI قبل deployment. نفّذ إصلاحات P1 مباشرة، حتى إذا صُنفت موضوعيًا في مرحلة UX أو architecture أدناه؛ المراحل لا تؤجل دقة المال أو الجلسات. إصلاح إجماليات الكشف FIN-001 مستقل عن cursor المصروفات FIN-005، وإغلاق invariant في FIN-003 مستقل عن idempotency في FIN-004؛ يمكن إنجازها بالتوازي بعد تأمين بيئة الاختبار.

## المراحل السبع

| المرحلة | العمل | بوابة الخروج القابلة للقياس |
|---|---|---|
| Phase 0 — الإصلاحات ذات الأولوية القصوى | DX-001، SEC-004، FE-001، FE-002، FE-005، FE-006، FE-010؛ FIN-001/002/003/004/005؛ SEC-001/002؛ BE-001 و FE-009/003/004 كحزم P1. تسمية Critical Fixes تعبر عن أولوية الأعمال؛ لا تعني ثغرة Severity Critical مثبتة. | يرفض guard الاتصال بقاعدة غير مصرح بها؛ تبقى ملفات canary الخاصة خارج build context؛ فشل GET أو بطؤه لا يؤدي لحفظ قائمة ركاب أو بيانات موظف فارغة؛ كشف يتجاوز 250 صفًا كامل؛ 10 طلبات توليد متزامنة تنتج فاتورة واحدة، و 20 إعادة محاولة تنتج عملية واحدة؛ صفر مخالفات لـ credit/payment invariant؛ انتقال المفاتيح من v1 إلى v2 و revocation recovery مثبتان على staging معزولة قابلة للإتلاف. |
| Phase 1 — تحسينات سريعة | نفّذ البنود العشرين في جدول Impact/Effort. بعض أعلاها ضمن Phase 0، ولا تُنفَّذ مرتين. ثم FE-011 و UX-005 و DX-006. | تحقيق معيار قبول كل مهمة؛ منع double-submit و spinner الدائم؛ تمييز error عن empty؛ وضوح الشهر والنطاق؛ صحة labels وربط الأخطاء بالحقول؛ Cancel يعيد المسودة إلى القيمة المحفوظة. |
| Phase 2 — تحسين UX/UI | FE-003/004/007/008/011/012؛ UX-001/002/003/004/005؛ A11Y-001/002/003؛ SEO-001. إصلاحات P1 تبدأ في Phase 0 ولا تنتظر هذه المرحلة. | إتاحة 31 اجتماعًا و 101 مرشح؛ حفظ مسودة من 10 درجات عند Stay أو reconnect؛ URL و Back يحتفظان بالفلاتر؛ بيانات التقرير نفسها متاحة على الهاتف؛ اختبار dialogs بلوحة المفاتيح، وتنقل radio بالأسهم، وتقييم WCAG يدوي. |
| Phase 3 — تحسين الكود والمعمارية | ARC-001، FE-009/013/014/015؛ QA-003/004 بعد DX guard؛ DX-006 وعزل LEG-001. ابدأ باستخراج module واحد. | بقاء HTTP contract و RLS و audit؛ وضوح النجاح الجزئي؛ توحيد query keys والأخطاء؛ حفظ baseline لـ branch coverage؛ اختبار الرحلات الحرجة على Chromium/WebKit ببيانات وهمية؛ فصل legacy عن default pipeline. |
| Phase 4 — الأداء والأمن | PERF-001/002/003؛ DB-001/002؛ SEC-003؛ OPS-001/005؛ SEO-002. SEC-001/002/004 و BE-001 ضمن Phase 0، ولا تؤجل إلى هذه المرحلة. | ثلاثة production traces؛ قياس LCP/CLS/INP؛ uploads ضمن ميزانية الذاكرة؛ DOM التصدير محدود؛ منع app_user من DDL المخصص للصيانة؛ صفر ظهور لـ token وهمي في telemetry؛ نجاح استعادة DB و bucket والمفاتيح؛ توثيق load/SLO والتنبيهات. |
| Phase 5 — ميزات متقدمة | PROD-001/002/003/004/005 وفق سياسة المؤسسة؛ ابدأ بالتواصل واليوميات، ثم رسوم payer الاختيارية وتسليم الطفل عند الحاجة، ثم التصدير الكبير. | عزل tenant/class/guardian؛ مسار draft/review/publish؛ موافقة على الوسائط؛ payer معطل افتراضيًا؛ تصدير fixture من 100 ألف صف ضمن الحدود؛ مستلم التسليم مخول وفعّال؛ وضوح delivery/retry/read-state. |
| Phase 6 — ميزات عالمية و AI | AI-001 كتجربة موثقة بعد PROD-003 وتحسين جودة البيانات؛ مسودة ترجمة واسترجاع أنشطة معتمدة لاحقًا؛ قواعد الحضور البسيطة قبل ML. | مراجعة بشرية بنسبة 100% قبل النشر؛ citations لكل واقعة؛ صفر cross-tenant retrieval؛ لا health/identity في prompts؛ تقييم عينة من 100 تقرير عربي بمعيار دقة معلن، وقياس الوقت المحفوظ مقابل baseline. |

تُغلق كل مرحلة بإثبات Acceptance في التذاكر، لا بعدد PRs. لا تُجمع تقديرات S/M لتكوين وعد زمني؛ حجم الفريق والبيانات الحالية وخطة migrations تحدد الوقت الفعلي. بعد Phase 0، أعِد تقييم الأجزاء التي أُصلحت و baseline الإنتاج فقط، ثم اختبر ميزات Phase 5 وفق مقابلات مع الإدارة والمعلمات وأولياء الأمور.

## TOP 20 QUICK WINS

ترتيب تقريبي شفاف وفق Impact/Effort: الأثر من 1 منخفض إلى 5 للمال أو البيانات أو التشغيل الحساس؛ التكلفة XS=1 و S=2 و M=4 و L=8 و XL=16. هذا الترتيب لا يتجاوز حاجز P0 أو أولوية release؛ قد تسبق مهمة XS مهمة مالية M في الجدول رغم أولوية المهمة المالية. البنود العشرون هنا XS/S؛ قفل زر FE-010 تعديل سريع، بينما idempotency الخادم FIN-004 مهمة M مستقلة.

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

## Release gates قبل إطلاق إنتاج جديد

| المجال | الدليل المطلوب |
|---|---|
| بيانات واختبارات | guard يرفض أي DB غير معزولة ومصرح بها قبل connect؛ مراجعة migration dry-run و backup قابل للاستعادة |
| المال | uniqueness للشهر، و aggregate كامل، و cursor صحيح، و credit/payment invariant، و idempotency؛ fixtures تشمل أكثر من 250 invoice و 20 retry و 10 طلبات متزامنة |
| أسرار وملفات | استبعاد canary markers من Docker context؛ private bucket و scans و signed access؛ keyring rotation/restore؛ حجب contract token عن telemetry |
| حسابات | delivery status واضح؛ SMTP أو handover صالح للتشغيل؛ إثبات revocation recovery و MFA/onboarding بأدوار مصطنعة |
| تشغيل | commit/image محدد؛ HTTPS وتنبيهات؛ استعادة DB و objects والمفاتيح و TOTP؛ SLO/RTO/RPO معتمدة؛ load عند concurrency المتفق عليه مع نتائج p95/errors/memory |
| استخدام | الرحلات الحرجة على Chromium/WebKit؛ keyboard/screen reader؛ أحجام 320/390/768/1280؛ صفر axe serious/critical مع الإفصاح عن حدود التحقق من AA |

القبول الإنتاجي يحتاج اختبارًا في البيئة المستهدفة. وجود Compose replicas و runbooks و CI قوي لا يثبت وحده نجاح الخدمات الخارجية أو السعة.


