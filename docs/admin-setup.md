# Configurar o painel administrativo

O painel fica em `/admin.html`. Ele lista contas, permite buscar na página atual e bloquear ou reativar usuários. A exclusão permanente não está disponível no painel.

## 1. Defina quem será administrador

Na Vercel, abra **Project Settings → Environment Variables** e crie `ADMIN_EMAILS` com o e-mail que essa pessoa usa para entrar no aplicativo. Para mais de um administrador, separe os e-mails por vírgula. O nome mostrado no cadastro não concede acesso.

## 2. Configure a chave secreta do Supabase na Vercel

No Supabase, abra **Project Settings → API Keys** e copie uma chave secreta do servidor (`sb_secret_...`). Na Vercel, crie a variável `SUPABASE_SECRET_KEY` e cole o valor diretamente no campo da Vercel. Se o projeto ainda usa a chave antiga, use `SUPABASE_SERVICE_ROLE_KEY`.

Essa chave pode ignorar as regras RLS. Ela deve ficar somente nas variáveis de ambiente da função Vercel: nunca coloque em `public/`, em `config.js`, em `SUPABASE_PUBLISHABLE_KEY`, no GitHub ou em mensagens.

Mantenha `SUPABASE_URL` e a chave publicável já usadas pelo aplicativo. Configure as variáveis para Production e, se quiser administrar ambientes de teste, também Preview.

## 3. Publique as alterações

Salve as variáveis na Vercel e faça um novo deploy do projeto. Entre no app com o e-mail configurado em `ADMIN_EMAILS`; o link **Painel administrativo** aparecerá no menu lateral. Se abrir `/admin.html` sem permissão, a API recusará a consulta.

## Segurança do painel

- O servidor valida a sessão diretamente no Supabase Auth e confere o e-mail contra `ADMIN_EMAILS`.
- A chave secreta do Supabase é usada apenas pela rota Python administrativa.
- A lista retorna somente nome, e-mail, datas de acesso e estado da conta; não retorna telefone ou senha.
- Bloquear um usuário usa o banimento do Supabase Auth por prazo longo; **Reativar** remove o banimento. Bloquear a própria conta administrativa é impedido.
- Uma sessão de usuário que já esteja aberta pode continuar válida até que seu token expire.

