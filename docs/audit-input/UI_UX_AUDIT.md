# مراجعة UI و UX والواجهة الأمامية — Future Kid

تاريخ الفحص: 5 أكتوبر 2026؛ توحيد النتائج: 6 أكتوبر 2026. المشروع الحالي: `E:\future-kid-main\future-kid-main`، وبالتحديد `apps/web` و`packages/ui` و`packages/shared`. هذا التقرير يراجع التطبيق الحالي؛ النسخ القديمة المنفصلة ليست أساس التقييم. لم تُعدّل الشيفرة أو قاعدة البيانات.

## القرار والتقييم

**Keep & Improve**. الواجهة متناسقة وقابلة للتطوير، وبنيتها الحالية لا تبرر إعادة البناء. الأولوية هي إصلاح حدود التحميل والحفظ، وتزامن الفرع والفصل، واكتمال القوائم والتقارير؛ ثم تحسين النماذج وإدارة الحالة والإتاحة. تظهر أفضلية واضحة للاحتفاظ بنظام التصميم والمكونات المشتركة.

| البعد | الدرجة من 100 | أساس التقييم وحدوده |
|---|---:|---|
| UI | 82 | تصميم RTL متناسق، hierarchy وبطاقات وتنقل مناسب، مع فحص مرئي فعلي للشاشات العامة والإدارية الأساسية. |
| UX | 71 | الرحلات الأساسية موجودة؛ تقل الدرجة بسبب فقد drafts والفلاتر، وإخفاء صفوف إضافية، والتعامل غير الدقيق مع فشل البيانات. |
| Frontend Quality | 75 | Next.js و TypeScript و React Query و RHF و Zod و Radix أساس جيد؛ validation و invalidation و query states تتكرر بصورة غير متسقة. |
| Accessibility | 81 | أساس labels/dialogs/RTL جيد ونتائج axe الأساسية سليمة؛ بقيت حالات شرطية في الكود تحتاج إصلاحاً وفحص keyboard وقارئ شاشة. |
| Responsive | 83 | لا overflow أفقي فعلي في الأحجام المفحوصة؛ بعض حقول التقارير تختفي في card view، وبعض السيناريوهات الثقيلة تحتاج اختبار بيانات كبيرة. |
| Dashboard Quality | 75 | المعلومات اليومية والأدوار والرسوم الأساسية مفيدة؛ ربط التنبيهات بالفلاتر، freshness، واكتمال التفاصيل يحتاج تحسيناً. |

هذه الدرجات النهائية موحدة مع قسم 6، Scorecard، في [التقرير الرئيسي](C:/Users/hossa/.codex/visualizations/2026/10/05/01a10ca2-b608-73f3-be66-2909752d867d/AUDIT_REPORT.md). هي تقدير مهني يستند إلى الكود والفحص المحدد، وليست نسب تغطية أو شهادة WCAG 2.2 AA. لم يُقَس INP أو حجم production bundle في هذه المراجعة؛ حجم dev JavaScript لا يصلح للحكم على الأداء الإنتاجي.

## النطاق والأدلة التشغيلية

فُحصت جميع عائلات المسارات الحالية من الكود: الموقع العام ثنائي اللغة، تسجيل الدخول والتفعيل والاستعادة و MFA، dashboard، الطلاب والتسجيل وملف الطفل، الفصول والحضور والمنهج، الحسابات والمرتبات، المستخدمون والفروع والاجتماعات والنقل، التقارير وسجل العمليات و CMS والطلبات، وبوابة الأسرة وملف طفلها.

الأدوار الحالية هي super_admin و branch_manager و teacher و accountant و parent. لا يوجد دور student مستقل في هذا المنتج؛ التقييم يراعي طبيعة الحضانة والتعليم المبكر، ولا يفترض متطلبات منصات الجامعة.

الفحص الذي نفذه الوكيل الرئيسي يثبت ما يلي:

