import { ApiError } from './api'

/**
 * Turns an API error into Arabic for people. The API speaks English (logs,
 * developers); known messages are translated and everything else falls back to
 * a clear message per error type.
 */
const MESSAGES: Record<string, string> = {
  'This kind of file is not accepted here (images and PDF only)':
    'اختار صورة JPG أو PNG أو WebP، أو ملف PDF.',
  'This file is not available (pending)': 'جاري فحص الملف. جرّب تفتحه بعد قليل.',
  'This file is not available (failed)': 'تعذّر فحص الملف. جرّب رفعه مرة تانية.',
  'This file is not available (infected)': 'تعذّر قبول الملف. استخدم ملف تاني.',
  'Service group capacity plan changed; reload before assigning':
    'تغيرت خطة سعة المجموعة. حدّث الاختيارات ثم راجع المجموعة قبل الحجز.',
  'Service group already assigned with different data':
    'سبق تحديد مجموعة لهذا التسجيل ببيانات مختلفة. راجع سجل تحديد المجموعة.',
  'Service group assignment conditions changed; reload before assigning':
    'تغيرت أهلية المجموعة أو الأماكن أو السداد. حدّث الاختيارات وراجع السبب قبل الحجز.',
  'Complete an approved positive monthly agreement before billing':
    'أكمل اتفاقًا شهريًا معتمدًا بمبلغ أكبر من صفر قبل إصدار الفاتورة.',
  'Choose a current approved complete plan before monthly activation':
    'اختر خطة شهرية سارية ومعتمدة ومكتملة قبل إصدار أول فاتورة.',
  'Monthly billing requires active service group and branch':
    'راجع نشاط الخدمة والمجموعة والفرع وإسناد المجموعة قبل الفوترة.',
  'monthly billing requires active service group and branch':
    'راجع نشاط الخدمة والمجموعة والفرع وإسناد المجموعة قبل الفوترة.',
  'Issue monthly periods in sequence; reload the next period':
    'أصدر الفترات بالترتيب. حمّل أحدث حالة لعرض الفترة التالية.',
  'issue the next monthly period without skipping or repeating a period':
    'أصدر الفترات بالترتيب. حمّل أحدث حالة لعرض الفترة التالية.',
  'This monthly period was already issued with different data':
    'صدرت فاتورة هذه الفترة ببيانات مختلفة. راجع الفاتورة القائمة في الحسابات.',
  'Choose a current or future monthly invoice due date':
    'اختر تاريخ استحقاق اليوم أو بعده للفاتورة الشهرية.',
  'choose a current or future monthly invoice due date':
    'اختر تاريخ استحقاق اليوم أو بعده للفاتورة الشهرية.',
  'The prorated monthly amount is below one minor currency unit; review the plan':
    'قيمة الفترة بعد التقريب أقل من قرش. راجع خطة السعر قبل الإصدار.',
  'monthly partial period rounds below one minor unit; review the plan':
    'قيمة الفترة بعد التقريب أقل من قرش. راجع خطة السعر قبل الإصدار.',
  'complete the monthly agreement and partial period rule before billing':
    'أكمل اتفاق الشهرية وحدد حساب الشهر الجزئي في البداية أو النهاية.',
  'choose a monthly period basis before billing':
    'حدد هل الشهر تقويمي أم يبدأ من تاريخ الاشتراك في الخطة.',
  'monthly period is outside the saved agreement dates':
    'هذه الفترة خارج تواريخ الاشتراك المحفوظة. انتهى الاشتراك أو تحتاج مراجعة الفترة.',
  'monthly period is outside the supported date range':
    'الفترة المطلوبة خارج نطاق التواريخ المتاح. راجع تواريخ الاتفاق.',
  'monthly agreement request revision changed':
    'تغيرت نسخة اتفاق الاشتراك. حمّل أحدث حالة قبل الفوترة.',
  'monthly agreement requires a current approved plan':
    'اختر خطة شهرية سارية ومعتمدة قبل إصدار أول فاتورة.',
  'monthly agreement requires a current approved complete plan':
    'اختر خطة شهرية سارية ومعتمدة ومكتملة قبل إصدار أول فاتورة.',
  'monthly agreement dates do not match the saved plan':
    'فترة الاشتراك لا تطابق شروط الخطة الشهرية المحفوظة.',
  'learner age is outside the saved monthly plan':
    'سن المتعلم لا يطابق شروط الخطة الشهرية المحفوظة.',
  'issue the first monthly period before confirming registration':
    'أصدر أول فاتورة شهرية قبل تأكيد التسجيل وحجز المقعد.',
  'Service request already confirmed with different data':
    'سبق تأكيد هذا التسجيل ببيانات مختلفة. راجع سجل التأكيد بدل إنشاء محاولة جديدة.',
  'Service confirmation conditions changed; reload before confirming':
    'تغيرت السعة أو حالة السداد. راجع أحدث حالة قبل تأكيد التسجيل.',
  'service confirmation request revision changed':
    'تغير اتفاق الاشتراك. حمّل أحدث نسخة قبل تأكيد التسجيل.',
  'issue the fixed total agreement before confirming registration':
    'أصدر فواتير اتفاق الاشتراك ذي الإجمالي الثابت أولًا.',
  'service confirmation requires a current or future dated group':
    'راجع المجموعة وفترة الاشتراك؛ لا يمكن حجز مقعد لفترة انتهت.',
  'service confirmation requires saved complete registration rules':
    'يلزم اتفاق محفوظ بقواعد اشتراك مكتملة قبل التأكيد.',
  'service confirmation requires an approved billed agreement':
    'يلزم اتفاق معتمد محفوظ مع الفواتير قبل تأكيد التسجيل.',
  'service confirmation requires an active group plan':
    'راجع خطة السعة الحالية للمجموعة قبل التأكيد.',
  'service confirmation requires an effective capacity plan':
    'يلزم اعتماد سعة سارية للمجموعة قبل حجز المقعد.',
  'service confirmation requires active service group and branch':
    'راجع نشاط الخدمة والمجموعة والفرع وإسناد المجموعة قبل التأكيد.',
  'learner age is outside the saved plan': 'سن المتعلم لا يطابق شروط الخطة المحفوظة.',
  'learner already has an overlapping registration for this service':
    'للمتعلم تسجيل قائم في هذه الخدمة خلال فترة متداخلة.',
  'no service group seats remain for this period':
    'اكتملت أماكن المجموعة لهذه الفترة. راجع الإسناد قبل تأكيد التسجيل.',
  'service confirmation invoice is missing':
    'تعذر قراءة فاتورة السداد المطلوبة. راجع فواتير هذا الاتفاق.',
  'pay the first agreed installment or full one time invoice before confirmation':
    'أكمل سداد القسط الأول، أو كامل المبلغ للدفع مرة واحدة، قبل تأكيد المقعد.',
  'the confirmed service agreement is locked':
    'اتفاق التسجيل المؤكد محفوظ ولا يمكن تعديله بعد التأكيد.',
  'Registration settings changed; reload before saving':
    'تغيرت قواعد الاشتراك أو دخلت في مراجعة حالية. حمّل آخر حفظ مع الاحتفاظ باختياراتك.',
  'Registration settings version limit reached': 'وصل سجل القواعد إلى حد الإصدارات المتاح.',
  'Choose a current approved plan before opening the service account':
    'اربط الطلب بخطة سارية ومعتمدة قبل فتح حساب الخدمة.',
  'choose a current approved plan before opening the service account':
    'اربط الطلب بخطة سارية ومعتمدة قبل فتح حساب الخدمة.',
  'service account request revision changed': 'تغير طلب الخدمة؛ حمّل أحدث نسخة قبل فتح الحساب.',
  'An offer already exists for this group':
    'توجد خطة لهذه المجموعة بالفعل؛ افتحها لإنشاء إصدار جديد.',
  'An offer draft exists or the version changed; reload before saving':
    'توجد مسودة خطة أو تغير الإصدار؛ حمّل أحدث حالة.',
  'This offer version changed or is locked; reload before saving':
    'تغيرت نسخة الخطة أو أصبحت مقفولة؛ حمّل أحدث حالة مع حفظ مسودتك.',
  'complete the offer and current or future effective date':
    'أكمل السعر وخيارات السداد والسن والسعة والفترة وحدد تاريخ سريان اليوم أو بعده.',
  'offer requires current approved registration rules':
    'اختر نسخة سارية ومعتمدة من سياسة التسجيل بقواعد مكتملة.',
  'offer requires active service, group and branch': 'يلزم خدمة ومجموعة وفرع نشطون لاعتماد الخطة.',
  'offer currency must match the organization currency': 'عملة الخطة يجب أن تطابق عملة المؤسسة.',
  'offer policy does not match its service and branch':
    'سياسة الخطة يجب أن تخص الخدمة ونطاق فرع المجموعة.',
  'request requires an approved offer version': 'اختر نسخة خطة معتمدة.',
  'request does not match the approved offer':
    'المجموعة والمستوى والسياسة يجب أن تطابق خطة السعر المحددة.',
  'detach the offer before changing its price or schedule':
    'افصل مرجع خطة السعر صراحةً قبل تعديل المبلغ أو جدول الدفعات.',
  'payment mode is not offered': 'طريقة السداد المختارة غير متاحة في هذه الخطة.',
  'Service request draft changed; reload before saving':
    'تغير طلب الخدمة. حمّل أحدث مراجعة مع حفظ المسودة قبل الحفظ.',
  'Service request key was already used for different data':
    'سبق استخدام رقم المحاولة لطلب ببيانات مختلفة؛ راجع قائمة الطلبات قبل بدء محاولة جديدة.',
  'service request requires an active service': 'يلزم اختيار خدمة نشطة.',
  'service request requires an active branch': 'يلزم اختيار فرع نشط.',
  'service request group does not match its service and branch':
    'المجموعة غير نشطة أو لا تتبع خدمة الطلب وفرعه.',
  'service request policy version does not match its service and branch':
    'اختر إصدار سياسة تسجيل يخص الخدمة ونطاق فرع الطلب.',
  'complete the course registration choices before submission':
    'حدد اختيار المجموعة وتأكيد المقعد وحساب المتعلم قبل إرسال قواعد التسجيل للاعتماد.',
  'course registration rules require a registration policy':
    'تضاف قواعد تسجيل الكورس إلى سياسة من نوع التسجيل فقط.',
  'policy registration rules are locked; save the draft before submission':
    'قواعد التسجيل مقفولة في هذا الإصدار؛ احفظها في مسودة قبل الإرسال.',
  'Supervision assignments changed; reload before saving':
    'تغيرت تكليفات الإشراف. حمّل أحدث مراجعة مع حفظ مسودتك قبل الحفظ.',
  'Supervision staff role changed; reload before saving':
    'تغير دور الموظف. راجع أحدث حالة قبل إعداد التكليفات.',
  'supervision requires active staff': 'يلزم حساب موظف نشط ودور مخصص نشط لإعداد الإشراف.',
  'supervision requires an active branch': 'اختر فرعًا نشطًا لتكليف الإشراف.',
  'supervision requires an active class in its branch': 'اختر فصلًا نشطًا داخل الفرع المحدد.',
  'supervision requires an active service': 'اختر خدمة نشطة لتكليف الإشراف.',
  'supervision requires an active group in its branch':
    'اختر مجموعة نشطة داخل الخدمة والفرع المحددين.',
  'a teacher cannot supervise themselves': 'لا يمكن تعيين المعلم مشرفًا على نفسه.',
  'supervision requires an active teacher': 'اختر معلمًا نشطًا داخل المؤسسة.',
  'Family service rights changed; reload before saving':
    'تغيرت حقوق الأسرة. حمّل أحدث مراجعة مع حفظ مسودتك قبل الحفظ.',
  'family scope requires an active service':
    'اختر خدمة نشطة، أو أزل نطاق الخدمة المتوقفة من المسودة.',
  'family scope requires an active branch':
    'اختر فرعًا نشطًا، أو أزل نطاق الفرع المتوقف من المسودة.',
  'complete the policy content, owner and current or future effective date':
    'أكمل محتوى السياسة ومسؤولها، وحدد تاريخ سريان اليوم أو تاريخًا مقبلًا قبل الإرسال أو الاعتماد.',
  'policy owner must be active staff': 'اختر مسؤول سياسة من الموظفين النشطين.',
  'policy requires an active service':
    'الخدمة غير نشطة. يمكن حفظ المسودة، لكن الإرسال والاعتماد يحتاجان خدمة نشطة.',
  'policy requires an active branch': 'الفرع غير نشط. فعّله قبل إرسال السياسة أو اعتمادها.',
  'This policy version changed or is locked; reload before saving':
    'تغيّر هذا الإصدار أو لم يعد قابلًا للتعديل. راجع أحدث حالة قبل الحفظ.',
  'A draft exists or the policy changed; reload before saving':
    'توجد مسودة بالفعل أو تغيّرت السياسة. حمّل أحدث حالة قبل إنشاء إصدار جديد.',
  'Invalid email/phone or password': 'البريد الإلكتروني/رقم الهاتف أو كلمة المرور غير صحيحة',
  'Invalid verification code': 'رمز التحقق غير صحيح',
  'This link is invalid or has expired': 'الرابط غير صالح أو انتهت صلاحيته',
  'Password does not meet the requirements': 'كلمة المرور لا تستوفي الشروط',
  'Current password is incorrect': 'كلمة المرور الحالية غير صحيحة',
  'Too many attempts. Try again later.': 'محاولات كثيرة. حاول مرة أخرى بعد قليل',
  'You must change your password first': 'يجب تغيير كلمة المرور أولاً',
  'Two-factor authentication is already set up': 'التحقق بخطوتين مفعّل بالفعل',
  'A record with these details already exists': 'يوجد سجل بنفس هذه البيانات',
  'A related record is missing or still in use':
    'لا يمكن ذلك: يوجد سجل مرتبط ناقص أو ما زال مستخدماً',
  'Move or remove this branch’s students and classes first':
    'انقل أو احذف طلاب وفصول هذا الفرع أولاً',
  'Move this class’s students to another class first': 'انقل طلاب هذا الفصل إلى فصل آخر أولاً',
  'This phone number is already registered to a family in another branch. Ask a super admin to link them.':
    'رقم الهاتف مسجل لأسرة في فرع آخر. اطلب من مدير النظام ربطهم.',
  'A credit note cannot exceed what is still unpaid. Reverse the payment first.':
    'لا يمكن أن يتجاوز الإشعار الدائن المبلغ غير المدفوع. ألغِ الدفعة أولاً.',
  'This payment has already been fully reversed': 'تم إلغاء هذه الدفعة بالكامل من قبل',
  'The reversal exceeds what is left of this payment': 'مبلغ الإلغاء أكبر من المتبقي من الدفعة',
  'A reversal cannot itself be reversed': 'لا يمكن إلغاء قيد إلغاء',
  'A finalized month cannot be changed': 'لا يمكن تعديل شهر تم اعتماده',
  'This month is already finalized': 'هذا الشهر معتمد بالفعل',
  'The deductions are larger than the salary': 'الخصومات أكبر من الراتب',
  'Attendance cannot be recorded for a future date': 'لا يمكن تسجيل حضور لتاريخ مستقبلي',
  'Some of these children are not active members of this class':
    'بعض الأطفال ليسوا مسجلين في هذا الفصل',
  'A withdrawn child’s contract cannot be shared': 'لا يمكن مشاركة عقد طفل منسحب',
  'The file is larger than 15 MB': 'حجم الملف أكبر من 15 ميجابايت',
  'Branch managers can only create teachers and accountants': 'مدير الفرع يضيف معلمين ومحاسبين فقط',
  'You cannot change your own role or status': 'لا يمكنك تغيير دورك أو حالتك بنفسك',
  'You cannot delete your own account': 'لا يمكنك حذف حسابك',
  'You cannot change your own permissions': 'لا يمكنك تعديل صلاحياتك بنفسك',
  'Only a super admin can move a student to another branch': 'نقل الطفل لفرع آخر لمدير النظام فقط',
  'Class not found, inactive, or in another branch': 'الفصل غير موجود أو غير نشط أو في فرع آخر',
  'Too many rows: narrow the filters': 'عدد الصفوف كبير جداً، ضيّق نطاق البحث',
  'Service request already invoiced; open its financial account':
    'صدرت فواتير لهذا الطلب بالفعل. افتح حساب الخدمة لمراجعتها.',
  'Choose a current approved complete plan before issuing service invoices':
    'اختر خطة سعر سارية ومكتملة قبل إصدار الفواتير.',
  'Service invoicing currently requires a positive fixed total agreement':
    'الإصدار متاح حاليًا لاشتراك بسعر إجمالي ثابت أكبر من صفر.',
  'Service invoice due dates must be today or later and match the agreement':
    'راجع مواعيد السداد؛ يجب أن تطابق الاتفاق وأن تكون اليوم أو بعده.',
  'the billed service agreement is locked':
    'صدرت فواتير لهذا الاتفاق؛ بياناته محفوظة ولا يمكن تغييرها.',
  'service request period does not match the approved plan':
    'فترة الاشتراك لا تطابق الخطة المعتمدة.',
  'complete a current or future installment schedule before issuance':
    'أكمل جدول الأقساط بمواعيد اليوم أو بعده قبل الإصدار.',
  'choose a current or future invoice due date': 'اختر تاريخ استحقاق اليوم أو بعده.',
}

