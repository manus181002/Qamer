import { useCallback, useEffect, useState } from 'react';
import { Banknote, CircleAlert, Clock3, History, RefreshCw, Search, ShieldCheck, WalletCards } from 'lucide-react';
import { adminSupabase } from '../lib/adminSupabase';

type WalletAccount = { owner_id: string; display_name: string; phone: string | null; created_at: string; wallet_balance_sar: number };
type TopupRequest = { request_id: string; owner_id: string; display_name: string; phone: string | null; amount_sar: number; request_note: string | null; status: string; created_at: string; reviewed_at: string | null };
type WalletEvent = { event_id: string; account_id: string | null; account_name: string; phone: string | null; action: string; amount_sar: number; previous_balance_sar: number; new_balance_sar: number; note: string | null; created_at: string };
type RequestFilter = 'pending' | 'approved' | 'rejected' | 'all';
const PAGE_SIZE = 25;
const requestFilters: { value: RequestFilter; label: string }[] = [
  { value: 'pending', label: 'بانتظار المراجعة' },
  { value: 'approved', label: 'مقبولة' },
  { value: 'rejected', label: 'مرفوضة' },
  { value: 'all', label: 'الكل' },
];

export function AdminWalletManagement() {
  const [search, setSearch] = useState('');
  const [accounts, setAccounts] = useState<WalletAccount[]>([]);
  const [selected, setSelected] = useState<WalletAccount | null>(null);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [requests, setRequests] = useState<TopupRequest[]>([]);
  const [requestFilter, setRequestFilter] = useState<RequestFilter>('pending');
  const [requestPage, setRequestPage] = useState(0);
  const [requestHasNext, setRequestHasNext] = useState(false);
  const [events, setEvents] = useState<WalletEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadAccounts = useCallback(async (term: string) => {
    if (!adminSupabase || term.trim().length < 2) { setAccounts([]); return; }
    setLoading(true); setError('');
    const { data, error: rpcError } = await adminSupabase.rpc('admin_search_qamar_wallet_accounts', { p_search: term.trim(), p_limit: 20 });
    if (rpcError) { setAccounts([]); setError('تعذر البحث عن الحسابات. تحقق من تحديث صلاحيات المحفظة.'); }
    else setAccounts((data ?? []) as WalletAccount[]);
    setLoading(false);
  }, []);

  const loadRequests = useCallback(async () => {
    if (!adminSupabase) return;
    setLoading(true); setError('');
    const { data, error: rpcError } = await adminSupabase.rpc('get_qamar_admin_topup_requests', {
      p_status: requestFilter, p_limit: PAGE_SIZE + 1, p_offset: requestPage * PAGE_SIZE,
    });
    if (rpcError) { setRequests([]); setRequestHasNext(false); setError('تعذر تحميل طلبات الشحن. تحقق من تطبيق تحديث قاعدة البيانات.'); }
    else {
      const rows = (data ?? []) as TopupRequest[];
      setRequests(rows.slice(0, PAGE_SIZE));
      setRequestHasNext(rows.length > PAGE_SIZE);
    }
    setLoading(false);
  }, [requestFilter, requestPage]);

  const loadEvents = useCallback(async () => {
    if (!adminSupabase) return;
    const { data, error: rpcError } = await adminSupabase.rpc('get_qamar_admin_wallet_events', { p_limit: 25, p_offset: 0 });
    if (!rpcError) setEvents((data ?? []) as WalletEvent[]);
  }, []);

  useEffect(() => { const timer = window.setTimeout(() => void loadAccounts(search), 250); return () => window.clearTimeout(timer); }, [search, loadAccounts]);
  useEffect(() => { void loadRequests(); }, [loadRequests]);
  useEffect(() => { void loadEvents(); }, [loadEvents]);

  function selectRequestFilter(value: RequestFilter) { setRequestFilter(value); setRequestPage(0); }

  async function credit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!adminSupabase || !selected) return;
    const parsedAmount = Number(amount);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0 || parsedAmount > 100000 || reason.trim().length < 4) {
      setError('أدخل مبلغًا أكبر من صفر وحتى 100,000 ر.س، وسببًا من 4 أحرف على الأقل.'); return;
    }
    const formatted = parsedAmount.toLocaleString('ar-SA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (!window.confirm(`تأكيد إضافة ${formatted} ر.س إلى محفظة ${selected.display_name}؟ سيُسجل المنفذ والسبب ورصيد ما قبل وبعد العملية.`)) return;
    setBusy(true); setError(''); setNotice('');
    const { error: rpcError } = await adminSupabase.rpc('admin_credit_qamar_wallet', {
      p_owner_id: selected.owner_id, p_amount_sar: parsedAmount, p_note: reason.trim(),
    });
    setBusy(false);
    if (rpcError) { setError('لم تتم إضافة الرصيد. تحقق من صلاحية المحفظة والمبلغ ثم أعد المحاولة.'); return; }
    setNotice(`تمت إضافة ${formatted} ر.س إلى ${selected.display_name} وتسجيل العملية في سجل التدقيق.`);
    setSelected(null); setAmount(''); setReason('');
    await Promise.all([loadAccounts(search), loadEvents()]);
  }

  async function review(request: TopupRequest, approve: boolean) {
    if (!adminSupabase) return;
    const action = approve ? 'اعتماد' : 'رفض';
    if (!window.confirm(`هل تريد ${action} طلب ${Number(request.amount_sar).toLocaleString('ar-SA')} ر.س من ${request.display_name}؟ ${approve ? 'سيضاف المبلغ للمحفظة مرة واحدة.' : 'لن يتغير الرصيد.'}`)) return;
    setBusy(true); setError(''); setNotice('');
    const { error: rpcError } = await adminSupabase.rpc('admin_review_qamar_topup', {
      p_request_id: request.request_id, p_approve: approve, p_note: `مراجعة طلب شحن من لوحة الإدارة: ${action}`,
    });
    setBusy(false);
    if (rpcError) { setError('تعذر حفظ المراجعة. قد يكون الطلب عولج من جلسة أخرى. حدّث القائمة.'); return; }
    setNotice(approve ? 'تم اعتماد الطلب وإضافة المبلغ للمحفظة مرة واحدة.' : 'تم رفض طلب الشحن؛ لم يتغير رصيد الحساب.');
    await Promise.all([loadRequests(), loadEvents(), loadAccounts(search)]);
  }

  const actionLabel: Record<string, string> = { manual_credit: 'شحن يدوي', topup_approved: 'اعتماد طلب شحن', topup_rejected: 'رفض طلب شحن' };
  return <section className="admin-wallet-workspace" dir="rtl" aria-labelledby="wallet-admin-heading">
    <div className="workspace-heading">
      <div className="workspace-icon admin-workspace-icon"><WalletCards size={21} /></div>
      <div><span className="eyebrow">إدارة الرصيد بأثر تدقيقي</span><h2 id="wallet-admin-heading">المحافظ وطلبات الشحن</h2><p>ابحث بالاسم أو الهاتف، نفّذ شحنًا موثقًا، أو راجع طلبات المستخدمين.</p></div>
      <button className="refresh-button" type="button" onClick={() => void Promise.all([loadRequests(), loadEvents(), loadAccounts(search)])} disabled={loading} aria-label="تحديث المحفظة"><RefreshCw size={16} /></button>
    </div>
    {error && <p className="form-error" role="alert"><CircleAlert size={16} />{error}</p>}
    {notice && <p className="form-success" role="status"><ShieldCheck size={16} />{notice}</p>}

    <div className="wallet-admin-grid">
      <section className="admin-wallet-card" aria-labelledby="wallet-search-heading">
        <div className="wallet-card-heading"><Search size={18} /><div><h3 id="wallet-search-heading">إضافة رصيد لحساب</h3><p>اكتب اسم الحساب أو رقم الهاتف. تظهر نتائج محدودة وآمنة.</p></div></div>
        <label className="admin-wallet-search"><span className="sr-only">بحث بالاسم أو رقم الهاتف</span><Search size={17} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="الاسم أو رقم الهاتف…" autoComplete="off" /></label>
        {search.trim().length < 2 ? <p className="empty-state">ابدأ بكتابة حرفين على الأقل للبحث.</p> : loading ? <p className="empty-state">جارٍ البحث…</p> : accounts.length === 0 ? <p className="empty-state">لا توجد حسابات مطابقة.</p> : <div className="wallet-account-results">{accounts.map((account) => <article key={account.owner_id} className="wallet-account-result">
          <div><strong>{account.display_name}</strong><span dir="ltr">{account.phone || 'لا يوجد رقم هاتف'}</span><small>الرصيد الحالي: {Number(account.wallet_balance_sar).toLocaleString('ar-SA', { minimumFractionDigits: 2 })} ر.س</small></div>
          <button className="primary-button wallet-credit-open" type="button" onClick={() => { setSelected(account); setAmount(''); setReason(''); setError(''); }}>شحن الحساب</button>
        </article>)}</div>}
      </section>

      <section className="admin-wallet-card" aria-labelledby="topup-queue-heading">
        <div className="wallet-card-heading"><Clock3 size={18} /><div><h3 id="topup-queue-heading">طلبات الشحن الواردة</h3><p>الموافقة تغيّر رصيد المحفظة وتُقفل الطلب ذريًا.</p></div></div>
        <div className="admin-filter-row wallet-filter-row" role="group" aria-label="تصفية طلبات الشحن">{requestFilters.map((filter) => <button key={filter.value} className={`select-chip ${requestFilter === filter.value ? 'selected' : ''}`} type="button" aria-pressed={requestFilter === filter.value} onClick={() => selectRequestFilter(filter.value)}>{filter.label}</button>)}</div>
        {requests.length === 0 ? <p className="empty-state">{loading ? 'جارٍ تحميل الطلبات…' : 'لا توجد طلبات بهذا التصنيف.'}</p> : <div className="admin-topup-list">{requests.map((request) => <article className="admin-topup-request" key={request.request_id}>
          <div className="admin-topup-main"><div><strong>{request.display_name}</strong><span dir="ltr">{request.phone || 'لا يوجد رقم هاتف'}</span></div><b>{Number(request.amount_sar).toLocaleString('ar-SA', { minimumFractionDigits: 2 })} ر.س</b></div>
          <p>{request.request_note || 'لم يضف صاحب الحساب ملاحظة.'}</p><small>أُرسل {new Date(request.created_at).toLocaleString('ar-EG')}</small>
          {request.status === 'pending' && <div className="review-actions"><button className="approve-button" type="button" disabled={busy} onClick={() => void review(request, true)}><ShieldCheck size={15} />اعتماد وإضافة</button><button className="reject-button" type="button" disabled={busy} onClick={() => void review(request, false)}>رفض الطلب</button></div>}
          {request.status !== 'pending' && <span className={`admin-status-pill ${request.status === 'approved' ? 'is-active' : 'is-suspended'}`}>{request.status === 'approved' ? 'معتمد' : request.status === 'rejected' ? 'مرفوض' : 'ملغى'}</span>}
        </article>)}</div>}
        <div className="admin-pagination"><button className="secondary-auth-button" type="button" onClick={() => setRequestPage((page) => Math.max(0, page - 1))} disabled={requestPage === 0 || loading}>السابق</button><span>صفحة {requestPage + 1} · {requests.length} طلبًا</span><button className="secondary-auth-button" type="button" onClick={() => setRequestPage((page) => page + 1)} disabled={!requestHasNext || loading}>التالي</button></div>
      </section>
    </div>

    <section className="admin-wallet-card wallet-audit-card" aria-labelledby="wallet-audit-heading">
      <div className="wallet-card-heading"><History size={18} /><div><h3 id="wallet-audit-heading">سجل عمليات الرصيد الأخيرة</h3><p>يشمل منفّذ الإجراء في سجل الخادم، الحساب، المبلغ، الرصيد قبل وبعد، والسبب.</p></div></div>
      {events.length === 0 ? <p className="empty-state">لا توجد عمليات مالية مسجلة بعد.</p> : <div className="wallet-audit-list">{events.map((event) => <article className="wallet-audit-row" key={event.event_id}>
        <div><strong>{event.account_name}</strong><span dir="ltr">{event.phone || 'حساب غير نشط'}</span><small>{new Date(event.created_at).toLocaleString('ar-EG')}{event.note ? ` · ${event.note}` : ''}</small></div>
        <div className="wallet-audit-values"><b>{actionLabel[event.action] || event.action}</b><span>+{Number(event.amount_sar).toLocaleString('ar-SA', { minimumFractionDigits: 2 })} ر.س</span><small>{Number(event.previous_balance_sar).toLocaleString('ar-SA')} ← {Number(event.new_balance_sar).toLocaleString('ar-SA')} ر.س</small></div>
      </article>)}</div>}
    </section>

    {selected && <div className="qedu-modal-backdrop" role="presentation"><form className="qedu-modal admin-wallet-credit-modal" onSubmit={(event) => void credit(event)}>
      <span className="qedu-modal-icon"><Banknote size={22} /></span><h2>تأكيد شحن رصيد</h2><p>{selected.display_name} · <span dir="ltr">{selected.phone || 'لا يوجد رقم هاتف'}</span></p><div className="admin-restriction-current"><strong>الرصيد الحالي</strong><span>{Number(selected.wallet_balance_sar).toLocaleString('ar-SA', { minimumFractionDigits: 2 })} ر.س</span></div>
      <label className="field-label" htmlFor="wallet-credit-amount">المبلغ بالريال السعودي</label><input id="wallet-credit-amount" className="onboarding-input" type="number" inputMode="decimal" min="0.01" max="100000" step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} required />
      <label className="field-label" htmlFor="wallet-credit-reason">سبب الشحن — مطلوب للتدقيق</label><textarea id="wallet-credit-reason" className="onboarding-input video-description-input" value={reason} onChange={(event) => setReason(event.target.value)} minLength={4} maxLength={500} required placeholder="مثال: تسوية دفعة خارجية موثقة" />
      <p className="admin-wallet-warning">سيتم تسجيل العملية نهائيًا في سجل الحركات. راجع الحساب والمبلغ قبل التأكيد.</p>
      <div className="qedu-modal-actions"><button className="primary-button" type="submit" disabled={busy}>{busy ? 'جارٍ تنفيذ الشحن…' : 'تأكيد إضافة الرصيد'}</button><button className="secondary-auth-button" type="button" disabled={busy} onClick={() => setSelected(null)}>إلغاء</button></div>
    </form></div>}
  </section>;
}
