// Legal texts. Drafted to describe ONLY what the app really does today.
// Items in [BRACKETS] must be filled in / confirmed by the owner and reviewed
// by a lawyer before the app is submitted to the stores.
export type Section = { title: string; body: string[] }
export type Doc = { title: string; updated: string; sections: Section[] }

export const SUPPORT = '[support@your-domain]'
export const OPERATOR = '[Legal entity name and address]'

export const privacy: Record<'ar' | 'en', Doc> = {
  ar: {
    title: 'سياسة الخصوصية',
    updated: 'آخر تحديث: [التاريخ]',
    sections: [
      { title: 'من نحن', body: [`يُشغّل واي تلغرم (WAYTELGRM) ${OPERATOR}. للتواصل بشأن الخصوصية: ${SUPPORT}.`] },
      {
        title: 'البيانات التي نجمعها',
        body: [
          'بيانات الحساب: رقم هاتفك (يُستخدم معرّفاً للحساب)، اسمك، نبذتك وصورتك الشخصية إن أضفتها، ولغتك وإعدادات الترجمة.',
          'المحتوى الذي ترسله: نصوص الرسائل والمرفقات (صور، فيديو، ملفات) والترجمات المحفوظة لها.',
          'جهات الاتصال: الأسماء والأرقام التي تحفظها داخل التطبيق فقط. لا نقرأ دفتر هاتفك.',
          'بيانات الأمان والإدارة: جلسات الدخول، وسجلات تقنية للإجراءات الإدارية، والبلاغات التي يرسلها المستخدمون والحظر بين المستخدمين.',
          'المكالمات: تُرسل بيانات التهيئة عبر خوادمنا، وتُرسل الصوت والصورة مباشرة بين الجهازين متى أمكن.',
        ],
      },
      {
        title: 'كيف نستخدم بياناتك',
        body: [
          'لتشغيل المراسلة والمكالمات وعرض اسمك وصورتك لمن تتحدث معهم.',
          'لترجمة الرسائل: يُرسل نص الرسالة إلى مزوّد الترجمة (خدمة WATEEL TRANSLATE و/أو نموذج ذكاء اصطناعي) ليُترجم إلى لغة المستلم، وتُحفظ الترجمة مع الرسالة.',
          'للحماية من الإساءة ومراجعة البلاغات وتطبيق شروط الاستخدام.',
          'لإرسال رمز التحقق إلى هاتفك عند تفعيل هذه الميزة.',
        ],
      },
      {
        title: 'ما لا نفعله وحدود الحماية',
        body: [
          'الرسائل محمية أثناء النقل عبر HTTPS وتُخزَّن على خوادمنا، وهي غير مشفّرة من طرف إلى طرف.',
          'أدوات الإدارة لا تتيح تصفح المحادثات الخاصة. يرى المشرف فقط مقتطفاً محدوداً من الرسالة التي أُبلغ عنها، ويُسجَّل فتحه.',
          'لا نبيع بياناتك الشخصية.',
        ],
      },
      {
        title: 'مزوّدو الخدمة',
        body: ['نستعين بمزوّدين لتشغيل التطبيق: الاستضافة وقاعدة البيانات، وتخزين الملفات، والترجمة، ورسائل SMS. يعالجون البيانات بالقدر اللازم لتقديم الخدمة. القائمة الحالية: [أسماء المزوّدين ودولهم].'],
      },
      {
        title: 'المدة وحذف الحساب',
        body: [
          'يمكنك طلب حذف حسابك من الإعدادات. تُنفَّذ بعد 7 أيام ويمكنك إلغاء الطلب قبلها.',
          'عند الحذف: تُحذف بيانات الدخول واسمك وصورتك ونبذتك ورقمك، وتُزال عضويتك من المجموعات وجهات اتصالك. تبقى الرسائل التي أرسلتها لدى من استلمها باسم «حساب محذوف»، إلا إن اخترت حذفها لدى الجميع.',
          'نحتفظ بسجلات الإجراءات الإدارية والبلاغات المدة اللازمة للأمان والالتزامات القانونية (سنة على الأقل لسجلات الإدارة).',
        ],
      },
      { title: 'حقوقك', body: [`يمكنك طلب الاطلاع على بياناتك أو تصحيحها أو حذفها، وفق قانون بلدك، عبر ${SUPPORT}.`] },
      { title: 'الأطفال', body: ['التطبيق غير موجّه لمن هم دون [13/16] عاماً، ولا نجمع بياناتهم عن علم.'] },
      { title: 'التغييرات', body: ['قد نحدّث هذه السياسة، وسنوضح تاريخ آخر تحديث أعلاها.'] },
    ],
  },
  en: {
    title: 'Privacy Policy',
    updated: 'Last updated: [date]',
    sections: [
      { title: 'Who we are', body: [`WAYTELGRM is operated by ${OPERATOR}. Privacy contact: ${SUPPORT}.`] },
      {
        title: 'Data we collect',
        body: [
          'Account data: your phone number (your account identifier), name, optional bio and profile photo, and your language and translation settings.',
          'Content you send: message text, attachments (photos, videos, files) and the saved translations of messages.',
          'Contacts: names and numbers you save inside the app only. We do not read your phone’s address book.',
          'Security and admin data: sign-in sessions, technical records of administrative actions, user reports and blocks between users.',
          'Calls: setup data passes through our servers; audio and video are sent directly between devices where possible.',
        ],
      },
      {
        title: 'How we use it',
        body: [
          'To run messaging and calls and show your name and photo to the people you talk to.',
          'To translate messages: the text of a message is sent to a translation provider (the WATEEL TRANSLATE service and/or an AI language model) to translate it into the recipient’s language, and the translation is stored with the message.',
          'To prevent abuse, review reports and enforce the Terms of Use.',
          'To send a verification code to your phone when that feature is enabled.',
        ],
      },
      {
        title: 'What we do not do, and limits',
        body: [
          'Messages are protected in transit with HTTPS and stored on our servers. They are not end-to-end encrypted.',
          'The admin tools do not allow browsing private conversations. A moderator sees only a limited excerpt of a message that was reported, and opening it is logged.',
          'We do not sell your personal data.',
        ],
      },
      {
        title: 'Service providers',
        body: ['We use providers to run the app: hosting and database, file storage, translation and SMS. They process data only as needed to provide the service. Current list: [provider names and countries].'],
      },
      {
        title: 'Retention and account deletion',
        body: [
          'You can request deletion in Settings. It is carried out after 7 days and you can cancel before then.',
          'On deletion: your sign-in data, name, photo, bio and phone number are removed, and you are removed from groups and from contact lists. Messages you sent remain with the people who received them as “Deleted account”, unless you choose to delete them for everyone.',
          'We keep records of administrative actions and reports for as long as needed for safety and legal obligations (at least one year for admin records).',
        ],
      },
      { title: 'Your rights', body: [`Depending on your country’s law, you may ask to access, correct or delete your data at ${SUPPORT}.`] },
      { title: 'Children', body: ['The app is not directed to anyone under [13/16] and we do not knowingly collect their data.'] },
      { title: 'Changes', body: ['We may update this policy; the date of the latest update is shown at the top.'] },
    ],
  },
}

