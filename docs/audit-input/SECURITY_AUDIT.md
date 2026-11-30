# Security Audit — Future Kid Academy

تاريخ المراجعة: 5–6 أكتوبر 2026. **درجة الأمن: 80/100** وفق بطاقة التقييم الموحدة؛ الدرجة تقدير مراجعة وليست شهادة امتثال. النطاق الأساسي هو الخدمة الحالية في `E:/future-kid-main/future-kid-main/apps` والحزم المشتركة، مع فصل المخاطر المتعلقة بالخدمة القديمة في `backend`. النتيجة: توجد حماية فعلية متعددة الطبقات تستحق الاحتفاظ بها، لكن إدارة دورة حياة المفاتيح والجلسات، حدود الاختبارات، وسياق بناء Docker تحتاج معالجة قبل اعتبار التشغيل جاهزًا لمتطلبات مؤسسة كبيرة.

## منهج المراجعة وحدودها

- قراءة الكود والعقود والمهاجرات والاختبارات والـ Dockerfiles؛ اختبارات قراءة محلية؛ لا تعديل للكود أو قاعدة البيانات أو الصلاحيات؛ لا brute force أو exploitation.
- فحص الفريق المحلي أعاد 200 من health live/ready، و 401 عند طلب `/api/students`, `/api/users`, `/api/dashboard` دون جلسة. هذا يثبت وجود authentication gate على هذه المسارات، ولا يثبت وحده مصفوفة الصلاحيات بالكامل.
- نجحت typecheck و lint للحزم الثماني الحالية، و 32 اختبارًا آمنًا في shared/files. اختبارات DB و integration/E2E التي تزرع أو تمسح بيانات لم تُشغل أثناء هذا audit.
- لم تُقرأ قيم ملفات الأسرار، ولم تُدرج بيانات شخصية في نصوص التقارير. صور الأدلة المحلية قد تضم بيانات حساسة؛ لا يشمل هذا الوصف محتواها. لم تُراجع إعدادات production الفعلية أو IAM أو Sentry telemetry أو restore drill.
- **Confirmed Issue**: السلوك أو الآلية الناقصة مثبتة بالكود. **Potential Risk**: الأثر يحتاج شرط نشر أو فشل أو تزامن لم يُنفذ. **Recommendation**: تحسين وقائي. لا توجد مشكلة Critical مثبتة، ولا تُعد هذه المراجعة شهادة penetration test أو امتثال ASVS.