- الموقع العام: 18 مساراً، و 20 تركيبة viewport عند 1440 و 1366 و 768 و 390 و 320px؛ دون overflow فعلي أو صور مكسورة أو runtime errors. العناصر الخارجة عن النطاق التي ظهرت أولياً كانت sr-only/honeypot وليست clipping مرئياً.
- الإتاحة العامة: 24 فحص axe على ست صفحات، light/dark و desktop/mobile؛ صفر violations وصفر incomplete.
- الإدارة المصادقة: 16 مساراً أساسياً للموظفين، مع 16 فحص axe؛ دون API failures أو runtime errors أو overflow أو مخالفات axe في تلك المشاهد. أُضيفت 24 تركيبة viewport لست شاشات عند 1366 و 768 و 390 و 320px؛ دون overflow أفقي.
- الإجمالي: 40 فحص axe للحالات الأساسية، و 44 تركيبة viewport عامة وإدارية. هذه أعداد سيناريوهات، ولا تثبت تغطية كل دور أو modal أو حالة بيانات وخطأ.
- الفحص المرئي للإدارة والطلاب والحسابات والجوال أظهر RTL وبطاقات وتنقلاً متناسقاً. الحالات الخاصة بالـ dialogs، وفشل GET، والبيانات التي تتجاوز 30/100/300 صف، وبعض صفوف LMS، وبوابة parent لم تُثبت تشغيلياً في هذه الجلسة.
- نجحت ثمانية مشاريع TypeScript وثمانية ESLint، و 32 pure tests في خمسة ملفات: 21 اختباراً في أربعة ملفات shared، و 11 اختباراً في ملف files واحد. لم تُشغّل E2E التي تنشئ سجلات أو تعيد تهيئة قاعدة البيانات.

«مؤكد من الكود» يثبت مساراً برمجياً أو شرط DOM محدداً؛ لا يعني تنفيذ mutation أو إثبات تلف بيانات فعلي. «خطر محتمل» يميز الأثر الذي يعتمد على سيناريو أو ضمانات الخادم. «توصية» لا تصنف غياب ميزة إضافية كخطأ.

## ما ينبغي الاحتفاظ به

1. **نظام تصميم موحد:** tokens للون والخط والمسافات، RTL، دعم light/dark، next/font، next/image، ومكونات مشتركة. الشاشات المفحوصة لا تظهر عيباً عاماً في التجاوب.
2. **نماذج ودلالات أساسية جيدة:** Field يربط label و hint و error؛ المدخلات الأساسية بارتفاع 44px؛ Radix dialogs بعناوين ووصف وإغلاق مسمى وإدارة focus؛ tables لها caption و column headers وعرض بطاقات.
3. **صلاحيات وتجربة أدوار:** قوائم تنقل محددة بالصلاحيات، فصل بوابة الأسرة، ومحاسبة بقيد عكسي؛ cache يُلغى ويُمسح عند تغيير الحساب والخروج، ولا يُخزن access token في localStorage.
4. **أساس وصول للبيانات:** بحث debounced، cursor pagination في عدة قوائم، loading/error/retry مشترك، React Query، و schemas مشتركة. المطلوب تعميم هذه الأنماط على المواضع المتبقية.
5. **أساس SEO وإتاحة للموقع:** metadata و canonical و hreflang و OpenGraph و sitemap و robots موجودة؛ النص من CMS يعرض كنص React؛ skip links؛ الرسوم لها بديل جدولي نصي.

أمثلة دليل: [field.tsx:55](<E:/future-kid-main/future-kid-main/packages/ui/src/field.tsx:55>)، [overlay.tsx:31](<E:/future-kid-main/future-kid-main/packages/ui/src/overlay.tsx:31>)، [table.tsx:35](<E:/future-kid-main/future-kid-main/packages/ui/src/table.tsx:35>)، [app-shell.tsx:121](<E:/future-kid-main/future-kid-main/apps/web/src/components/app-shell.tsx:121>)، [session.tsx:86](<E:/future-kid-main/future-kid-main/apps/web/src/lib/session.tsx:86>).

## القضايا مرتبة حسب الأثر