const FIELD_MESSAGES: Record<string, string> = {
  too_short: 'قصيرة جداً (10 أحرف على الأقل)',
  too_long: 'طويلة جداً',
  too_common: 'شائعة جداً وسهلة التخمين',
  contains_identifier: 'لا يجوز أن تحتوي على اسمك أو بريدك أو رقم هاتفك',
  same_as_current: 'يجب أن تختلف عن كلمة المرور الحالية',
  incorrect: 'غير صحيحة',
  password_too_short: 'قصيرة جداً (10 أحرف على الأقل)',
  password_too_long: 'طويلة جداً',
  'Invalid phone number': 'رقم هاتف غير صالح',
  'Invalid e-mail address': 'بريد إلكتروني غير صالح',
  'Expected YYYY-MM-DD': 'تاريخ غير صالح',
  required: 'مطلوب',
  'Choose at least one branch': 'اختر فرعاً واحداً على الأقل',
  'Only one guardian can be primary': 'يمكن تحديد ولي أمر أساسي واحد فقط',
  'Each guardian needs a different phone number': 'لكل ولي أمر رقم هاتف مختلف',
  'The enrollment instructions must be accepted': 'يجب الموافقة على تعليمات التسجيل',
  'Date of birth cannot be in the future': 'تاريخ الميلاد لا يمكن أن يكون في المستقبل',
  'Must be an https:// link': 'يجب أن يبدأ الرابط بـ https://',
}

