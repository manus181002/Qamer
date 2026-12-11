import { useCallback, useEffect, useState } from 'react';
import { CircleAlert, ListChecks, Pencil, Plus, RefreshCw, Save, ShieldCheck, X } from 'lucide-react';
import { adminSupabase } from '../lib/adminSupabase';

const supabase = adminSupabase;

type InputType = 'single' | 'multiple';
type ChoiceOption = { id: string; label: string };
type ChoiceGroup = {
  id: string;
  slug: string;
  label_ar: string;
  input_type: InputType;
  is_required: boolean;
  options: ChoiceOption[];
  is_active: boolean;
  sort_order: number;
};
type ChoiceGroupRow = Omit<ChoiceGroup, 'options'> & { options: unknown };
type Draft = {
  label: string;
  inputType: InputType;
  required: boolean;
  active: boolean;
  options: ChoiceOption[];
};

function newOption(label = ''): ChoiceOption {
  return { id: crypto.randomUUID(), label };
}

function parseOptions(value: unknown): ChoiceOption[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== 'object') return [];
    const option = entry as Record<string, unknown>;
    if (typeof option.id !== 'string' || typeof option.label !== 'string') return [];
    return [{ id: option.id, label: option.label }];
  });
}

function slugForNewGroup() {
  return `choice_${crypto.randomUUID().replaceAll('-', '').slice(0, 24)}`;
}