الجهد نسبي: XS تعديل موضعي، S إصلاح محدود، M تغيير عدة مكونات أو عقد API. P1 يعالج قبل توسعة الاستخدام؛ P2 ضمن الدورة القريبة؛ P3 تحسين لاحق. تفاصيل الأسطر والقبول لكل قضية موجودة في [ملاحظات أدلة الواجهة الخام](C:/Users/hossa/.codex/visualizations/2026/10/05/01a10ca2-b608-73f3-be66-2909752d867d/frontend-notes.md)؛ مرجع المعرفات والدرجات النهائية هو التقرير الرئيسي وهذا التقرير.

| ID | النوع / الخطورة / الأولوية / الجهد | المشكلة وأثر المستخدم | الإصلاح والنتيجة المتوقعة |
|---|---|---|---|
| FE-001 | مؤكد من الكود / High / P1 / S | نافذة ركاب النقل تسمح بالحفظ قبل اكتمال GET أو بعد فشله؛ fallback إلى []، والخادم يقبل [] ويحذف جميع الروابط. ضغط حفظ في شبكة بطيئة قد يفرغ خطاً قائماً. | تهيئة draft بعد مصدر ناجح؛ قفل الحفظ أثناء loading/error؛ تأكيد إفراغ مقصود. تأخير أو فشل GET ينتج صفر PUT. |
| FE-002 | مؤكد من الكود / High / P1 / S | تبديل الفرع لا يصفر classId المحلي أو يتحقق من انتمائه؛ الحضور والمنهج قد يظلان على فصل من الفرع السابق، بينما header يعرض الفرع الجديد. | ربط selectedClass بقائمة الفرع؛ reset محكوم للمادة والمسودة، وقفل الحفظ أثناء تغيير scope. طلبات الفرع الجديد لا تحمل فصل الفرع السابق. |
| FE-003 | مؤكد من الكود / High / P1 / M | الاجتماعات لا تعرض fetchNextPage بعد أول 30؛ المرتبات ومرشحو المعلمين والموظفين والركاب يتوقفون عند 100؛ بعض التاريخ يتوقف عند 12/24/50 بلا امتداد. | pagination للتاريخ و searchable server pickers للمرشحين. السجل 31/101 قابل للوصول ولا توجد نهايات صامتة عندما nextCursor موجود. |
| FE-004 | مؤكد من الكود / High / P1 / M | تغيير يوم/فصل الحضور يعيد mount للمحرر ويفقد العلامات المحلية رغم ظهور تنبيه بأنها غير محفوظة؛ dataUpdatedAt جزء من المفتاح. | Save/Discard/Stay للـ dirty draft؛ التعامل مع بيانات أحدث دون تصفير العمل. تغيير السياق أو reconnect لا يمحو draft دون موافقة. |
| FE-005 | مؤكد، مع تحقق formatter معزول / High / P1 / S | مسح month في إصدار الفواتير يمرر تاريخاً غير صالح إلى Intl أثناء render؛ ينتج RangeError. | guard للـ formatter و validation ورسالة حقل وقفل الإصدار. مسح الشهر لا يولد page error وتبقى النافذة قابلة للاسترداد. |
| FE-006 | مؤكد من الكود / High / P1 / S | فشل GET في الحضور والمنهج وبعض قوائم الرواتب يبدو «لا بيانات»؛ فشل تحميل حضور الموظفين المحفوظ يفتح المحرر بـ saved=[]. | error/retry صريحان، وعدم فتح محرر كتابة قبل نجاح تحميل الأساس. 403/500/offline لا يظهر كفراغ حقيقي ولا يسمح بحفظ أساس مجهول. |
| FE-009 | خطر محتمل بتسلسل مثبت / High / P1 / M | حفظ الفصل ثم المعلمين، أو بيانات ولي الأمر ثم رابط الطفل، يتم بطلبين مستقلين؛ فشل الثاني يترك نجاحاً جزئياً بلا refresh واضح. | endpoint مركب transaction أو إظهار نتيجة كل خطوة وتحديث أي جزء نجح. لا يظهر «فشل كامل» مع جزء محفوظ صامتاً. |
| FE-010 | مؤكد للطلب؛ أثر مالي محتمل / High / P1 / S–M | أزرار إضافة مكافأة وصرف مرتب لا تستخدم loading/disabled أثناء mutation؛ النقر المتكرر يرسل POST متكرراً. | pending lock لكل مجموعة إجراءات، و idempotency حيث يلزم في الخادم. خمس نقرات سريعة تنتج command واحداً دون قيد مكرر. |
| A11Y-001 | شرط DOM مؤكد؛ السيناريو لم يُفحص / High / P1 / XS | رابط حساب الأسرة يصبح أيقونة aria-hidden مع اسم مخفي تحت sm ولا aria-label؛ زر حذف مادة LMS أيقونة فقط عند وجود صف مادة. | accessible names «حسابي» و«حذف مادة [اسم]». فحص accessibility tree بحساب parent وصف LMS فعلي يعطي أسماء واضحة. |
| FE-007 | مؤكد من الكود / Medium / P2 / XS | فشل GET للدرس في نافذة الأسرة يبقي spinner لأن الفرع يختبر !data وحده. | QueryState أو رسالة مع retry. الخطأ يظهر بعد retry budget ويمكن للأسرة استعادة المحتوى. |
| FE-008 | مؤكد من الكود / Medium / P2 / S | نطاق from>to يعطل query؛ QueryState يعرض pending كتحميل دائم، والتصدير يبقى متاحاً. | range schema ورسائل الحقول قبل QueryState وقفل التصدير. نطاق غير صالح يرسل صفر requests ويعرض السبب. |
| FE-011 | مؤكد من الكود / Medium / P2 / S | API errors لبعض رسوم التسجيل والقوائم تُربط بمفاتيح غير ظاهرة؛ الرسالة تطلب مراجعة حقول مظللة لا تظهر. | mapping صريح للـ minor money paths وأخطاء sections، و summary للمفاتيح غير المربوطة. كل خطأ يصل إلى موضع مرئي ويمكن focus إليه. |
| FE-012 | مؤكد من الكود / Medium / P2 / S | Cancel لتعديل الصحة والراتب يغير editing فقط؛ فتح Edit يعيد draft الملغى وقد تُحفظ قيمة اعتقد المستخدم أنه ألغى تعديلها. | إنشاء snapshot عند edit وإعادته عند cancel ومراجعة server version. Cancel ثم Edit يعرض القيم المحفوظة الأحدث. |
| FE-013 | مؤكد من الكود / Medium / P2 / S | إصدار الفواتير وتغيير حالة الطفل يبطلان مفاتيح محدودة؛ KPIs والملخصات المرتبطة تبقى قديمة داخل staleTime، ولا يوجد freshness واضح للبيانات الخارجية. | domain invalidation map و lastUpdated و manual refresh أو سياسة تحديث مناسبة. الملخص بعد النجاح يعكس outstanding و active students الجديدين. |
| UX-001 | مؤكد من الكود / Medium / P2 / S–M | تقرير الحضور يعرض أول 300 تفصيل بلا count/limit/pagination بينما summary يحسب النطاق الأكبر. | pagination و«عرض X من Y» وإيضاح cap. الصف 301 قابل للوصول أو حد العرض موضح صراحة. |
| FE-014 | مؤكد للهوية؛ الأثر مشروط بالأسماء / Medium / P2 / S | key صف الحضور مبني على date+student name؛ طفلان بنفس الاسم واليوم يشتركان في key، والـ API لا يعيد ID. | إعادة attendanceId/studentId واستعمال معرف ثابت. الأسماء المتطابقة تبقى صفوفاً مستقلة عند reorder/filter دون duplicate-key warning. |
| UX-002 | مؤكد من الكود / Medium / P2 / M | فتح ملف الطفل والعودة برابط ثابت يفقد search/status/class filter وموضع القائمة. | query params أو returnTo نسبي، مع scroll/page restoration. رحلة قائمة→ملف→قائمة تعيد سياق البحث نفسه. |
| UX-003 | مؤكد من الكود / Medium / P2 / S | حذف درس أو سلوك أو رابط استلام يبدأ مباشرة؛ لا confirmation/undo مماثل لما يوجد في شاشات أخرى. لا يُدّعى فقد دائم. | confirmation يذكر الاسم والتبعات، أو undo مناسب للملاحظات؛ pending lock. أول click لا يرسل DELETE، و Cancel لا يرسل طلباً. |
| A11Y-002 | contrast مقاس؛ تطبيق المعيار يحتاج السياق / Medium / P2 / S | لون focus البرتقالي #ff7a45 تباينه 2.59:1 مع الأبيض و 2.30:1 مع cream؛ حدود المدخلات الخفيفة نحو 1.27:1. | focus/control-border tokens تحقق 3:1 عندما تكون لازمة لتحديد التحكم والحالة، مع فحص light/dark. لا يلزم تغليظ كل decorative divider. |
| A11Y-003 | gap مؤكد / توصية / Medium / P2 / S | تقييم الطفل يستخدم ستة buttons role=radio، كلها محطات Tab، دون تنقل أسهم؛ عشرة معايير تضيف 60 محطة. Tab+Space يعملان، فلا يُدعى عجز كامل. | native radio أو Radix RadioGroup مع RTL و roving focus. محطة Tab لكل معيار، وأسهم واختيار معلن لقارئ الشاشة. |
| UX-004 | مؤكد من الكود / Medium / P2 / S | DataTable يحذف secondary columns في card view؛ تقرير الطلاب بلا رابط تفاصيل يفقد guardian/status داخل التقرير، مع truncate للنصوص. | تفاصيل بطاقة قابلة للفتح، وحالة ظاهرة، ولف النص أو وسيلة كشفه. كل قيمة desktop متاحة على الجوال بلمسة إضافية كحد أقصى. |
| PERF-002 | نمط مؤكد / أثر محتمل / Medium / P2 / M | تقرير 5000 طالب يركب desktop rows و mobile cards معاً ويخفي نسخة بـ CSS؛ حتى 10000 تمثيل صف دون pagination. | pagination 50–100 وعرض واحد أو virtualization. لا يزيد DOM عن 200 صف منطقي، ثم قياس INP في production. |
| SEO-001 | سلوك كود مؤكد / Medium / P2 / M | فشل مصدر CMS يحول custom published URL إلى notFound؛ الصفحة المعروفة تعرض تحذيراً بـ 200، و sitemap يفقد custom URLs. | last good snapshot أو 503 مناسب وتمييز outage عن missing route. انقطاع مؤقت لا يبدو حذفاً دائماً ولا ينشر sitemap مبتوراً. |
| FE-015 | omission مؤكد / أثر محتمل / Low / P3 / S | api يدعم AbortSignal لكن queryFn لا يمرره؛ القراءة السابقة تستمر بعد ترك البحث أو الصفحة. فصل query keys يمنع افتراض overwrite race. | تمرير context.signal للقراءة ومعالجة AbortError بهدوء. التنقل أو إلغاء البحث يوقف طلب القراءة السابق. |

