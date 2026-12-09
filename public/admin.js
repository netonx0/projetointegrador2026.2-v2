const $ = (id) => document.getElementById(id);
let supabaseClient, accessToken, currentPage = 1, currentUsers = [], hasMore = false;
const perPage = 50;

function status(message, kind = "") { const node = $("admin-status"); node.textContent = message; node.className = `admin-status ${kind}`.trim(); }
function loginStatus(message, kind = "") { const node = $("login-status"); node.textContent = message; node.className = `admin-status ${kind}`.trim(); }
function dateLabel(value) {
  if (!value) return "Nunca";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : new Intl.DateTimeFormat("pt-BR", { dateStyle: "medium" }).format(date);
}
function accountState(user) {
  if (user.banned_until && new Date(user.banned_until).getTime() > Date.now()) return "blocked";
  return user.confirmed_at ? "active" : "pending";
}
function setMetrics(users) {
  $("metric-total").textContent = users.length;
  $("metric-confirmed").textContent = users.filter(user => user.confirmed_at).length;
  $("metric-blocked").textContent = users.filter(user => accountState(user) === "blocked").length;
}
function renderUsers() {
  const query = $("user-search").value.trim().toLocaleLowerCase("pt-BR");
  const users = currentUsers.filter(user => `${user.full_name || ""} ${user.email || ""}`.toLocaleLowerCase("pt-BR").includes(query));
  const body = $("users-body"); body.replaceChildren();
  for (const user of users) {
    const state = accountState(user); const row = document.createElement("tr");
    const identity = document.createElement("td");
    const name = document.createElement("span"); name.className = "user-name"; name.textContent = user.full_name || "Sem nome";
    const email = document.createElement("span"); email.className = "user-email"; email.textContent = user.email || "E-mail indisponível";
    identity.append(name, email);
    const created = document.createElement("td"); created.textContent = dateLabel(user.created_at);
    const lastSignIn = document.createElement("td"); lastSignIn.textContent = dateLabel(user.last_sign_in_at);
    const stateCell = document.createElement("td");
    const pill = document.createElement("span"); pill.className = `status-pill ${state}`; pill.textContent = state === "blocked" ? "Bloqueado" : state === "pending" ? "E-mail pendente" : "Ativo"; stateCell.append(pill);
    const actionCell = document.createElement("td");
    const action = document.createElement("button"); action.type = "button"; action.className = `user-action ${state === "blocked" ? "" : "block"}`;
    action.textContent = state === "blocked" ? "Reativar" : "Bloquear";
    action.disabled = state === "pending";
    action.title = state === "pending" ? "O e-mail precisa ser confirmado antes de gerenciar o acesso" : "";
    action.addEventListener("click", () => updateUser(user, state === "blocked" ? "unblock" : "block", action));
    actionCell.append(action); row.append(identity, created, lastSignIn, stateCell, actionCell); body.append(row);
  }
  $("empty-state").hidden = users.length > 0;
  $("page-label").textContent = `${currentUsers.length} conta${currentUsers.length === 1 ? "" : "s"} carregada${currentUsers.length === 1 ? "" : "s"}`;
  $("page-number").textContent = `Página ${currentPage}`;
  $("prev-page").disabled = currentPage <= 1;
  $("next-page").disabled = !hasMore;
  setMetrics(currentUsers);
}
async function api(path, options = {}) {
  const response = await fetch(path, { ...options, cache: "no-store", headers: { "Authorization": `Bearer ${accessToken}`, ...(options.body ? { "Content-Type": "application/json" } : {}), ...(options.headers || {}) } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Não consegui concluir a solicitação.");
  return data;
}
async function loadUsers() {
  status("Carregando usuários…");
  try {
    const result = await api(`/api/admin/users?page=${currentPage}&per_page=${perPage}`);
    currentUsers = result.users || []; hasMore = Boolean(result.has_more); renderUsers(); status("Lista atualizada.", "success");
  } catch (error) { status(error.message, "error"); }
}
async function updateUser(user, actionName, button) {
  const word = actionName === "block" ? "bloquear" : "reativar";
  if (!window.confirm(`Deseja ${word} o acesso de ${user.email}? ${actionName === "block" ? "O bloqueio pode ser desfeito depois." : "A conta poderá entrar novamente."}`)) return;
  button.disabled = true;
  try {
    await api("/api/admin/users", { method: "POST", body: JSON.stringify({ user_id: user.id, action: actionName }) });
    status(actionName === "block" ? "Acesso bloqueado." : "Acesso reativado.", "success");
    await loadUsers();
  } catch (error) { button.disabled = false; status(error.message, "error"); }
}
async function submitAdminLogin(event) {
  event.preventDefault();
  const button = $("admin-login-submit");
  button.disabled = true;
  loginStatus("Verificando sua conta…");
  try {
    const { data, error } = await supabaseClient.auth.signInWithPassword({
      email: $("admin-email").value.trim(),
      password: $("admin-password").value
    });
    if (error || !data.session) throw new Error("E-mail ou senha inválidos.");
    accessToken = data.session.access_token;
    try {
      await api("/api/admin/users?check=1");
    } catch {
      await supabaseClient.auth.signOut();
      accessToken = null;
      throw new Error("Este e-mail não tem autorização para administrar o aplicativo.");
    }
    $("admin-login").hidden = true;
    $("admin-console").hidden = false;
    $("admin-password").value = "";
    await loadUsers();
  } catch (error) {
    loginStatus(error.message || "Não foi possível entrar no painel.", "error");
    $("admin-password").value = "";
  } finally {
    button.disabled = false;
  }
}
async function boot() {
  document.querySelectorAll("[data-brand]").forEach(el => el.textContent = window.APP_CONFIG?.brandName || "Assistente de Plantas com IA");
  try {
    const configResponse = await fetch("/api", { cache: "no-store" }); const config = await configResponse.json();
    if (!configResponse.ok) throw new Error("Não consegui conectar ao aplicativo.");
    supabaseClient = window.supabase.createClient(config.supabase_url, config.supabase_public_key || config.supabase_publishable_key || config.supabase_anon_key, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
    });
    loginStatus("Faça login novamente com o e-mail autorizado.");
  } catch (error) { loginStatus(error.message || "Não consegui conectar ao aplicativo.", "error"); }
}

$("admin-login-form").addEventListener("submit", submitAdminLogin);
$("user-search").addEventListener("input", renderUsers);
$("prev-page").addEventListener("click", () => { if (currentPage > 1) { currentPage -= 1; loadUsers(); } });
$("next-page").addEventListener("click", () => { if (hasMore) { currentPage += 1; loadUsers(); } });
window.addEventListener("pageshow", async event => {
  if (!event.persisted || !supabaseClient) return;
  await supabaseClient.auth.signOut();
  accessToken = null;
  $("admin-console").hidden = true;
  $("admin-login").hidden = false;
  $("admin-login-form").reset();
  loginStatus("Por segurança, entre novamente para abrir o painel.");
});
boot();

