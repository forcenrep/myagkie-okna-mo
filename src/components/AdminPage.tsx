import { useEffect, useState, type FormEvent } from "react";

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

  return (
    <main className="admin-page">
      <section className="admin-card" aria-busy={loading || busy}>
        <h1>{leads ? "Заявки" : "Панель заявок"}</h1>
        {error && <p className="form-status" role="alert">{error}</p>}
        {loading ? <p role="status">Загружаем панель…</p> : !leads ? (
          <form className="admin-form" onSubmit={login}>
            <label>Логин<input name="username" autoComplete="username" required /></label>
            <label>Пароль<input name="password" type="password" autoComplete="current-password" required /></label>
            <button className="button" disabled={busy}>Войти</button>
          </form>
        ) : (
          <>
            <div className="admin-actions">
              <button type="button" disabled={busy} onClick={() => run(async () => setLeads(await fetchLeads()))}>Обновить список</button>
              <button type="button" disabled={busy} onClick={logout}>Выйти</button>
            </div>
            <div className="admin-list">
              {leads.length === 0 && <p>Заявок нет.</p>}
              {leads.map(lead => (
                <article className="admin-lead" key={lead.id}>
                  <strong>{lead.name || "Имя не указано"}</strong>
                  <p>
                    <a href={`tel:${lead.phone}`}>{lead.phone}</a>{" · "}
                    {new Date(lead.created_at).toLocaleString("ru-RU", { timeZone: "Europe/Moscow" })}{" МСК · "}
                    {lead.status === "closed" ? "Закрыта" : "Новая"}
                    {lead.telegram_status && ` · Telegram: ${telegramLabels[lead.telegram_status] || lead.telegram_status}`}
                  </p>
                  <div className="admin-actions">
                    {lead.photo_name && <a href={`/api/admin/leads/${encodeURIComponent(lead.id)}/photo`} target="_blank" rel="noreferrer">Открыть фото</a>}
                    <button disabled={busy || lead.status === "closed"} onClick={() => action(lead.id, "close")}>Закрыть и запланировать удаление</button>
                    <button disabled={busy} onClick={() => {
                      if (window.confirm("Удалить заявку и фото с сайта?")) void action(lead.id, "delete");
                    }}>Удалить сейчас</button>
                  </div>
                </article>
              ))}
            </div>
          </>
        )}
      </section>
    </main>
  );
}