export const terms: Record<'ar' | 'en', Doc> = {
  ar: {
    title: 'شروط الاستخدام',
    updated: 'آخر تحديث: [التاريخ]',
    sections: [
      { title: 'القبول', body: ['باستخدامك واي تلغرم فإنك توافق على هذه الشروط وعلى سياسة الخصوصية. إن لم توافق فلا تستخدم التطبيق.'] },
      { title: 'حسابك', body: ['أنت مسؤول عن حسابك وكلمة مرورك ونشاطك. يجب أن تكون بيانات التسجيل صحيحة، ولا يجوز لمن هم دون السن المحددة في سياسة الخصوصية استخدام التطبيق.'] },
      {
        title: 'الاستخدام المقبول',
        body: [
          'يُمنع: المضايقة والتهديد والاحتيال وانتحال الشخصية، والرسائل المزعجة، والمحتوى غير القانوني أو الذي يستغل الأطفال، ونشر البرمجيات الضارة، ومحاولة اختراق الخدمة أو تجاوز قيودها.',
        ],
      },
      { title: 'المحتوى', body: ['تبقى ملكية ما ترسله لك. تمنحنا ترخيصاً محدوداً لتخزينه ونقله وترجمته بالقدر اللازم لتشغيل الخدمة.'] },
      { title: 'الترجمة', body: ['الترجمة آلية وقد تحتوي أخطاء. لا تعتمد عليها في أمور حساسة أو قانونية أو طبية دون التحقق.'] },
      {
        title: 'الإشراف والإيقاف',
        body: ['يمكنك الإبلاغ عن مستخدم أو حظره. قد نوقف الحسابات أو نحظرها مؤقتاً أو دائماً عند مخالفة الشروط أو لحماية المستخدمين، ويُسجَّل سبب الإجراء داخلياً.'],
      },
      { title: 'التوفّر والتغييرات', body: ['نقدّم الخدمة «كما هي» دون ضمان لعدم الانقطاع. قد نغيّر الميزات أو نوقفها.'] },
      { title: 'حذف الحساب', body: ['يمكنك حذف حسابك في أي وقت من الإعدادات وفق ما هو موضّح في سياسة الخصوصية.'] },
      { title: 'حدود المسؤولية والقانون المطبّق', body: ['[بند حدود المسؤولية والقانون المطبّق والاختصاص القضائي: يُستكمل بعد مراجعة قانونية.]'] },
      { title: 'التواصل', body: [`للاستفسارات: ${SUPPORT}.`] },
    ],
  },
  en: {
    title: 'Terms of Use',
    updated: 'Last updated: [date]',
    sections: [
      { title: 'Acceptance', body: ['By using WAYTELGRM you agree to these Terms and to the Privacy Policy. If you do not agree, do not use the app.'] },
      { title: 'Your account', body: ['You are responsible for your account, password and activity. Registration details must be accurate, and people under the age stated in the Privacy Policy may not use the app.'] },
      {
        title: 'Acceptable use',
        body: [
          'Not allowed: harassment, threats, fraud and impersonation; spam; illegal content or content that exploits children; distributing malware; attempting to break into the service or bypass its limits.',
        ],
      },
      { title: 'Content', body: ['You keep ownership of what you send. You give us a limited licence to store, transmit and translate it as needed to run the service.'] },
      { title: 'Translation', body: ['Translation is automatic and can contain mistakes. Do not rely on it for sensitive, legal or medical matters without checking.'] },
      {
        title: 'Moderation and suspension',
        body: ['You can report or block a user. We may suspend or ban accounts, temporarily or permanently, for breaking these Terms or to protect users; the reason is recorded internally.'],
      },
      { title: 'Availability and changes', body: ['The service is provided “as is” without a guarantee of uninterrupted availability. We may change or discontinue features.'] },
      { title: 'Deleting your account', body: ['You can delete your account at any time in Settings as described in the Privacy Policy.'] },
      { title: 'Liability and governing law', body: ['[Limitation of liability, governing law and jurisdiction clause: to be completed after legal review.]'] },
      { title: 'Contact', body: [`Questions: ${SUPPORT}.`] },
    ],
  },
}
