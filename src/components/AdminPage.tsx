import { useEffect, useState, type FormEvent } from "react";
import { ArrowDownLeft, ArrowUpRight, Check, ChevronRight, Clock3, Image, Inbox, LogOut, Phone, RefreshCw, ShieldCheck, Trash2 } from "lucide-react";

type Lead = {
  id: string;
  name?: string;
  phone: string;
  created_at: string;
  status: string;
  photo_name?: string;
  telegram_status?: string;
};

const telegramLabels: Record<string, string> = {
  sent: "доставлено",
  pending: "ожидает доставки",
  failed: "ошибка доставки",
};

async function fetchLeads(signal?: AbortSignal): Promise<Lead[] | null> {
  const response = await fetch("/api/admin/leads", { signal });
  if (response.status === 401) return null;
  if (!response.ok) throw new Error("Не удалось загрузить заявки.");
  return response.json();
}

export function AdminPage() {
  const [leads, setLeads] = useState<Lead[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<"all" | "new" | "closed">("all");

  useEffect(() => {
    const request = new AbortController();
    void fetchLeads(request.signal).then(result => {
      if (!request.signal.aborted) setLeads(result);
    }).catch(() => {
      if (!request.signal.aborted) setError("Не удалось загрузить панель. Попробуйте обновить страницу.");
    }).finally(() => {
      if (!request.signal.aborted) setLoading(false);
    });
    return () => request.abort();
  }, []);

  const run = async (operation: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try { await operation(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "Ошибка соединения."); }
    finally { setBusy(false); }
  };

  const login = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await run(async () => {
      const response = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: form.get("username"), password: form.get("password") }),
      });
      if (response.status === 401) throw new Error("Проверьте логин и пароль.");
      if (response.status === 429) throw new Error("Слишком много попыток. Попробуйте через 15 минут.");
      if (!response.ok) throw new Error("Не удалось войти. Попробуйте ещё раз.");
      const result = await fetchLeads();
      if (!result) throw new Error("Не удалось открыть сессию. Проверьте HTTPS и настройки cookie.");
      setLeads(result);
    });
  };

  const action = (id: string, kind: "close" | "delete") => run(async () => {
    const response = await fetch(`/api/admin/leads/${encodeURIComponent(id)}/${kind}`, { method: "POST" });
    if (response.status === 401) { setLeads(null); throw new Error("Сессия истекла. Войдите снова."); }
    if (!response.ok) throw new Error("Не удалось сохранить изменение.");
    setLeads(await fetchLeads());
  });

  const logout = () => run(async () => {
    const response = await fetch("/api/admin/logout", { method: "POST" });
    if (!response.ok && response.status !== 401) throw new Error("Не удалось выйти. Попробуйте ещё раз.");
    setLeads(null);
  });

  const newCount = leads?.filter(lead => lead.status !== "closed").length ?? 0;
  const closedCount = (leads?.length ?? 0) - newCount;
  const visibleLeads = leads?.filter(lead => filter === "all" || (filter === "closed" ? lead.status === "closed" : lead.status !== "closed"));

  return (
    <main className="admin-page">
      <div className="admin-shell" aria-busy={loading || busy}>
        <header className="admin-topbar">
          <a className="admin-brand" href="/"><span className="admin-brand-mark"><ArrowDownLeft size={20} /></span><span>МЯГКИЕ ОКНА<small>МОСКОВСКАЯ ОБЛАСТЬ</small></span></a>
          {leads && <button className="admin-logout" type="button" disabled={busy} onClick={logout}><LogOut size={17} /> <span>Выйти</span></button>}
        </header>
        {loading ? <div className="admin-loading" role="status">Загружаем панель…</div> : !leads ? (
          <section className="admin-login-card">
            <div className="admin-login-icon"><ShieldCheck size={26} /></div>
            <p className="admin-eyebrow">ПАНЕЛЬ УПРАВЛЕНИЯ</p>
            <h1>С возвращением</h1>
            <p className="admin-login-copy">Войдите, чтобы посмотреть заявки с сайта.</p>
            {error && <p className="form-status" role="alert">{error}</p>}
            <form className="admin-form" onSubmit={login}>
              <label>Логин<input name="username" autoComplete="username" placeholder="Введите логин" required /></label>
              <label>Пароль<input name="password" type="password" autoComplete="current-password" placeholder="Введите пароль" required /></label>
              <button className="admin-primary" disabled={busy}>Войти в панель <ArrowUpRight size={18} /></button>
            </form>
          </section>
        ) : (
          <section className="admin-dashboard">
            <div className="admin-heading"><div><p className="admin-eyebrow">ПАНЕЛЬ УПРАВЛЕНИЯ</p><h1>Заявки<span>.</span></h1><p>Все обращения с сайта в одном месте</p></div><button className="admin-refresh" type="button" disabled={busy} onClick={() => run(async () => setLeads(await fetchLeads()))}><RefreshCw size={17} /> Обновить</button></div>
            {error && <p className="form-status" role="alert">{error}</p>}
            <div className="admin-stats" aria-label="Статистика заявок">
              <div><span>Всего заявок</span><strong>{leads.length.toString().padStart(2, "0")}</strong><Inbox size={19} /></div>
              <div><span>Новые</span><strong>{newCount.toString().padStart(2, "0")}</strong><ArrowUpRight size={19} /></div>
              <div><span>Закрытые</span><strong>{closedCount.toString().padStart(2, "0")}</strong><Check size={19} /></div>
            </div>
            <div className="admin-list-heading"><div><h2>Список заявок</h2><p>Нажмите на номер, чтобы позвонить</p></div><div className="admin-filters" aria-label="Фильтр заявок">{([["all", "Все"], ["new", "Новые"], ["closed", "Закрытые"]] as const).map(([value, label]) => <button key={value} type="button" className={filter === value ? "active" : ""} aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}</button>)}</div></div>
            <div className="admin-list">
              {visibleLeads?.length === 0 && <div className="admin-empty"><Inbox size={28} /><strong>Здесь пока пусто</strong><span>{leads.length ? "В этой категории нет заявок." : "Новые заявки появятся здесь."}</span></div>}
              {visibleLeads?.map(lead => (
                <article className="admin-lead" key={lead.id}>
                  <div className="admin-lead-main"><div className="admin-lead-avatar">{(lead.name?.trim()?.[0] || "З").toUpperCase()}</div><div className="admin-lead-person"><div className="admin-lead-title"><strong>{lead.name || "Имя не указано"}</strong><span className={`admin-status ${lead.status === "closed" ? "is-closed" : ""}`}>{lead.status === "closed" ? "Закрыта" : "Новая"}</span></div><a className="admin-phone" href={`tel:${lead.phone}`}><Phone size={15} />{lead.phone}</a></div><div className="admin-date"><Clock3 size={15} />{new Date(lead.created_at).toLocaleString("ru-RU", { timeZone: "Europe/Moscow", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })} МСК</div></div>
                  <div className="admin-lead-footer"><div className="admin-telegram">{lead.telegram_status && <span className={`admin-tg-dot ${lead.telegram_status}`} />} {lead.telegram_status ? `Telegram: ${telegramLabels[lead.telegram_status] || lead.telegram_status}` : "Без уведомления Telegram"}</div><div className="admin-lead-actions">
                    {lead.photo_name && <a href={`/api/admin/leads/${encodeURIComponent(lead.id)}/photo`} target="_blank" rel="noreferrer"><Image size={16} /> Фото <ChevronRight size={15} /></a>}
                    {lead.status !== "closed" && <button disabled={busy} onClick={() => { if (window.confirm("Закрыть заявку? Она будет автоматически удалена не позднее чем через 30 дней.")) void action(lead.id, "close"); }}><Check size={16} /> Закрыть</button>}
                    <button className="admin-delete" disabled={busy} onClick={() => { if (window.confirm("Удалить заявку и фото с сайта?")) void action(lead.id, "delete"); }}><Trash2 size={16} /> Удалить</button>
                  </div></div>
                </article>
              ))}
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