const BY_CODE: Record<string, string> = {
  UNAUTHENTICATED: 'انتهت الجلسة. سجّل الدخول مرة أخرى',
  FORBIDDEN: 'ليست لديك صلاحية للقيام بذلك',
  NOT_FOUND: 'غير موجود أو ليس ضمن صلاحياتك',
  CONFLICT: 'تعارض مع بيانات موجودة',
  RATE_LIMITED: 'محاولات كثيرة. حاول مرة أخرى بعد قليل',
  VALIDATION_FAILED: 'تحقق من البيانات المدخلة',
  UNAVAILABLE: 'الخدمة غير متاحة الآن. حاول بعد قليل',
  INTERNAL: 'حدث خطأ غير متوقع. حاول مرة أخرى',
}

export function fieldMessage(message: string): string {
  return FIELD_MESSAGES[message] ?? MESSAGES[message] ?? message
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    return MESSAGES[error.message] ?? BY_CODE[error.code] ?? BY_CODE.INTERNAL!
  }
  if (error instanceof TypeError) return 'تعذر الاتصال بالخادم. تحقق من الإنترنت'
  return BY_CODE.INTERNAL!
}

/** Field errors from the API, keyed by field path, in Arabic. */
export function fieldErrors(error: unknown): Record<string, string> {
  if (!(error instanceof ApiError)) return {}
  return Object.fromEntries(
    error.details.map((detail) => [detail.path, fieldMessage(detail.message)]),
  )
}