export function AdminChoiceManager() {
  const [groups, setGroups] = useState<ChoiceGroup[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const loadGroups = useCallback(async () => {
    if (!supabase) return;
    setLoading(true);
    const { data, error: queryError } = await supabase.from('onboarding_choice_groups')
      .select('id,slug,label_ar,input_type,is_required,options,is_active,sort_order')
      .order('sort_order', { ascending: true }).limit(100);
    if (queryError) {
      setError('تعذر تحميل أنواع الاختيارات. تأكد من تطبيق تحديث قاعدة البيانات وصلاحية الأدمن.');
    } else {
      setGroups(((data ?? []) as ChoiceGroupRow[]).map((row) => ({ ...row, options: parseOptions(row.options) })));
      setError('');
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!supabase) {
      setError('إعداد Supabase غير مكتمل.');
      setLoading(false);
      return;
    }
    let active = true;
    supabase.rpc('is_qamar_admin').then(async ({ data, error: adminError }) => {
      if (!active) return;
      if (adminError || data !== true) {
        setError('إدارة الاختيارات متاحة للأدمن فقط.');
        setLoading(false);
        return;
      }
      await loadGroups();
    });
    return () => { active = false; };
  }, [loadGroups]);

  function startNew() {
    setEditingId(null);
    setDraft({ label: '', inputType: 'multiple', required: false, active: true, options: [newOption(), newOption()] });
    setError('');
    setMessage('');
  }

  function startEdit(group: ChoiceGroup) {
    setEditingId(group.id);
    setDraft({
      label: group.label_ar,
      inputType: group.input_type,
      required: group.is_required,
      active: group.is_active,
      options: group.options.map((option) => ({ ...option })),
    });
    setError('');
    setMessage('');
  }

  function closeDraft() {
    setDraft(null);
    setEditingId(null);
    setError('');
  }

  function updateOption(id: string, label: string) {
    setDraft((current) => current ? {
      ...current,
      options: current.options.map((option) => option.id === id ? { ...option, label } : option),
    } : current);
  }

  async function saveGroup(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || !draft) return;
    setError('');
    setMessage('');
    const label = draft.label.trim();
    const options = draft.options.map((option) => ({ ...option, label: option.label.trim() })).filter((option) => option.label);
    if (!label || label.length > 80) {
      setError('اكتب اسماً من 1 إلى 80 حرفاً لنوع الاختيار.');
      return;
    }
    if (options.length < 1 || options.length > 40) {
      setError('أضف من خيار واحد إلى 40 خياراً.');
      return;
    }
    if (new Set(options.map((option) => option.label.toLocaleLowerCase())).size !== options.length) {
      setError('احذف الخيارات المكررة أو غيّر أسماءها.');
      return;
    }

    setSaving(true);
    const payload = {
      label_ar: label,
      input_type: draft.inputType,
      is_required: draft.required,
      options,
      is_active: draft.active,
      sort_order: editingId ? groups.find((group) => group.id === editingId)?.sort_order ?? 0 : (groups.reduce((max, group) => Math.max(max, group.sort_order), 0) + 10),
    };
    const result = editingId
      ? await supabase.from('onboarding_choice_groups').update(payload).eq('id', editingId)
      : await supabase.from('onboarding_choice_groups').insert({ ...payload, slug: slugForNewGroup() });
    setSaving(false);
    if (result.error) {
      setError('لم يتم حفظ نوع الاختيار. تحقق من اتصال قاعدة البيانات وصلاحية الأدمن.');
      return;
    }
    setDraft(null);
    setEditingId(null);
    setMessage('تم حفظ نوع الاختيار وخياراته.');
    await loadGroups();
  }

  return (
    <section className="admin-review choice-manager" aria-labelledby="choice-manager-heading">
      <div className="workspace-heading">
        <div className="workspace-icon admin-workspace-icon"><ListChecks size={21} /></div>
        <div>
          <span className="eyebrow">إعدادات التسجيل</span>
          <h2 id="choice-manager-heading">إدارة اختيارات الملفات</h2>
          <p>أنشئ نوع اختيار وخياراته، وحدد إن كان اختياراً واحداً أو متعددًا ومطلوباً أو اختيارياً.</p>
        </div>
        <button className="refresh-button" type="button" onClick={() => void loadGroups()} disabled={loading} aria-label="تحديث أنواع الاختيارات"><RefreshCw size={16} /></button>
      </div>

      {error && <p className="form-error" role="alert"><CircleAlert size={16} />{error}</p>}
      {message && <p className="form-success" role="status"><ShieldCheck size={16} />{message}</p>}

      {!draft && <button className="choice-manager-add" type="button" onClick={startNew}><Plus size={17} />إضافة نوع اختيار جديد</button>}

      {draft && (
        <form className="choice-manager-form" onSubmit={(event) => void saveGroup(event)}>
          <div className="choice-manager-form-heading">
            <h3>{editingId ? 'تعديل نوع الاختيار' : 'نوع اختيار جديد'}</h3>
            <button type="button" className="icon-button" onClick={closeDraft} aria-label="إلغاء التعديل"><X size={17} /></button>
          </div>
          <label className="field-label" htmlFor="choice-group-label">اسم الاختيار</label>
          <input id="choice-group-label" className="onboarding-input" value={draft.label} maxLength={80} onChange={(event) => setDraft({ ...draft, label: event.target.value })} placeholder="مثال: اهتمامات المشاهدة" />

          <div className="choice-manager-fields">
            <label className="field-label" htmlFor="choice-input-type">طريقة الاختيار</label>
            <select id="choice-input-type" className="onboarding-input" value={draft.inputType} onChange={(event) => setDraft({ ...draft, inputType: event.target.value as InputType })}>
              <option value="single">اختيار واحد</option>
              <option value="multiple">اختيارات متعددة</option>
            </select>
            <label className="choice-manager-check"><input type="checkbox" checked={draft.required} onChange={(event) => setDraft({ ...draft, required: event.target.checked })} /><span>إجباري على المستخدم</span></label>
            <label className="choice-manager-check"><input type="checkbox" checked={draft.active} onChange={(event) => setDraft({ ...draft, active: event.target.checked })} /><span>إظهاره في التسجيل</span></label>
          </div>

          <div className="choice-manager-options-heading"><span>الخيارات المتاحة</span><small>حتى 40 خياراً</small></div>
          <div className="choice-manager-options">
            {draft.options.map((option, index) => (
              <div className="choice-manager-option" key={option.id}>
                <label className="sr-only" htmlFor={`choice-option-${option.id}`}>الخيار {index + 1}</label>
                <input id={`choice-option-${option.id}`} className="onboarding-input" value={option.label} maxLength={80} onChange={(event) => updateOption(option.id, event.target.value)} placeholder={`الخيار ${index + 1}`} />
                <button type="button" className="icon-button choice-remove-option" disabled={draft.options.length <= 1} onClick={() => setDraft({ ...draft, options: draft.options.filter((item) => item.id !== option.id) })} aria-label={`حذف الخيار ${index + 1}`}><X size={16} /></button>
              </div>
            ))}
          </div>
          <div className="choice-manager-actions">
            <button type="button" className="secondary-auth-button" disabled={draft.options.length >= 40} onClick={() => setDraft({ ...draft, options: [...draft.options, newOption()] })}><Plus size={15} />إضافة خيار</button>
            <button type="submit" className="approve-button" disabled={saving}><Save size={16} />{saving ? 'جارٍ الحفظ…' : 'حفظ نوع الاختيار'}</button>
          </div>
        </form>
      )}

      <div className="choice-manager-list">
        {loading ? <p className="empty-state">جارٍ تحميل أنواع الاختيارات…</p> : groups.length === 0 ? <p className="empty-state">لم تُضف أنواع اختيارات بعد.</p> : groups.map((group) => (
          <article className="choice-manager-card" key={group.id}>
            <div className="choice-manager-card-top">
              <div><h3>{group.label_ar}</h3><p>{group.options.length} خيارات · {group.input_type === 'single' ? 'اختيار واحد' : 'اختيارات متعددة'}</p></div>
              <span className={`choice-manager-status ${group.is_active ? 'is-active' : ''}`}>{group.is_active ? 'نشط' : 'موقوف'}</span>
            </div>
            <div className="choice-manager-tags">
              <span className={group.is_required ? 'required-tag' : 'optional-tag'}>{group.is_required ? 'إجباري' : 'اختياري'}</span>
              {group.options.map((option) => <span key={option.id} className="choice-manager-tag">{option.label}</span>)}
            </div>
            <button type="button" className="choice-manager-edit" onClick={() => startEdit(group)}><Pencil size={14} />تعديل</button>
          </article>
        ))}
      </div>
    </section>
  );
}