## مواضع الأدلة الأساسية

الأسطر تخص snapshot المفحوص؛ كل finding في ملاحظات الأدلة يحتوي acceptance مستقل. المسارات التالية مطلقة لتجنب الالتباس مع النسخة القديمة:

- النقل FE-001: [page.tsx:305](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/transport/page.tsx:305>) و`:328`؛ قبول [] وحذف الروابط في [transport.ts:198](<E:/future-kid-main/future-kid-main/apps/api/src/modules/transport.ts:198>) و`:209`.
- scope/draft/error FE-002/004/006: [page.tsx:102](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/attendance/page.tsx:102>)،`:110`،`:169`،`:356`؛ و[page.tsx:57](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/lms/page.tsx:57>)،`:69`،`:183`.
- pagination FE-003: [page.tsx:51](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/meetings/page.tsx:51>) و`:137`؛ [page.tsx:73](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/payroll/page.tsx:73>)؛ [page.tsx:302](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/transport/page.tsx:302>)؛ [page.tsx:311](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/attendance/page.tsx:311>).
- الشهر والتاريخ FE-005/008: [page.tsx:371](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/finance/page.tsx:371>) و`:386`؛ [format.ts:46](<E:/future-kid-main/future-kid-main/apps/web/src/lib/format.ts:46>)؛ [query-state.tsx:18](<E:/future-kid-main/future-kid-main/apps/web/src/components/query-state.tsx:18>).
- حفظ جزئي FE-009: [page.tsx:203](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/classes/page.tsx:203>)؛ [guardians-tab.tsx:318](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/students/[id]/guardians-tab.tsx:318>).
- double submit FE-010: [page.tsx:199](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/payroll/page.tsx:199>)،`:314`،`:400`.
- تسجيل الطفل FE-011: [page.tsx:189](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/students/new/page.tsx:189>)،`:440`،`:451`.
- Cancel FE-012: [health-tab.tsx:16](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/students/[id]/health-tab.tsx:16>) و`:80`؛ [page.tsx:355](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/users/[id]/page.tsx:355>) و`:411`.
- cache FE-013: [page.tsx:332](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/finance/page.tsx:332>)؛ [actions.tsx:290](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/students/[id]/actions.tsx:290>).
- التقرير UX-001/FE-014/PERF-002: [page.tsx:264](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/reports/page.tsx:264>)،`:265`،`:158`؛ [table.tsx:50](<E:/future-kid-main/future-kid-main/packages/ui/src/table.tsx:50>) و`:84`؛ [reports.ts:48](<E:/future-kid-main/future-kid-main/apps/api/src/modules/reports.ts:48>).
- سياق القائمة UX-002: [page.tsx:41](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/students/page.tsx:41>)؛ [page.tsx:57](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/students/[id]/page.tsx:57>).
- إجراءات حذف UX-003: [page.tsx:379](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/lms/page.tsx:379>)؛ [care-tabs.tsx:354](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/students/[id]/care-tabs.tsx:354>)؛ [details-tab.tsx:143](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/students/[id]/details-tab.tsx:143>).
- parent FE-007/A11Y-001: [page.tsx:359](<E:/future-kid-main/future-kid-main/apps/web/src/app/(portal)/portal/children/[id]/page.tsx:359>)؛ [layout.tsx:23](<E:/future-kid-main/future-kid-main/apps/web/src/app/(portal)/portal/layout.tsx:23>)؛ زر المادة [page.tsx:168](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/lms/page.tsx:168>).
- contrast/radios/mobile A11Y-002/003 و UX-004: [tokens.css:45](<E:/future-kid-main/future-kid-main/packages/ui/src/tokens.css:45>) و`:98`؛ [care-tabs.tsx:262](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/students/[id]/care-tabs.tsx:262>)؛ [table.tsx:89](<E:/future-kid-main/future-kid-main/packages/ui/src/table.tsx:89>)؛ [page.tsx:170](<E:/future-kid-main/future-kid-main/apps/web/src/app/(dashboard)/app/reports/page.tsx:170>).
- القراءة FE-015: [hooks.ts:24](<E:/future-kid-main/future-kid-main/apps/web/src/lib/hooks.ts:24>)؛ [api.ts:105](<E:/future-kid-main/future-kid-main/apps/web/src/lib/api.ts:105>).
- مصدر الموقع SEO-001: [public-site.ts:17](<E:/future-kid-main/future-kid-main/apps/web/src/lib/public-site.ts:17>)؛ [site-page.tsx:108](<E:/future-kid-main/future-kid-main/apps/web/src/components/site-page.tsx:108>)؛ [sitemap.ts:12](<E:/future-kid-main/future-kid-main/apps/web/src/app/sitemap.ts:12>).

