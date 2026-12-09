/* Frontend: autenticação, histórico, uploads privados e interface do chat. */
const $ = (id) => document.getElementById(id);
const state = { supabase: null, supabaseUrl: null, user: null, session: null, conversations: [], currentId: null, image: null, audio: null, recorder: null, recordTimer: null, mode: "login", busy: false };
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_AUDIO_BYTES = 2_500_000;

function notify(message) {
  const box = $("notice"); box.textContent = message; box.classList.add("visible");
  clearTimeout(notify.timer); notify.timer = setTimeout(() => box.classList.remove("visible"), 3500);
}
function showAuth() { $("auth-screen").hidden = false; $("app-screen").hidden = true; }
function showApp() { $("auth-screen").hidden = true; $("app-screen").hidden = false; }
function escapeHtml(value) { return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" })[c]); }
function setMode(mode) {
  state.mode = mode; const signup = mode === "signup";
  $("tab-login").classList.toggle("active", !signup); $("tab-signup").classList.toggle("active", signup);
  $("name-field").hidden = !signup; $("phone-field").hidden = !signup;
  $("full-name").required = signup; $("phone").required = signup;
  $("password").autocomplete = signup ? "new-password" : "current-password";
  $("auth-title").textContent = signup ? "Crie sua conta" : "Entre na sua conta";
  $("auth-subtitle").textContent = signup ? "Comece sua jornada de descobertas." : "Continue suas descobertas sobre plantas.";
  $("auth-submit").innerHTML = signup ? 'Criar conta <span aria-hidden="true">↗</span>' : 'Entrar <span aria-hidden="true">↗</span>';
  $("auth-message").textContent = "";
}
async function submitAuth(event) {
  event.preventDefault(); const message = $("auth-message"), button = $("auth-submit");
  button.disabled = true; message.textContent = "";
  try {
    let result;
    if (state.mode === "signup") {
      const name = $("full-name").value.trim(); const phone = $("phone").value.trim();
      const phoneDigits = phone.replace(/\D/g, "");
      if (phoneDigits.length !== 10 && phoneDigits.length !== 11) throw new Error("Informe o DDD e o número completo do telefone.");
      result = await state.supabase.auth.signUp({ email: $("email").value.trim(), password: $("password").value, options: { data: { full_name: name, phone } } });
      if (result.error) throw result.error;
      if (!result.data.session) { message.className = "form-message success"; message.textContent = "Conta criada. Confirme seu e-mail e depois entre para continuar."; return; }
      state.session = result.data.session; state.user = result.data.user;
    } else {
      result = await state.supabase.auth.signInWithPassword({ email: $("email").value.trim(), password: $("password").value });
      if (result.error) throw result.error;
      state.session = result.data.session; state.user = result.data.user;
    }
    await startApp();
  } catch (error) { message.className = "form-message"; message.textContent = friendlyError(error); }
  finally { button.disabled = false; }
}
function friendlyError(error) {
  const msg = error?.message || "Algo deu errado. Tente novamente.";
  if (/invalid login credentials/i.test(msg)) return "E-mail ou senha incorretos.";
  if (/user already registered/i.test(msg)) return "Esse e-mail já tem uma conta. Entre em vez de criar outra.";
  if (/password/i.test(msg)) return "Use uma senha com pelo menos 8 caracteres.";
  return msg;
}
function userLabel() { return state.user?.user_metadata?.full_name || state.user?.email?.split("@")[0] || "Visitante"; }
async function startApp() {
  showApp(); const name = userLabel(); $("user-name").textContent = name; $("welcome-name").textContent = name.split(" ")[0].toLocaleUpperCase("pt-BR");
  $("user-email").textContent = state.user.email || ""; $("user-avatar").textContent = (name[0] || "V").toLocaleUpperCase("pt-BR");
  const adminLink = $("admin-link");
  try {
    const access = await fetch("/api/admin/users?check=1", { headers: { "Authorization": `Bearer ${state.session.access_token}` }, cache: "no-store" });
    adminLink.hidden = !access.ok;
  } catch { adminLink.hidden = true; }
  await loadConversations();
  if (state.currentId) await loadMessages(state.currentId); else showWelcome();
}
const db = () => state.supabase;
async function loadConversations() {
  const { data, error } = await db().from("conversations").select("id,title,updated_at").order("updated_at", { ascending: false }).limit(100);
  if (error) { notify("Não consegui carregar as conversas. Confira a configuração do Supabase."); return; }
  state.conversations = data || []; renderConversations();
  if (!state.conversations.some(c => c.id === state.currentId)) state.currentId = null;
}
function renderConversations() {
  const list = $("conversation-list"); list.replaceChildren();
  for (const conversation of state.conversations) {
    const row = document.createElement("div"); row.className = `conversation-item${conversation.id === state.currentId ? " active" : ""}`;
    const open = document.createElement("button"); open.type = "button"; open.className = "conversation-item"; open.style.cssText = "padding:0;background:transparent;flex:1;min-width:0";
    open.innerHTML = `<span class="chat-glyph">▤</span><span class="conversation-title">${escapeHtml(conversation.title)}</span>`;
    open.addEventListener("click", () => loadMessages(conversation.id));
    const del = document.createElement("button"); del.type = "button"; del.className = "conversation-delete"; del.title = "Excluir conversa e fotos"; del.setAttribute("aria-label", `Excluir ${conversation.title}`); del.textContent = "×";
    del.addEventListener("click", (event) => { event.stopPropagation(); deleteConversation(conversation.id); });
    row.append(open, del); list.append(row);
  }
}
function showWelcome() { $("welcome-view").hidden = false; $("messages-view").hidden = true; }
function showMessages() { $("welcome-view").hidden = true; $("messages-view").hidden = false; }
async function createConversation(title = "Nova conversa") {
  const { data, error } = await db().from("conversations").insert({ user_id: state.user.id, title }).select("id,title,updated_at").single();
  if (error) throw error; state.currentId = data.id; state.conversations.unshift(data); renderConversations();
  $("messages-view").replaceChildren(); showMessages(); return data.id;
}
async function loadMessages(id) {
  state.currentId = id; renderConversations();
  const { data, error } = await db().from("messages").select("id,role,content,image_path,provider,created_at").eq("conversation_id", id).order("created_at", { ascending: true }).limit(200);
  if (error) { notify("Não consegui abrir essa conversa."); return; }
  showMessages(); const view = $("messages-view"); view.replaceChildren();
  for (const message of data || []) await appendMessage(message, false);
  scrollMessages(); closeMobileMenu();
}
async function signedImage(path) {
  if (!path) return null;
  const { data } = await db().storage.from("plant-photos").createSignedUrl(path, 900);
  return data?.signedUrl || null;
}
async function signedAudio(path) {
  if (!path) return null;
  const { data } = await db().storage.from("plant-audios").createSignedUrl(path, 900);
  return data?.signedUrl || null;
}
async function appendMessage(message, scroll = true) {
  const view = $("messages-view"), article = document.createElement("article"); article.className = `message ${message.role}`;
  const icon = message.role === "assistant" ? "🌱" : escapeHtml((userLabel()[0] || "V").toUpperCase());
  const body = document.createElement("div"); body.className = "message-body";
  const label = message.role === "assistant" ? (message.provider === "openai" ? "Assistente · OpenAI" : "Assistente") : "Você";
  let photo = ""; if (message.image_path) { const url = await signedImage(message.image_path); if (url) photo = `<img class="message-photo" src="${escapeHtml(url)}" alt="Foto anexada à conversa">`; }
  let audio = ""; if (message.audio_path) { const url = await signedAudio(message.audio_path); if (url) audio = `<audio class="message-audio" controls preload="none" src="${escapeHtml(url)}">Seu navegador não reproduz este áudio.</audio>`; }
  body.innerHTML = `<div class="message-meta">${label}</div><div class="message-bubble">${photo}${audio}${escapeHtml(message.content).replace(/\n/g,"<br>")}</div>`;
  if (message.role === "assistant" && message.provider === "openai") { const source=document.createElement("div");source.className="message-source";source.textContent="Resposta gerada pelo provedor alternativo.";body.append(source); }
  article.innerHTML = `<div class="message-avatar">${icon}</div>`; article.append(body); view.append(article); if (scroll) scrollMessages();
}
function addTyping() { const item = document.createElement("article"); item.className = "message typing"; item.id = "typing-indicator"; item.innerHTML = '<div class="message-avatar">🌱</div><div class="message-body"><div class="message-meta">Preparando uma resposta</div><div class="message-bubble"><span class="typing-dots"><i></i><i></i><i></i></span></div></div>'; $("messages-view").append(item); scrollMessages(); }
function scrollMessages() { const v = $("messages-view"); requestAnimationFrame(() => { v.scrollTop = v.scrollHeight; }); }
function fileToDataUrl(file) { return new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(file); }); }
function selectImage(file) {
  if (!file) return;
  if (!new Set(["image/jpeg","image/png","image/webp"]).has(file.type)) { notify("Escolha uma imagem JPEG, PNG ou WebP."); return; }
  if (file.size > MAX_IMAGE_BYTES) { notify("A imagem deve ter até 5 MB."); return; }
  state.image = file; $("preview-image").src = URL.createObjectURL(file); $("preview-name").textContent = file.name; $("photo-preview").hidden = false; $("prompt-input").focus();
}
function clearImage() { state.image = null; $("photo-input").value = ""; $("photo-preview").hidden = true; $("preview-image").removeAttribute("src"); }
function selectAudio(file) {
  if (!file) return;
  const cleanType = (file.type || "").split(";")[0].trim().toLowerCase();
  const validTypes = new Set(["audio/webm","audio/wav","audio/x-wav","audio/mpeg","audio/mp3","audio/mp4","audio/x-m4a","audio/ogg","audio/flac","audio/m4a"]);
  if (!validTypes.has(cleanType)) { notify("Escolha um áudio WebM, WAV, MP3, M4A, OGG ou FLAC."); return; }
  if (file.size > MAX_AUDIO_BYTES) { notify("O áudio deve ter no máximo 2,5 MB nesta versão."); return; }
  clearAudio(false); state.audio = cleanType === file.type ? file : new File([file], file.name, { type: cleanType }); state.audioPreviewUrl = URL.createObjectURL(state.audio);
  $("audio-name").textContent = state.audio.name; $("audio-size").textContent = `${(state.audio.size / 1024).toFixed(0)} KB · pronto para transcrever`;
  $("audio-preview").hidden = false; $("prompt-input").focus();
}
function clearAudio(resetInput = true) {
  if (state.audioPreviewUrl) URL.revokeObjectURL(state.audioPreviewUrl);
  state.audioPreviewUrl = null; state.audio = null;
  if (resetInput) $("audio-input").value = "";
  $("audio-preview").hidden = true;
}
async function toggleRecording() {
  if (state.recorder?.state === "recording") { state.recorder.stop(); return; }
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) { notify("Este navegador não permite gravar áudio. Use o botão de envio de arquivo."); return; }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const preferred = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find(type => MediaRecorder.isTypeSupported(type));
    const recorder = preferred ? new MediaRecorder(stream, { mimeType: preferred, audioBitsPerSecond: 32000 }) : new MediaRecorder(stream);
    const chunks = []; state.recorder = recorder;
    recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
    recorder.onstop = () => {
      stream.getTracks().forEach(track => track.stop()); clearTimeout(state.recordTimer); state.recorder = null;
      $("record-audio").classList.remove("recording"); $("record-audio").textContent = "🎙"; $("record-audio").title = "Gravar mensagem de voz";
      if (!chunks.length) { notify("Não foi possível capturar o áudio."); return; }
      const blob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
      const mime = (blob.type || "audio/webm").split(";")[0]; const ext = mime.includes("mp4") ? "m4a" : "webm";
      selectAudio(new File([blob], `gravacao-${Date.now()}.${ext}`, { type: mime }));
    };
    recorder.start(); $("record-audio").classList.add("recording"); $("record-audio").textContent = "■"; $("record-audio").title = "Parar gravação";
    notify("Gravando áudio. Clique no botão para terminar.");
    state.recordTimer = setTimeout(() => { if (state.recorder?.state === "recording") state.recorder.stop(); }, 90_000);
  } catch { notify("Permita o uso do microfone no navegador ou envie um arquivo de áudio."); }
}
function safeTitle(text) { return text.replace(/\s+/g," ").trim().slice(0,72) || "Identificação de planta"; }
async function sendMessage(event) {
  event.preventDefault(); if (state.busy) return;
  const text = $("prompt-input").value.trim(); const file = state.image; const audioFile = state.audio;
  if (!text && !file && !audioFile) { $("prompt-input").focus(); return; }
  state.busy = true; $("send-button").disabled = true; $("attach-photo").disabled = true; $("attach-audio").disabled = true; $("record-audio").disabled = true;
  const uploadedPhotos = [], uploadedAudio = [];
  try {
    if (!state.currentId) await createConversation(safeTitle(text || (audioFile ? `Áudio: ${audioFile.name}` : `Foto: ${file.name}`)));
    const conversationId = state.currentId; let imagePath = null; let imagePayload = null; let audioPath = null; let audioPayload = null;
    if (file) {
      const extension = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
      imagePath = `${state.user.id}/${conversationId}/${crypto.randomUUID()}.${extension}`;
      const { error } = await db().storage.from("plant-photos").upload(imagePath, file, { contentType: file.type, upsert: false });
      if (error) throw new Error("Não consegui guardar a foto no Supabase. Confira as políticas de Storage.");
      uploadedPhotos.push(imagePath);
      const signed = await db().storage.from("plant-photos").createSignedUrl(imagePath, 300);
      if (signed.error || !signed.data?.signedUrl) throw new Error("Não consegui preparar a foto privada para análise.");
      imagePayload = { mime_type: file.type, signed_url: new URL(signed.data.signedUrl, state.supabaseUrl).href };
    }
    if (audioFile) {
      const ext = audioFile.name.split(".").pop()?.toLowerCase() || "webm";
      audioPath = `${state.user.id}/${conversationId}/${crypto.randomUUID()}.${ext}`;
      const { error } = await db().storage.from("plant-audios").upload(audioPath, audioFile, { contentType: audioFile.type, upsert: false });
      if (error) throw new Error("Não consegui guardar o áudio no Supabase. Confira as políticas de Storage.");
      uploadedAudio.push(audioPath);
      audioPayload = { mime_type: audioFile.type, file_name: audioFile.name, data_url: await fileToDataUrl(audioFile) };
    }
    const prompt = text || (file && !audioFile ? "Identifique esta planta pela foto e conte como cuidar dela." : "");
    const previous = [...$("messages-view").querySelectorAll(".message:not(.typing)")].slice(-12).map((el) => ({ role: el.classList.contains("user") ? "user" : "assistant", content: el.querySelector(".message-bubble")?.innerText || "" }));
    addTyping();
    const response = await fetch("/api", { method: "POST", headers: { "Content-Type":"application/json", "Authorization":`Bearer ${state.session.access_token}` }, body: JSON.stringify({ message: prompt, history: previous, image: imagePayload, audio: audioPayload }) });
    const result = await response.json(); $("typing-indicator")?.remove();
    if (!response.ok) throw new Error(result.error || "Não consegui responder agora.");
    const userContent = result.transcript ? `${prompt ? `${prompt}\n\n` : ""}Transcrição do áudio: ${result.transcript}` : prompt || "Foto enviada para identificação.";
    const userMessage = await db().from("messages").insert({ conversation_id: conversationId, user_id: state.user.id, role: "user", content: userContent, image_path: imagePath, audio_path: audioPath }).select("id,role,content,image_path,audio_path,provider,created_at").single();
    if (userMessage.error) throw new Error("A resposta chegou, mas não consegui salvar sua mensagem. Confira as políticas RLS.");
    const saved = await db().from("messages").insert({ conversation_id: conversationId, user_id: state.user.id, role: "assistant", content: result.answer, provider: result.provider }).select("id,role,content,image_path,provider,created_at").single();
    if (saved.error) throw new Error("A resposta chegou, mas não consegui salvar no histórico. Confira as políticas RLS.");
    uploadedPhotos.length = 0; uploadedAudio.length = 0;
    await appendMessage(userMessage.data);
    await appendMessage(saved.data);
    $("prompt-input").value = ""; resizePrompt(); clearImage(); clearAudio();
    await db().from("conversations").update({ title: safeTitle(text || result.transcript || prompt), updated_at: new Date().toISOString() }).eq("id", conversationId);
    await loadConversations();
  } catch (error) {
    $("typing-indicator")?.remove();
    if (uploadedPhotos.length) await db().storage.from("plant-photos").remove(uploadedPhotos);
    if (uploadedAudio.length) await db().storage.from("plant-audios").remove(uploadedAudio);
    notify(error.message || "Algo deu errado. Tente novamente.");
  }
  finally { state.busy = false; $("send-button").disabled = false; $("attach-photo").disabled = false; $("attach-audio").disabled = false; $("record-audio").disabled = false; }
}
async function deleteConversation(id) {
  const row = state.conversations.find(c => c.id === id); if (!row || !window.confirm(`Excluir “${row.title}” e as fotos anexadas? Esta ação não pode ser desfeita.`)) return;
  try {
    for (const bucket of ["plant-photos", "plant-audios"]) {
      const { data: files, error: listError } = await db().storage.from(bucket).list(`${state.user.id}/${id}`);
      if (listError) throw listError;
      if (files?.length) { const paths = files.map(f => `${state.user.id}/${id}/${f.name}`); const { error } = await db().storage.from(bucket).remove(paths); if (error) throw error; }
    }
    const { error } = await db().from("conversations").delete().eq("id", id); if (error) throw error;
    if (state.currentId === id) { state.currentId = null; showWelcome(); $("messages-view").replaceChildren(); }
    await loadConversations(); notify("Conversa e fotos excluídas.");
  } catch { notify("Não consegui excluir tudo. Verifique as políticas de exclusão no Supabase e tente de novo."); }
}
function resizePrompt() { const input = $("prompt-input"); input.style.height = "auto"; input.style.height = `${Math.min(input.scrollHeight,150)}px`; }
function closeMobileMenu() { $("sidebar").classList.remove("open"); $("mobile-scrim").classList.remove("visible"); }
async function boot() {
  document.querySelectorAll("[data-brand]").forEach(el => el.textContent = window.APP_CONFIG?.brandName || "Assistente de Plantas com IA");
  document.querySelectorAll(".visual-brand").forEach(el => el.textContent = window.APP_CONFIG?.brandName || "Assistente de Plantas com IA");
  document.querySelectorAll(".brand-mark").forEach(el => el.textContent = window.APP_CONFIG?.logoMark || "🌱");
  document.title = window.APP_CONFIG?.brandName || "Assistente de Plantas com IA";
  try {
    const response = await fetch("/api", { cache:"no-store" }); const config = await response.json();
    if (!response.ok) throw new Error(config.error || "Configure o Supabase para iniciar.");
    state.supabaseUrl = config.supabase_url;
    state.supabase = window.supabase.createClient(config.supabase_url, config.supabase_public_key || config.supabase_publishable_key || config.supabase_anon_key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
    state.supabase.auth.onAuthStateChange((_event, session) => { state.session=session; state.user=session?.user || null; if(session?.user) startApp().catch(() => notify("Não consegui abrir sua conta.")); else showAuth(); });
    const { data } = await state.supabase.auth.getSession(); state.session=data.session; state.user=data.session?.user || null;
    if(state.user) await startApp(); else showAuth();
  } catch (error) { showAuth(); $("auth-message").textContent = error.message || "Não foi possível conectar ao Supabase."; }
}

$("tab-login").addEventListener("click", () => setMode("login")); $("tab-signup").addEventListener("click", () => setMode("signup"));
$("auth-form").addEventListener("submit", submitAuth); $("new-chat").addEventListener("click", () => { state.currentId=null; showWelcome(); renderConversations(); $("messages-view").replaceChildren(); closeMobileMenu(); });
$("sign-out").addEventListener("click", async () => { await db().auth.signOut(); state.currentId=null; state.conversations=[]; showAuth(); });
$("attach-photo").addEventListener("click", () => $("photo-input").click()); $("photo-input").addEventListener("change", e => selectImage(e.target.files?.[0])); $("remove-photo").addEventListener("click", clearImage);
$("attach-audio").addEventListener("click", () => $("audio-input").click()); $("audio-input").addEventListener("change", e => selectAudio(e.target.files?.[0])); $("remove-audio").addEventListener("click", () => clearAudio()); $("record-audio").addEventListener("click", toggleRecording);
$("composer").addEventListener("submit", sendMessage); $("prompt-input").addEventListener("input", resizePrompt);
$("prompt-input").addEventListener("keydown", e => { if(e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("composer").requestSubmit(); } });
document.querySelectorAll("[data-prompt]").forEach(button => button.addEventListener("click", () => { $("prompt-input").value=button.dataset.prompt; resizePrompt(); $("prompt-input").focus(); }));
$("sidebar-open").addEventListener("click", () => { $("sidebar").classList.add("open"); $("mobile-scrim").classList.add("visible"); }); $("sidebar-close").addEventListener("click", closeMobileMenu); $("mobile-scrim").addEventListener("click", closeMobileMenu);
setMode("login"); boot();

