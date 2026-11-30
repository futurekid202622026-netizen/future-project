import { DEFAULT_SITE_SETTINGS, type SiteContentInput } from '@fk/shared'
import type { Database } from './database'
import { withTenant, type TenantContext } from './tenant'

const content = (
  kind: SiteContentInput['kind'],
  slug: string,
  order: number,
  arTitle: string,
  arSummary: string,
  arBody: string,
  enTitle: string,
  enSummary: string,
  enBody: string,
): SiteContentInput => ({
  kind,
  slug,
  sortOrder: order,
  published: true,
  ar: { title: arTitle, summary: arSummary, body: arBody },
  en: { title: enTitle, summary: enSummary, body: enBody },
  imageUrl: slug === 'home' ? '/media/hero.svg' : null,
})

/** Existing site's descriptive copy, without its unsubstantiated numbers or awards. */
const DEFAULT_CONTENT = [
  content(
    'page',
    'home',
    0,
    'بداية مبهجة لطفلك… وراحة بال لك',
    'مكان يحبّه طفلك… وتثق به أنت',
    'في Future Kid Academy نمزج دفء الرعاية بالتعليم المبكر — يلعب طفلك ويتعلّم ويكبر بثقة. تعرّف على برامجنا واحجز زيارة لمقابلة الفريق.',
    'A joyful start for your child',
    'A place your child loves… and you trust',
    'At Future Kid Academy we blend warm care with early education. Your child plays, learns, and grows with confidence. Explore our programs and request a visit to meet the team.',
  ),
  content(
    'page',
    'about',
    1,
    'من نحن',
    'رعاية وتعلّم في كل خطوة',
    'Future Kid Academy تهتم براحة الطفل وفضوله وتنمية مهاراته. ندمج الفن والحركة والقراءة والمهارات الاجتماعية في التعلم اليومي. تقع فروعنا في أبو حمص والمحمودية بمحافظة البحيرة. تواصل معنا لمعرفة البرنامج المناسب لطفلك.',
    'About Future Kid Academy',
    'Care and learning at every step',
    'Future Kid Academy focuses on children’s comfort, curiosity, and growing skills. Art, movement, reading, and social skills are part of everyday learning. Our branches are in Abu Hummus and Mahmoudiya, Beheira. Contact us to discuss the right program for your child.',
  ),
  content(
    'page',
    'teachers',
    2,
    'فريق الأكاديمية',
    'تعرّف على فريق Future Kid Academy',
    'م. أحمد جمال — المدير العام\nم. ميادة السيد — المشرف العام ومدير فرع أبو حمص\nم. إسراء درويش — معلمة اللغة العربية ومدير فرع المحمودية\nم. عبير عبدالجليل — معلمة القرآن الكريم والحديث الشريف\nم. حنين أحمد — معلمة اللغة الإنجليزية والصوتيات\nم. أمل محمد — معلمة الرياضيات\nم. عفاف جمعة — معلمة أنشطة مرحلة التمهيدي\nم. آية — معلمة اللغة العربية\nم. رضوى — معلمة',
    'Meet the academy team',
    'The people at Future Kid Academy',
    'Eng. Ahmed Gamal — General Manager\nMs. Mayada El-Sayed — General Supervisor & Abu Hummus Branch Manager\nMs. Esraa Darwish — Arabic Teacher & Mahmoudiya Branch Manager\nMs. Abeer Abdelgalil — Quran and Hadith Teacher\nMs. Haneen Ahmed — English and Phonics Teacher\nMs. Amal Mohamed — Mathematics Teacher\nMs. Afaf Gomaa — Pre-K Activities Teacher\nMs. Aya — Arabic Teacher\nMs. Radwa — Teacher',
  ),
  content(
    'page',
    'privacy',
    90,
    'الخصوصية',
    'كيف نتعامل مع بيانات نماذج الموقع',
    'نجمع الاسم ووسيلة التواصل والرسالة التي ترسلها باختيارك عند طلب زيارة أو إرسال استفسار. يتطلب إرسال النموذج موافقتك على استخدام هذه البيانات للرد عليك. يطّلع مدير النظام على الطلبات داخل لوحة الإدارة. لا تظهر الطلبات للعامة. طلب الاشتراك في النشرة يحفظ البريد الإلكتروني وموافقتك. لتعديل بياناتك أو طلب حذفها، تواصل مع الأكاديمية عبر الهاتف المنشور في الموقع. يستخدم تسجيل الدخول ملفات ارتباط آمنة لإدارة الجلسة.',
    'Privacy',
    'How website form information is used',
    'We collect the name, contact details, and message you choose to submit when requesting a visit or sending an enquiry. Submitting the form requires your consent to use this information to respond. System administrators view enquiries in the staff dashboard; enquiries are not public. Newsletter requests store your email and consent. To correct your details or request deletion, contact the academy using the telephone number published on this website. Sign-in uses secure cookies to manage the session.',
  ),
  content(
    'page',
    'terms',
    91,
    'استخدام الموقع',
    'معلومات عن الزيارات والبرامج',
    'الموقع يعرّفك بالأكاديمية وبرامجها ويساعدك على التواصل معنا. إرسال طلب زيارة لا يؤكد موعداً أو تسجيل طفل؛ يتواصل الفريق معك لتأكيد التفاصيل والتوافر. تُناقش رسوم التسجيل وشروطه مع الأكاديمية قبل الاتفاق. لا ترسل صور بطاقات الهوية أو معلومات صحية خاصة عبر نموذج التواصل العام.',
    'Using this website',
    'Visits and program information',
    'This website introduces the academy and its programs and helps you contact us. A visit request does not confirm an appointment or enrol a child; the team will contact you to confirm details and availability. Registration fees and conditions are discussed with the academy before agreement. Do not send identity documents or private health information through the public enquiry form.',
  ),
  content(
    'program',
    'play-group',
    10,
    'مجموعة اللعب',
    '٢–٣ سنوات',
    'أول خطوات بعيدًا عن حضنك… نحتضنها بدفء: لعب جماعي، اكتشاف حسّي، وروتين يشبه أمان البيت. تواصل معنا لمعرفة مواعيد البرنامج والتوافر.',
    'Play Group',
    '2–3 years',
    'First steps away from your arms… held with warmth: social play, sensory discovery, and a routine that feels like home. Contact us for program times and availability.',
  ),
  content(
    'program',
    'nursery',
    11,
    'التمهيدي',
    '٣–٤ سنوات',
    'مرحلة الأسئلة التي لا تنتهي! ننمّي اللغة والحركة والفضول عبر تعلّمٍ مرح يشبه المغامرة. تواصل معنا لمعرفة مواعيد البرنامج والتوافر.',
    'Pre-K',
    '3–4 years',
    'The endless-questions stage! We grow language, movement, and curiosity through playful learning that feels like an adventure. Contact us for program times and availability.',
  ),
  content(
    'program',
    'kindergarten',
    12,
    'الروضة',
    '٤–٧ سنوات',
    'الاستعداد للمدرسة دون ضغط: قراءة وحساب واستقلالية واثقة. تواصل معنا للتعرّف على المنهج والبرنامج المناسب لعمر طفلك.',
    'Kindergarten',
    '4–7 years',
    'School readiness without pressure: literacy, numeracy, and confident independence. Contact us to learn about the curriculum and the right program for your child’s age.',
  ),
  content(
    'activity',
    'colors-and-imagination',
    20,
    'عالم الألوان والخيال',
    'أنشطة حسّية وإبداعية',
    'الرسم بالأصابع والطباعة بالأيدي ولصق القطع الملوّنة تساعد الطفل على استكشاف الألوان والملامسات بإيقاعه الخاص. المهم هو متعة الاكتشاف وتدريب الأصابع وفرحة الإنجاز.',
    'World of Color & Imagination',
    'Sensory and creative activities',
    'Finger painting, hand printing, and colourful collage help each child explore colours and textures at their own pace. What matters is the joy of discovery, tiny-finger practice, and the pride of achievement.',
  ),
  content(
    'activity',
    'rhythm-and-movement',
    21,
    'إيقاع وحركة',
    'أناشيد وتصفيق وحركة حرّة',
    'يُطلق الطفل طاقته ويكتشف إحساسه بالإيقاع وثقته بجسده عبر أناشيد وتصفيق وحركة حرّة.',
    'Rhythm & Movement',
    'Songs, clapping, and free movement',
    'Songs, clapping, and free movement help your child release energy, discover rhythm, and build confidence in their body.',
  ),
  content(
    'activity',
    'little-adventurers',
    22,
    'المغامرون الصغار',
    'الحركة والعمل الجماعي',
    'ألعاب الحركة والسباقات والتشجيع تساعد الأطفال على تعلّم روح الفريق والمشاركة والفوز والخسارة بابتسامة.',
    'Little Adventurers',
    'Movement and teamwork',
    'Movement games, races, and encouragement help children learn teamwork, sharing, and how to win and lose with a smile.',
  ),
]

/** Idempotent: rerunning never overwrites an administrator's edits or publication state. */
export async function seedSiteContent(db: Database, context: TenantContext): Promise<number> {
  return withTenant(db, context, async (tx) => {
    await tx.query(
      'INSERT INTO site_settings (organization_id, data) VALUES ($1, $2) ON CONFLICT (organization_id) DO NOTHING',
      [context.orgId, JSON.stringify(DEFAULT_SITE_SETTINGS)],
    )
    let added = 0
    for (const row of DEFAULT_CONTENT) {
      const result = await tx.query(
        `INSERT INTO site_content (organization_id, kind, slug, ar, en, image_url, published, sort_order)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (organization_id,kind,slug) DO NOTHING`,
        [
          context.orgId,
          row.kind,
          row.slug,
          JSON.stringify(row.ar),
          JSON.stringify(row.en),
          row.imageUrl,
          row.published,
          row.sortOrder,
        ],
      )
      added += result.rowCount ?? 0
    }
    return added
  })
}