## تحسين الرحلات حسب الدور

**الإدارة ومدير الفرع:** جعل الفرع والفصل سياقاً واحداً موثوقاً؛ تنبيه واضح عند تعديل غير محفوظ؛ deep links لتنبيهات المتأخرات والمرتبات تحمل التبويب والفلتر والشهر؛ تقارير بعدد نتائج ومصدر وحدود معلنة؛ timestamp للملخصات. هذه التحسينات تقلل احتمال العمل على سياق خاطئ وتكرر البحث.

**المعلم:** حماية draft الحضور، وإتاحة كل موظف/طفل دون first-page ceiling، وتحويل معايير التقييم إلى radio groups حقيقية، و error states صادقة في المواد والدروس. لا يحتاج المدرس 60 محطة Tab لملء عشرة معايير، ولا يعيد عمله عند تبديل التاريخ بالخطأ.

**المحاسب:** قفل كل أمر مالي أثناء التنفيذ، و feedback مرتبط بالمبلغ والرصيد، وإبطال KPIs بعد إصدار الفاتورة أو تغيير حالة الطفل. حدود المعاملة/idempotency قرار مشترك مع الخادم؛ تعطيل الزر وحده لا يضمن سلامة مالية كاملة.

**ولي الأمر:** اسم واضح لرابط الحساب على الجوال، ورسالة قابلة للاسترداد عند فشل فتح الدرس، وتوضيح فترة سجل الحضور. تظل اختبارات الوصول الخاصة بهذا الدور مطلوبة؛ عدم ظهور أخطاء في شاشات الإدارة لا يغطيها.

