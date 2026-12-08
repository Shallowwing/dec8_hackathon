// Admin page: designate question sources and import verified questions.
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

interface Stats {
  total: number;
  bySubject: Record<string, number>;
  byCurriculum: Record<string, number>;
  byDifficulty: Record<string, number>;
  bySource: Record<string, number>;
}
interface State {
  settings: { sourceIds: string[] | null; curriculum: string | null; subjects: string[] | null };
  configErrors: string[];
  sources: Array<{ id: string; name: string; kind: string; loaded: number; rejected: number; error?: string }>;
  rejected: Array<{ sourceId: string; id?: string; errors: string[] }>;
  all: Stats;
  eligible: Stats;
}

let token = sessionStorage.getItem('aa-admin') ?? '';

async function api(path: string, body?: unknown): Promise<any> {
  const res = await fetch(`/admin/api/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'x-admin-token': token, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
  if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
  return json;
}

function checks(el: HTMLElement, items: Array<[string, string]>, selected: string[] | null): void {
  el.innerHTML = items
    .map(([v, label]) => `<label><input type="checkbox" value="${esc(v)}" ${selected?.includes(v) ? 'checked' : ''}/> ${esc(label)}</label>`)
    .join('');
}
const checked = (el: HTMLElement) =>
  [...el.querySelectorAll<HTMLInputElement>('input:checked')].map((i) => i.value);

function render(s: State): void {
  $('panel').classList.remove('hidden');
  checks($('src-checks'), s.sources.map((x) => [x.id, `${x.name} (${x.loaded})`]), s.settings.sourceIds);
  const cur = $<HTMLSelectElement>('curriculum');
  cur.innerHTML =
    '<option value="">Any curriculum</option>' +
    Object.entries(s.all.byCurriculum).map(([c, n]) => `<option value="${esc(c)}">${esc(c)} (${n})</option>`).join('');
  cur.value = s.settings.curriculum ?? '';
  checks($('subj-checks'), Object.entries(s.all.bySubject).map(([k, n]) => [k, `${k} (${n})`]), s.settings.subjects);

  $('sources').innerHTML = `<table><tr><th>Source</th><th>Kind</th><th>Loaded</th><th>Rejected</th></tr>${s.sources
    .map(
      (x) =>
        `<tr><td>${esc(x.name)}<div class="muted">${esc(x.id)}</div></td><td>${x.kind}</td><td>${x.loaded}</td><td>${x.rejected}${
          x.error ? `<div class="err">${esc(x.error)}</div>` : ''
        }</td></tr>`,
    )
    .join('')}</table>`;
  const e = s.eligible;
  $('eligible').innerHTML = `<b class="${e.total ? 'ok' : 'err'}">${e.total} questions available to rounds</b> · ${Object.entries(
    e.bySubject,
  )
    .map(([k, n]) => `${esc(k)} ${n}`)
    .join(' · ')} · difficulty ${['1', '2', '3'].map((d) => `${d}: ${e.byDifficulty[d] ?? 0}`).join(', ')}`;
  $('config-errors').innerHTML = s.configErrors.map(esc).join('<br>');
  $('rejected').innerHTML = s.rejected.length
    ? s.rejected.map((r) => `<div><b>${esc(r.sourceId)}:${esc(r.id ?? '?')}</b> ${r.errors.map(esc).join('; ')}</div>`).join('')
    : 'None.';
}

async function refresh(): Promise<void> {
  render(await api('state'));
}

$<HTMLFormElement>('login').onsubmit = async (e) => {
  e.preventDefault();
  token = $<HTMLInputElement>('token').value.trim();
  try {
    await refresh();
    sessionStorage.setItem('aa-admin', token);
    $('login-msg').textContent = '';
  } catch (err) {
    $('login-msg').textContent = (err as Error).message;
  }
};

$('save').onclick = async () => {
  try {
    render(
      await api('settings', {
        sourceIds: checked($('src-checks')),
        subjects: checked($('subj-checks')),
        curriculum: $<HTMLSelectElement>('curriculum').value || null,
      }),
    );
    $('save-msg').textContent = 'Saved. Applies to the next question asked.';
  } catch (err) {
    $('save-msg').textContent = (err as Error).message;
  }
};

$('reload').onclick = async () => {
  try {
    render(await api('reload', {}));
    $('save-msg').textContent = 'Reloaded.';
  } catch (err) {
    $('save-msg').textContent = (err as Error).message;
  }
};

$('import').onclick = async () => {
  const msg = $('import-msg');
  let body: unknown;
  try {
    body = JSON.parse($<HTMLTextAreaElement>('import-text').value);
  } catch {
    msg.innerHTML = '<span class="err">That is not valid JSON.</span>';
    return;
  }
  try {
    const r = await api('import', body);
    msg.innerHTML = `<span class="ok">${r.report.accepted} added, ${r.report.replaced} replaced</span>${
      r.report.rejected.length ? ` · <span class="err">${r.report.rejected.length} rejected</span>` : ''
    }`;
    $('import-errors').innerHTML = r.report.rejected
      .map((x: { index: number; id?: string; errors: string[] }) => `<div class="err">#${x.index} ${esc(x.id ?? '')}: ${x.errors.map(esc).join('; ')}</div>`)
      .join('');
    render(r.state);
  } catch (err) {
    msg.innerHTML = `<span class="err">${esc((err as Error).message)}</span>`;
  }
};

if (token) refresh().catch(() => sessionStorage.removeItem('aa-admin'));