استُخدم [OWASP ASVS](https://owasp.org/projects/asvs) كإطار لمراجعة الضوابط، مع أدلة المشروع الفعلية؛ لا تُفسر الاستعانة به كإثبات استيفاء جميع متطلبات الإصدار 5.0.0.

## الضوابط القائمة

| المجال | ما ثبت بالكود | حد الاستنتاج |
|---|---|---|
| Authentication | Argon2id؛ dummy verification للحساب المجهول؛ حد concurrency للـ hashing؛ generic login failure | يلزم benchmark لتكلفة hashing وحد الانتظار على production |
| JWT | HS256 allowlist، issuer/audience، TTL، purpose يفصل access/MFA setup/challenge | لا اختبار اختراق؛ lifecycle الفشل الجزئي موضح في SEC-002 |
| Sessions | refresh token عشوائي مخزن SHA-256؛ rotation؛ reuse detection؛ family expiry؛ cookie HttpOnly/Strict/Secure في deployed | Redis marker ليس transactional مع PostgreSQL |
| MFA | إلزامي للـ super_admin و branch_manager؛ TOTP secret مشفر؛ code replay check و recovery codes أحادية الاستخدام | accountant لا يُلزم بـ MFA؛ إدخاله قرار product/security حسب مسؤوليات المال |
| Authorization | role/branches/classes/children/overrides تُقرأ من DB لكل طلب؛ API RBAC و RLS مع restrictive tenant boundary و FORCE RLS | يحتاج تشغيل role matrix على DB اختبار منفصلة لاحقًا |
| CSRF/CORS | auth cookie routes تستخدم custom header و Origin allowlist و sec-fetch-site؛ cookie path محدود؛ تصميم same-origin | غياب CORS middleware ليس ثغرة في هذا التصميم؛ topology الفعلية للـ proxy تحتاج مطابقة |
| SQL/input | Zod strict schemas ومدخلات parameterized؛ لا SQL injection مثبت في العينة | أي SQL جديد يجب أن يحتفظ بالعقود نفسها |
| Sensitive fields | AES-256-GCM و random IV و AAD مرتبط بالحقل/الصف؛ health/identity/TOTP ورسائل الحساب مشفرة | rotation غير موصول تشغيليًا، انظر SEC-001 |
| Files | MIME من bytes، 15MiB cap، quarantine؛ image re-encoding؛ structural PDF scan بحدود heap/decompression/time؛ signed URLs لمدة 60 ثانية | ClamAV اختياري؛ حالة deployed scanner/bucket غير متحققة |
| Logs/errors | tokens/cookies/query values محجوبة؛ requestId؛ أخطاء DB موحدة؛ Sentry يوقف معظم PII collection | path tokens تحتاج توحيد masking، SEC-003 |
| Audit/finance | audit داخل transaction؛ append-only financial ledger؛ reversals؛ security_invoker views | توجد financial invariant risks في التقرير الرئيسي؛ ليست اختراق authorization مثبتًا |

الأدلة الرئيسية: [authentication middleware](E:/future-kid-main/future-kid-main/apps/api/src/auth/middleware.ts:58)، [password hashing](E:/future-kid-main/future-kid-main/apps/api/src/auth/password.ts:21)، [JWT verification](E:/future-kid-main/future-kid-main/apps/api/src/auth/tokens.ts:40)، [cookies](E:/future-kid-main/future-kid-main/apps/api/src/auth/cookies.ts:34)، [tenant transaction](E:/future-kid-main/future-kid-main/packages/db/src/tenant.ts:106)، [RLS helpers](E:/future-kid-main/future-kid-main/packages/db/migrations/0100_rls_helpers.sql:19)، [file inspection](E:/future-kid-main/future-kid-main/packages/files/src/inspect.ts:103)، [PDF isolation](E:/future-kid-main/future-kid-main/packages/files/src/pdf.ts:72).

## سجل الإجراءات الأمنية

### SEC-001 — دورة تغيير مفتاح التشفير غير مكتملة

**التصنيف:** Confirmed Issue في قابلية التشغيل؛ نتيجة فقدان فك التشفير مشروطة بتغيير المفتاح. **Severity:** High. **Priority:** P1. **Effort:** M.

المكتبة تدعم key versions، لكن API و worker ينشئان دائمًا `currentVersion:1` و keyring يحتوي المفتاح 1 وحده. تغيير `DATA_ENCRYPTION_KEY` مباشرة يجعل ciphertext القديم يحمل v1 نفسه مع مفتاح مختلف، فيفشل فك health/national IDs/TOTP/رسائل قديمة. لم يُغيَّر أي مفتاح أثناء المراجعة. [API construction](E:/future-kid-main/future-kid-main/apps/api/src/app.ts:62)، [worker construction](E:/future-kid-main/future-kid-main/apps/worker/src/main.ts:29)، [cipher keyring](E:/future-kid-main/future-kid-main/packages/db/src/crypto.ts:38).

**الإصلاح:** configurable current version و keyring متطابقان بين API/worker؛ old keys للقراءة حتى اكتمال re-encryption؛ migration worker قابلة للاستئناف؛ سياسة backup/retirement ونقاط فحص للـ queue والنسخ الاحتياطية. **معيار القبول:** reads من v1 تستمر بعد تشغيل v2؛ writes الجديدة v2؛ لا فقدان TOTP أو رسائل معلقة؛ batch يعاد دون فساد؛ إيقاف v1 فقط بعد أن يصبح عدد السجلات القديمة صفرًا وانقضاء retention. توصي [OWASP Key Management](https://cheatsheetseries.owasp.org/cheatsheets/Key_Management_Cheat_Sheet.html) بالتعامل مع التخزين والتغيير والاسترداد كدورة حياة للمفتاح.

### SEC-002 — إبطال الجلسات يعتمد على نجاح كتابة PostgreSQL ثم Redis

**التصنيف:** Potential Risk عند partial failure/recovery. **Severity:** High. **Priority:** P1. **Effort:** M.

logout/password reset يثبت revoked sessions في PostgreSQL ثم يكتب markers في Redis. كل protected request يتحقق من Redis marker ثم active user، دون تحقق authoritative من session family في DB. إذا فشل marker بعد commit أو فُقد ثم عاد Redis متاحًا، قد يقبل JWT قديمًا حتى access expiry؛ الافتراضي 600 ثانية. أثناء Redis outage نفسه الحماية fail closed، و Compose AOF يقلل فقدان markers، لكنهما لا يحققان atomicity بين مخزنين. كذلك نتائج الأخطاء الفردية لـ`multi().exec()` غير مفحوصة. [logout](E:/future-kid-main/future-kid-main/apps/api/src/auth/service.ts:524)، [password update](E:/future-kid-main/future-kid-main/apps/api/src/auth/service.ts:573)، [Redis revocations](E:/future-kid-main/future-kid-main/apps/api/src/auth/revocation.ts:23)، [request gate](E:/future-kid-main/future-kid-main/apps/api/src/auth/middleware.ts:58).

**الإصلاح:** session version/family state في DB كمرجع، مع Redis cache آمنة أو durable invalidation outbox؛ fallback DB بعد recovery/عند الشك؛ فحص نتائج EXEC. **معيار القبول:** simulated write failure ثم recovery أو Redis restart لا يعيدان قبول token ملغى؛ logout/reset لا يعطيان نجاحًا مضللًا؛ اختبار fault injection على test services منفصلة. يتصل هذا بدورة الإبطال الموضحة في [OWASP Session Management](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html).

### SEC-003 — token مشاركة العقد في path يحتاج masking موحدًا في Sentry

**التصنيف:** Potential Risk خاص بالـ telemetry؛ لا تسرب فعلي مثبت. **Severity:** Medium. **Priority:** P2. **Effort:** S.

رابط العقد العام يحمل bearer token في `/api/public/contracts/:token`. request logger يستخدم `maskUrl` لإخفائه، لكن Sentry beforeSend يزيل query_string/cookies/data ولا ينقح path في `event.request.url`. تعطيل `urlQueryParams` لا يعبّر عن token داخل path. إذا أرفقت integration عنوان الطلب إلى error event عند تفعيل Sentry، قد يصل الرابط إلى error tracking. [share URL](E:/future-kid-main/future-kid-main/apps/api/src/modules/contracts.ts:160)، [log masking](E:/future-kid-main/future-kid-main/apps/api/src/http/requestId.ts:23)، [Sentry sanitizer](E:/future-kid-main/future-kid-main/packages/node/src/sentry.ts:31).

**الإصلاح:** shared URL sanitizer لكل request/breadcrumb/span/exception URL، مع normalized route. **معيار القبول:** synthetic token وهمي على share route لا يظهر في serialized envelope بأي field؛ test يستخدم transport محليًا لا يرسل بيانات للخارج؛ requestId يبقى متاحًا.

### SEC-004 — build context لا يستبعد جميع بيانات التشغيل المحلية

**التصنيف:** Confirmed configuration gap، وأثر كشف البيانات Potential Risk بحسب وجود البيانات ومكان builder. **Severity:** High. **Priority:** P1. **Effort:** S.

`.dockerignore` يستبعد env/node_modules/dist/git/uploads القديمة و PDF، لكنه لا يستبعد `.data` أو جميع ملفات النسخ/المفاتيح/أدلة الأدوات الخاصة. Dockerfiles الحالية تستخدم `COPY . .` في build/prod-deps. لذلك قد تصل ملفات تشغيل محلية إلى build context وطبقات البناء الوسيطة عند استخدامها من checkout يحتويها. لا يُستنتج من ذلك أنها موجودة في final runtime image؛ runtime copies انتقائية. لم يُبنَ image أو يُعرض محتوى بيانات أثناء audit. [.dockerignore](E:/future-kid-main/future-kid-main/.dockerignore:1)، [Node build stages](E:/future-kid-main/future-kid-main/infra/docker/node-service.Dockerfile:16)، [web build](E:/future-kid-main/future-kid-main/infra/docker/web.Dockerfile:12).

**الإصلاح:** exclude runtime data/backup/key artifacts وأدلة الأدوات المحلية؛ prefer allowlisted COPY للـ manifests/source/resources المطلوبة؛ CI build من clean checkout مع secret scanning للسياق والـ artifact. **معيار القبول:** ملفات canary غير حساسة داخل `.data` و backup/key paths لا تظهر في build context أو intermediate/final layers؛ app build يظل صالحًا؛ لا تعتمد على `.gitignore` لحماية Docker context.

### DX-001 — test database targets غير محمية عند المسح المباشر

**التصنيف:** Confirmed guard gap؛ الضرر Potential Risk عند misconfiguration. **Severity:** High. **Priority:** P0، قبل أي اختبار يمس قاعدة بيانات. **Effort:** S.

`packages/db/test/global-setup.ts` يستدعي resetDatabase على `TEST_MIGRATION_DATABASE_URL` دون التحقق من database suffix/identity. الدالة exported تنفذ DROP SCHEMA بلا guard داخلي. CLI reset يتحقق APP_ENV لكنه لا يثبت أن target قاعدة اختبار. API test helper يعود إلى `DATABASE_URL` إذا غاب TEST_DATABASE_URL. في المقابل e2e-prepare يرفض قاعدة لا تنتهي بـ`_e2e`؛ هذا نمط جيد يمكن تعميمه. [DB setup](E:/future-kid-main/future-kid-main/packages/db/test/global-setup.ts:9)، [reset function](E:/future-kid-main/future-kid-main/packages/db/src/migrate.ts:159)، [API fallback](E:/future-kid-main/future-kid-main/apps/api/test/helpers.ts:15)، [E2E target guard](E:/future-kid-main/future-kid-main/apps/api/src/e2e-prepare.ts:34).

**الإصلاح:** shared destructive-test-target guard داخل resetDatabase وقبل أي fixture writes؛ require explicit TEST URLs بلا fallback؛ suffix لا يكفي منفردًا: تحقق allowlisted host/database، APP_ENV، marker داخل test DB، اختلاف target عن runtime؛ test role معزول عن production. **معيار القبول:** الأهداف المفقودة أو غير المصرح بها أو المطابقة لقاعدة التشغيل تُرفض قبل الاتصال؛ marker الاختبار يُتحقق منه قبل أي كتابة أو DDL؛ لا تُقبل إلا قاعدة معزولة مصرح بها؛ unit test للـ guard دون قاعدة؛ integration CI يستخدم service مستقلة. لهذا السبب لم تُشغَّل suites الكتابية أثناء audit.

### DB-002 — دالة partition maintenance تمنح runtime دورًا أكبر من الحاجة

**التصنيف:** Potential Risk دفاعي؛ grant مثبت. **Severity:** Medium. **Priority:** P2. **Effort:** S.

دالة SECURITY DEFINER تنشئ partitions ويملك app_user EXECUTE؛ runbook يصف maintenance كعملية owner. لا تحد lower bound/span أو عدد partitions، رغم حد 5 سنوات للمستقبل. حامل runtime DB credentials يستطيع indirect DDL؛ لا يوجد HTTP exploit أو SQL injection مثبت. [function](E:/future-kid-main/future-kid-main/packages/db/migrations/0001_extensions_and_helpers.sql:170)، [grant](E:/future-kid-main/future-kid-main/packages/db/migrations/0001_extensions_and_helpers.sql:222).

**الإصلاح والقبول:** dedicated maintenance role، allowlist للجداول الأربعة، max span/count؛ يُرفض استدعاء الدالة من app_user؛ maintenance يقبل فقط جداول وفترات معتمدة؛ search_path الآمن الحالي يُحفظ.

## ملفات الأطفال والتشغيل

الحماية القائمة تتوافق في اتجاهها مع [OWASP File Upload](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html): أنواع محددة، bytes inspection، size limits، authorization، تخزين خاص و scan قبل الإفراج. يلزم تحقق deployment من block-public-access و bucket policy و encryption/version retention و ClamAV إن اعتمدته المؤسسة؛ عدم إجراء هذا التحقق لا يعني أن bucket عام.

BE-001 في السجل الرئيسي يتعلق بـ file queue producer ذي unlimited Redis retries دون deadline داخل HTTP، و PERF-001 يتعلق ب memoryStorage دون aggregate admission limit. أثرهما availability مشروط بالحمل/الفشل، وليس malware/XSS مثبتًا. ClamAV اختياري، مع sanitizer قائم؛ إضافة antivirus health requirement في production قرار حماية إضافي. Soft-delete يخفي الملف، بينما purge للـ current orphan objects يحتاج سياسة retention وعملية مجدولة قابلة للتدقيق.

## المالية وحدود صلاحيات البيانات

الفريق لم يثبت IDOR أو cross-tenant access في الخدمة الحالية. قواعد health تسمح للمدرس بمعلومات طفل فصله، وهو قرار مناسب للحساسية داخل الحضانة؛ guardian identity محصور في admin/manager. parent لا يدخل staff resources، بل portal/RLS للأبناء active links. صحة الأموال تحتاج فصلًا عن RBAC: FIN-001 totals capped، FIN-005 expense cursor bug مؤكدان بالكود؛ FIN-002 monthly generation و FIN-003 credit race و FIN-004 retry idempotency مخاطر مالية موثقة، وليست exploit authorization مثبتة.

## المسار القديم

تشغيل `dev:legacy` يعيد MongoDB backend مستقلًا. old `/uploads/:filename` يشترط authentication فقط، ولا يربط الملف بـ ownership/branch؛ معرفة URL قد تكفي لحساب غير مخول. old limiter يعتمد memory store غير distributed، و old MIME sniff لا يمتلك worker sanitation الحالي. هذه **Potential Risks إذا نُشرت الخدمة القديمة**؛ لا تُنسب إلى current API. الأدلة: [old upload handler](E:/future-kid-main/future-kid-main/backend/src/modules/uploads/upload.routes.ts:171)، [old mounted endpoint](E:/future-kid-main/future-kid-main/backend/src/app.ts:102)، [old rate limiter](E:/future-kid-main/future-kid-main/backend/src/middleware/rateLimit.ts:4).

## ترتيب التنفيذ

ابدأ بـ DX-001 كحاجز P0 قبل أي اختبار كتابي، وبـ SEC-004 لتحديد سياق البناء، ثم SEC-001 و SEC-002 مع isolated tests. عالج SEC-003 و DB-002 كتقوية محددة قليلة المخاطر. بعد ذلك تحقّق من production deployment controls و restore/recovery و role matrix، مع حفظ RLS والتشفير و quarantine و audit trail الحالية. لا مبرر لإعادة كتابة التطبيق كشرط لتحسين أمنه.