## فرص منتج لا تُصنف أخطاء

- messaging ثنائي الاتجاه و notifications center، وحالة طلب التسجيل، ودفع أو مشاهدة رسوم ذاتية للأسرة: إضافات ذات قيمة محتملة تُحسم بعد معرفة حاجة المؤسسة ومسؤوليات الرد والدفع.
- درس المعلم يدعم PDF وروابط فيديو واختبار ولقاء وواجب؛ submission و gradebook و completion analytics غير موجودة. أولوية إضافتها تُقارن بحاجة التعليم المبكر الفعلية، لا بقائمة ميزات LMS جامعية.
- الصور المميزة من CMS تحتاج alt محلياً عندما تحمل معلومة؛ alt فارغ لا يكون مخالفة إذا كانت decorative. structured data وصور المشاركة للموقع تحسين SEO بعد تأكيد المعلومات العامة.
- تقسيم ملفات finance والتسجيل وولي الأمر و LMS إلى مكونات وظيفية و typed adapters و query-key registry. تقسيم الملفات ليس هدفاً منفصلاً؛ الغرض منع تكرر أخطاء validation و error handling و invalidation.
- المسارات العامة تشارك Session/React Query providers وتبدأ refresh للزائر؛ فصل providers فرصة لتقليل العمل غير الضروري بعد production measurements، مع الحفاظ على nonce CSP. لا تُقاس هذه الفرصة بحجم dev bundle.

