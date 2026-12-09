# Assistente de Plantas com IA

Aplicação web responsiva para identificar plantas por foto, enviar gravações curtas de voz para transcrição, tirar dúvidas sobre cuidados e doenças, e consultar conversas anteriores. O nome e a marca são provisórios e ficam centralizados em `public/config.js`.

## Visão geral

- **Interface:** HTML, CSS e JavaScript sem etapa de compilação, em `public/`.
- **API:** Python, usando funções HTTP da Vercel em `api/index.py`.
- **Conta e dados:** Supabase Auth, Postgres e Storage.
- **IA:** tentativa inicial com Grok; fallback para OpenAI quando Grok falha ou sinaliza que não sabe responder. A OpenAI transcreve áudios em português antes de enviá-los ao chat.
- **Mídia:** fotos e áudios ficam em buckets privados do Supabase Storage até o usuário apagar a conversa. Fotos são enviadas ao provedor por URL temporária assinada; áudios curtos passam pela API Python para transcrição.

## Estrutura do projeto

```text
assistente-plantas-ia/
├── api/
│   ├── index.py              # Configuração pública e endpoint de chat em Python
│   └── admin/users.py        # API administrativa privada
├── docs/
│   ├── supabase.sql          # Banco, buckets e políticas (primeira configuração)
│   ├── audio-migration.sql   # Migração para acrescentar suporte a áudio
│   ├── permissions-migration.sql # Corrige permissões em banco já configurado
│   └── admin-setup.md        # Como habilitar o painel administrativo
├── public/
│   ├── app.js                # Login, cadastro, histórico, upload e chat
│   ├── admin.html            # Painel administrativo
│   ├── admin.js              # Lista, busca, bloqueio e reativação de contas
│   ├── admin.css             # Layout responsivo do painel
│   ├── config.js             # Nome, marca e textos fáceis de alterar
│   ├── index.html            # Estrutura acessível das telas
│   └── styles.css            # Identidade visual responsiva
├── .env.example              # Nomes das variáveis necessárias (sem segredos)
├── .gitignore                # Protege segredos e arquivos locais
├── pyproject.toml            # Metadados e dependências Python
├── requirements.txt          # Dependências para o runtime Python da Vercel
└── vercel.json               # Regras de publicação
```

## O que cada função faz

Esta seção serve como mapa para quem está aprendendo e quer saber onde cada comportamento está implementado.

### API Python — `api/index.py`

- `send_json(handler, status, data)`: envia uma resposta JSON com cabeçalhos de segurança e configuração CORS.
- `verify_user(token)`: consulta o Supabase Auth para confirmar que o token recebido pertence a uma sessão válida.
- `parse_result(raw)`: transforma a resposta do provedor em um objeto com `answerable` e `answer`, aceitando também texto simples como alternativa.
- `call_provider(provider, messages)`: chama Grok ou OpenAI com o histórico e interpreta a resposta estruturada.
- `validate_image(image)`: valida tipo e URL temporária da foto, aceitando somente arquivos do bucket privado esperado.
- `validate_audio(audio)`: verifica formato, nome e tamanho e converte o áudio recebido para bytes.
- `transcribe_audio(audio)`: envia o áudio validado à OpenAI e devolve o texto reconhecido.
- `handler.log_message(...)`: desativa os logs HTTP padrão para não registrar informações privadas.
- `handler.do_OPTIONS()`: responde à verificação CORS feita pelo navegador antes de algumas chamadas.
- `handler.do_GET()`: entrega ao site apenas a URL e a chave pública do Supabase.
- `handler.do_POST()`: autentica a pessoa, valida pergunta/foto/áudio, tenta Grok e recorre à OpenAI quando necessário.

### Interface e lógica do navegador — `public/app.js`

