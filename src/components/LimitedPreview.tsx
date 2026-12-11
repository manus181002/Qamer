import { ArrowRight, Eye, LockKeyhole, MoonStar, ShieldCheck } from 'lucide-react';

type Props = { onBack: () => void };

export function LimitedPreview({ onBack }: Props) {
  return (
    <main className="limited-preview-shell">
      <section className="limited-preview-card">
        <div className="auth-brand">
          <span className="brand-mark"><MoonStar size={28} strokeWidth={1.8} /></span>
          <span><strong>قمر</strong><small>Qamar</small></span>
        </div>
        <span className="eyebrow limited-preview-eyebrow"><Eye size={15} /> معاينة محدودة</span>
        <h1>تعرّف على تجربة قمر</h1>
        <p className="limited-preview-lead">يمكنك استكشاف فكرة التطبيق قبل التفعيل، من دون إنشاء ملف طفل أو رفع أي محتوى.</p>
        <div className="limited-preview-list">
          <div><ShieldCheck size={19} /><span><strong>مراجعة قبل العرض</strong><small>لا يظهر أي فيديو قبل موافقة الأدمن.</small></span></div>
          <div><LockKeyhole size={19} /><span><strong>خصوصية الأسرة</strong><small>ملفات الأطفال وإعدادات ولي الأمر لا تظهر للزائر.</small></span></div>
          <div><MoonStar size={19} /><span><strong>تحكم في التجربة</strong><small>التفضيلات الصوتية والعمرية تُحفظ بعد تفعيل الحساب وإكمال الإعداد.</small></span></div>
        </div>
        <p className="limited-preview-notice">مكتبة المشاهدة العامة غير مفعّلة حالياً؛ لذلك لا نعرض مقاطع تجريبية أو بيانات وهمية في هذه المعاينة.</p>
        <button className="primary-button" type="button" onClick={onBack}>العودة لتسجيل الدخول <ArrowRight size={16} /></button>
      </section>
    </main>
  );
}