## ترتيب التنفيذ والتحقق

1. إصلاح النقل و scope الفرع والفصل و crash الشهر، ثم write guards عند فشل GET؛ تحقق باستخدام mocked reads وبيئة اختبار معزولة.
2. قفل أوامر المرتبات وتحديد idempotency وحدود الحفظ المركب مع الخادم؛ ثم استكمال pagination للحدود 30/100.
3. حماية drafts والحفاظ على سياق البحث، وتصحيح API-to-form errors و Cancel semantics.
4. accessible names و focus contrast و radio keyboard؛ فحص parent والحالات الشرطية بالبيانات اللازمة، مع keyboard وقارئ شاشة و axe.
5. count/pagination وهوية الصفوف في التقارير، ثم اختبار dataset كبير و production profile؛ freshness و deep links بعد ذلك.

معايير النجاح ليست «تنظيف الشيفرة» فقط: صفر PUT أثناء مصدر نقل مجهول، صفر طلب بفصل خارج الفرع المختار، صفر page error عند مسح الشهر، الوصول للسجل التالي بعد كل حد صفحة، عدم فقد draft بلا موافقة، ورسالة حقل مرئية لكل خطأ. تُضاف هذه السيناريوهات للاختبارات القائمة دون استخدام قاعدة بيانات المستخدم للإثبات.