- `$`: encontra um elemento da página pelo identificador HTML.
- `notify(message)`: mostra avisos temporários na interface.
- `showAuth()` e `showApp()`: alternam entre a tela de acesso e a área de conversas.
- `escapeHtml(value)`: transforma caracteres especiais em texto seguro antes de exibir conteúdo dinâmico.
- `setMode(mode)`: prepara o formulário para entrar ou criar uma conta.
- `submitAuth(event)`: valida e envia os dados de cadastro/login ao Supabase Auth.
- `friendlyError(error)`: converte erros de autenticação comuns em mensagens mais claras.
- `userLabel()`: escolhe o nome da pessoa para exibir no aplicativo.
- `startApp()`: abre a área autenticada, atualiza o cabeçalho e carrega as conversas.
- `db()`: retorna o cliente Supabase já inicializado.
- `loadConversations()` e `renderConversations()`: buscam e desenham a lista de conversas.
- `showWelcome()` e `showMessages()`: alternam entre a tela inicial e a conversa aberta.
- `createConversation(title)`: cria uma nova conversa associada à conta atual.
- `loadMessages(id)`: busca e exibe as mensagens de uma conversa selecionada.
- `signedImage(path)` e `signedAudio(path)`: geram links temporários para mídia guardada em buckets privados.
- `appendMessage(message)`: monta uma mensagem na tela, incluindo texto, foto ou áudio.
- `addTyping()` e `scrollMessages()`: mostram o indicador de resposta e mantêm a conversa rolada até o fim.
- `fileToDataUrl(file)`: converte um arquivo de áudio em formato de dados para enviá-lo à API.
- `selectImage(file)` e `clearImage()`: validam, mostram ou removem a foto escolhida.
- `selectAudio(file)` e `clearAudio()`: validam, preparam ou removem o áudio escolhido.
- `toggleRecording()`: inicia ou para a gravação pelo microfone, respeitando os recursos do navegador.
- `safeTitle(text)`: limpa e limita o texto usado como título da conversa.
- `sendMessage(event)`: salva as mídias no Storage, chama a API, grava pergunta/resposta no histórico e atualiza a interface.
- `deleteConversation(id)`: apaga a conversa e os arquivos de foto/áudio associados.
- `resizePrompt()`: ajusta a altura do campo de pergunta conforme o texto digitado.
- `closeMobileMenu()`: fecha o menu lateral em telas pequenas.
- `boot()`: aplica a marca configurada, conecta ao Supabase e restaura a sessão existente.
- Os `addEventListener(...)` no fim do arquivo conectam botões e campos às funções acima; são os pontos de entrada das ações da pessoa usuária.

### Identidade visual — `public/config.js`

O objeto de configuração guarda o nome provisório, a frase curta e o símbolo da marca. A função `boot()` usa esses valores para preencher os elementos marcados na página e o título da aba do navegador.

## Rodar localmente

1. Crie um projeto no Supabase e execute `docs/supabase.sql` no SQL Editor.
2. Abra o arquivo `.env.local` que já acompanha a pasta e preencha `OPENAI_API_KEY` com uma chave nova criada após revogar a chave compartilhada. A URL do Supabase já está configurada. Se estiver usando o ZIP em outro computador e o arquivo não estiver incluído, copie `.env.example` para `.env.local` e preencha as variáveis.
3. Instale Python 3.12+ e a Vercel CLI. Instale as dependências com `python -m pip install -r requirements.txt`.
4. Rode `vercel dev` na pasta do projeto e abra o endereço local informado.

Abra a aplicação pelo endereço fornecido por `vercel dev`; abrir o HTML diretamente pelo explorador de arquivos não conecta a API nem o Supabase. Os arquivos de estilo e scripts usam caminhos relativos para que a identidade visual também carregue em prévias locais simples.

O projeto não inclui chaves privadas. A chave `sb_publishable_...` do Supabase é apropriada para o cliente web com RLS ativo; a API também aceita a chave `anon` antiga. Nunca use uma chave `sb_secret_...`, `service_role` ou token pessoal no navegador ou no código do projeto. Para uso local, a Vercel CLI carrega variáveis do arquivo `.env.local`. Não publique esse arquivo.

## Publicar na Vercel

