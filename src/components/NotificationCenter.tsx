import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bell, CheckCheck, CircleAlert, X } from 'lucide-react';
import { supabase } from '../lib/supabase';

type Notice = { id: string; notification_type: string; title: string; body: string; data: Record<string, unknown>; read_at: string | null; created_at: string };

export function NotificationCenter({ userId }: { userId: string }) {
  const [items, setItems] = useState<Notice[]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const unread = items.filter((item) => !item.read_at).length;

  const load = useCallback(async () => {
    if (!supabase) return;
    const { data } = await supabase.rpc('get_qamar_notifications', { p_limit: 50 });
    setItems((data ?? []) as Notice[]);
  }, []);

  useEffect(() => {
    void load();
    const client = supabase;
    if (!client) return;
    const channel = client.channel(`qamar-notifications-${userId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'qamar_notifications', filter: `recipient_user_id=eq.${userId}` }, (payload) => {
        setItems((current) => [payload.new as Notice, ...current].slice(0, 50));
      }).subscribe();
    return () => { void client.removeChannel(channel); };
  }, [load, userId]);

  async function markOne(item: Notice) {
    if (!supabase || item.read_at) return;
    await supabase.rpc('mark_qamar_notification_read', { p_notification_id: item.id });
    setItems((current) => current.map((entry) => entry.id === item.id ? { ...entry, read_at: new Date().toISOString() } : entry));
  }

  async function markAll() {
    if (!supabase || unread === 0) return;
    setBusy(true); await supabase.rpc('mark_all_qamar_notifications_read');
    setItems((current) => current.map((item) => ({ ...item, read_at: item.read_at ?? new Date().toISOString() })));
    setBusy(false);
  }

  return <div className="qnotification-center" dir="rtl">
    <button className="qapp-icon-button qnotification-trigger" type="button" onClick={() => { setOpen((value) => !value); if (!open) void load(); }} aria-label={`الإشعارات${unread ? `، ${unread} غير مقروءة` : ''}`} aria-expanded={open}>
      <Bell size={19} />{unread > 0 && <span className="qnotification-badge">{unread > 9 ? '9+' : unread}</span>}
    </button>
    {open && createPortal(<>
      <button className="qnotification-dismiss" type="button" aria-label="إغلاق الإشعارات" onClick={() => setOpen(false)} />
      <section className="qnotification-panel" aria-label="الإشعارات" dir="rtl">
        <header><div><strong>الإشعارات</strong><small>{unread ? `${unread} غير مقروءة` : 'كل شيء محدث'}</small></div><button type="button" onClick={() => void markAll()} disabled={busy || unread === 0}><CheckCheck size={15} /> قراءة الكل</button><button type="button" className="qnotification-close" onClick={() => setOpen(false)} aria-label="إغلاق الإشعارات"><X size={17} /></button></header>
        {items.length === 0 ? <div className="qnotification-empty"><Bell size={24} /><p>مفيش إشعارات جديدة دلوقتي.</p></div> : <div className="qnotification-list">{items.map((item) => <button className={`qnotification-item${item.read_at ? '' : ' is-unread'}`} type="button" key={item.id} onClick={() => void markOne(item)}><span className="qnotification-dot" /><span><strong>{item.title}</strong><small>{item.body}</small><time>{formatDate(item.created_at)}</time></span></button>)}</div>}
        <p className="qnotification-safe"><CircleAlert size={13} /> الإشعارات داخل التطبيق فقط ولا تعرض بيانات الطفل الحساسة.</p>
      </section>
    </>, document.body)}
  </div>;
}

function formatDate(value: string) {
  return new Date(value).toLocaleString('ar-SA', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}