1. Envie esta pasta para um repositório Git seu e importe o repositório na Vercel.
2. Em **Project Settings → Environment Variables**, cadastre `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `GROK_API_KEY` e `OPENAI_API_KEY` para Preview e Production. Para habilitar o painel, configure também `ADMIN_EMAILS` e `SUPABASE_SECRET_KEY` seguindo `docs/admin-setup.md`.
3. No painel do Supabase, adicione os domínios de preview e produção em **Authentication → URL Configuration → Redirect URLs**.
4. Faça o deploy. A Vercel serve os arquivos de `public/` e executa as funções Python de `api/`.

## Configuração do Supabase

O script `docs/supabase.sql` cria `conversations`, `messages` e o bucket privado `plant-photos`. As políticas RLS limitam linhas e objetos ao usuário autenticado. O frontend usa a chave publicável (ou a antiga `anon`); nunca coloque uma chave secreta, `service_role` ou token pessoal no navegador.

Se você já executou uma versão anterior de `supabase.sql`, rode apenas `docs/audio-migration.sql` para acrescentar o campo e o bucket de áudio. Não rode o script inicial novamente, pois as políticas dele são criadas uma única vez.

Se o aplicativo mostrar `permission denied for table conversations`, rode `docs/permissions-migration.sql` no SQL Editor. Essa migração concede ao papel autenticado os privilégios necessários de tabela, mantendo o RLS para que cada pessoa acesse somente os próprios dados.

O painel em `/admin.html` lista contas e permite bloquear ou reativar usuários. Consulte `docs/admin-setup.md` para configurá-lo. A permissão é conferida no servidor pela lista `ADMIN_EMAILS`; o nome de cadastro não concede acesso.

No Supabase Auth, habilite cadastro por e-mail e senha. O nome e o telefone com DDD são guardados nos metadados do usuário no cadastro. Para um lançamento público, configure confirmação de e-mail e políticas de privacidade.

## IA, fallback e custos

Antes de gerar uma resposta, a API verifica se a pergunta trata de plantas. Assuntos fora do escopo recebem uma explicação breve sobre o objetivo do assistente. Respostas em formato inesperado ou sem confiança não são exibidas como fatos; quando Grok não consegue responder, a API tenta OpenAI. Essas medidas reduzem respostas fora do tema e informações inventadas, mas modelos de IA ainda podem errar e não oferecem garantia científica. A checagem de escopo faz uma chamada extra ao modelo e pode aumentar o custo por pergunta. Para áudio, a API OpenAI usa `gpt-transcribe` (configurável em `OPENAI_TRANSCRIPTION_MODEL`) e então manda a transcrição para a conversa.

**A API xAI/Grok não é automaticamente gratuita.** O plano gratuito do aplicativo Grok é separado da API; confira a tabela de preços e os créditos disponíveis na conta xAI antes de publicar. A API OpenAI também é cobrada por uso. Defina limites de orçamento nos painéis dos provedores.

As variáveis `GROK_MODEL` e `OPENAI_MODEL` permitem trocar os modelos sem editar lógica. Os padrões podem mudar com a disponibilidade dos provedores; confira seus modelos habilitados no painel antes de produção.

## Segurança e limites desta primeira versão

- Segredos de IA e chave Supabase ficam somente na Vercel/API.
- O endpoint de chat valida o token Supabase antes de chamar os provedores.
- Fotos têm limite de 5 MB e tipos JPEG, PNG e WebP no frontend; bucket também limita tipo/tamanho. A função recebe uma URL assinada, evitando reenviar o arquivo em base64.
- Áudios têm limite de 2,5 MB nesta versão para caber com segurança no limite padrão de envio da Vercel; aceitamos WebM, WAV, MP3, M4A, OGG e FLAC.
- O usuário pode excluir conversas; a exclusão remove mensagens e fotos associadas.
- O texto da transcrição é guardado na conversa e o arquivo original fica no bucket privado até a exclusão da conversa.
- Antes de abrir ao público, configure limites de gasto, política de privacidade e regras de retenção nos provedores de IA e no Supabase.

## Nome e logotipo provisórios

Edite `public/config.js`: altere `brandName`, `tagline` e `logoMark`. O nome aparece nas telas e no título do navegador sem precisar procurar e substituir por todo o código. O desenho atual é um broto vetorial feito em CSS/SVG embutido e pode ser substituído por uma marca final.

