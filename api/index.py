"""API Python da aplicação: configuração pública e chat com Grok/OpenAI."""
from __future__ import annotations

import base64
import io
import json
import os
import re
from http.server import BaseHTTPRequestHandler
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import urlparse
from urllib.request import Request, urlopen

from openai import OpenAI

APP_NAME = "Assistente de Plantas com IA"
SYSTEM_PROMPT = """Você é um assistente de botânica para o público geral e responde em português claro e acolhedor. Ajude a identificar plantas, explicar cuidados, reconhecer possíveis doenças ou pragas e falar de biodiversidade. Analise a imagem quando houver. Não afirme espécie, doença ou tratamento como certeza se os dados não permitirem. Se a imagem estiver ilegível, faltar informação essencial ou você não souber responder com segurança, retorne answerable=false e solicite mais dados. Não invente fatos; sintomas são possibilidades e devem ser confirmados presencialmente quando houver risco. Responda SOMENTE JSON válido: {"answerable": boolean, "answer": string}."""
ALLOWED_TYPES = {"image/jpeg", "image/png", "image/webp"}
ALLOWED_AUDIO_TYPES = {"audio/webm", "audio/wav", "audio/x-wav", "audio/mpeg", "audio/mp3", "audio/mp4", "audio/x-m4a", "audio/ogg", "audio/flac", "audio/m4a"}


def send_json(handler: BaseHTTPRequestHandler, status: int, data: dict[str, Any]) -> None:
    """Envia JSON sem cache, com cabeçalhos de segurança e CORS."""
    body = json.dumps(data, ensure_ascii=False).encode("utf-8")
    handler.send_response(status)
    handler.send_header("Content-Type", "application/json; charset=utf-8")
    handler.send_header("Content-Length", str(len(body)))
    handler.send_header("Cache-Control", "no-store")
    handler.send_header("X-Content-Type-Options", "nosniff")
    handler.send_header("Access-Control-Allow-Origin", os.getenv("APP_ORIGIN", "*"))
    handler.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
    handler.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
    handler.end_headers()
    handler.wfile.write(body)


def verify_user(token: str) -> bool:
    """Confirma a sessão com Supabase Auth sem confiar em dados do navegador."""
    url = os.getenv("SUPABASE_URL", "").rstrip("/")
    key = os.getenv("SUPABASE_PUBLISHABLE_KEY") or os.getenv("SUPABASE_ANON_KEY", "")
    if not url or not key:
        return False
    request = Request(f"{url}/auth/v1/user", headers={"apikey": key, "Authorization": f"Bearer {token}"})
    try:
        with urlopen(request, timeout=10) as response:
            user = json.loads(response.read().decode("utf-8"))
            return bool(user.get("id") and user.get("email"))
    except (HTTPError, URLError, TimeoutError, ValueError):
        return False


def parse_result(raw: str) -> dict[str, Any]:
    """Interpreta o JSON estruturado do modelo e tolera saída em texto simples."""
    cleaned = re.sub(r"^\s*```(?:json)?|```\s*$", "", raw.strip(), flags=re.IGNORECASE)
    try:
        data = json.loads(cleaned)
    except json.JSONDecodeError:
        return {"answerable": True, "answer": raw.strip()}
    if not isinstance(data, dict) or not isinstance(data.get("answer"), str):
        return {"answerable": True, "answer": raw.strip()}
    return {"answerable": bool(data.get("answerable", True)), "answer": data["answer"].strip()}


def call_provider(provider: str, messages: list[dict[str, Any]]) -> dict[str, Any]:
    """Usa interface Chat Completions tanto para xAI quanto para OpenAI."""
    if provider == "grok":
        key, model, base = os.getenv("GROK_API_KEY", ""), os.getenv("GROK_MODEL", "grok-4.7"), "https://api.x.ai/v1"
    else:
        key, model, base = os.getenv("OPENAI_API_KEY", ""), os.getenv("OPENAI_MODEL", "gpt-4.1-mini"), None
    if not key:
        raise RuntimeError("Chave do provedor não configurada.")
    client = OpenAI(api_key=key, base_url=base, timeout=45, max_retries=1)
    result = client.chat.completions.create(
        model=model, messages=messages, temperature=0.2, max_tokens=900,
        response_format={"type": "json_object"},
    )
    parsed = parse_result(result.choices[0].message.content or "")
    parsed["provider"] = provider
    return parsed


def validate_image(image: Any) -> dict[str, Any] | None:
    """Aceita somente URL temporária assinada do bucket de fotos deste projeto."""
    if image is None:
        return None
    if not isinstance(image, dict):
        raise ValueError("Formato da imagem inválido.")
    mime, signed_url = image.get("mime_type"), image.get("signed_url")
    if mime not in ALLOWED_TYPES or not isinstance(signed_url, str):
        raise ValueError("Use uma imagem JPEG, PNG ou WebP.")
    parsed, project = urlparse(signed_url), urlparse(os.getenv("SUPABASE_URL", ""))
    if parsed.scheme != "https" or parsed.netloc != project.netloc or not parsed.path.startswith("/storage/v1/object/sign/plant-photos/"):
        raise ValueError("Não reconheci a foto privada deste projeto. Anexe-a novamente.")
    return {"type": "image_url", "image_url": {"url": signed_url, "detail": "auto"}}


def validate_audio(audio: Any) -> tuple[bytes, str, str] | None:
    """Valida e decodifica áudio curto enviado para transcrição no servidor."""
    if audio is None:
        return None
    if not isinstance(audio, dict):
        raise ValueError("Formato do áudio inválido.")
    mime, data_url, filename = audio.get("mime_type"), audio.get("data_url"), audio.get("file_name", "audio.webm")
    if mime not in ALLOWED_AUDIO_TYPES or not isinstance(data_url, str):
        raise ValueError("Use áudio WebM, WAV, MP3, M4A, OGG ou FLAC.")
    if not isinstance(filename, str) or len(filename) > 120 or "/" in filename or "\\" in filename:
        raise ValueError("O nome do arquivo de áudio não é válido.")
    prefix = f"data:{mime};base64,"
    if not data_url.startswith(prefix):
        raise ValueError("O áudio enviado está em formato inválido.")
    encoded = data_url[len(prefix):]
    limit = int(os.getenv("MAX_AUDIO_BYTES", str(2_500_000)))
    if len(encoded) > limit * 4 // 3 + 8:
        raise ValueError("O áudio deve ter no máximo 2,5 MB nesta versão.")
    try:
        content = base64.b64decode(encoded, validate=True)
    except ValueError as exc:
        raise ValueError("Não foi possível ler esse áudio.") from exc
    if not content or len(content) > limit:
        raise ValueError("O áudio deve ter no máximo 2,5 MB nesta versão.")
    return content, mime, filename


def transcribe_audio(audio: tuple[bytes, str, str]) -> str:
    """Transcreve o áudio em português usando a API de áudio da OpenAI."""
    api_key = os.getenv("OPENAI_API_KEY", "")
    if not api_key:
        raise RuntimeError("Configure OPENAI_API_KEY para transcrever áudios.")
    content, mime, filename = audio
    client = OpenAI(api_key=api_key, timeout=60, max_retries=1)
    result = client.audio.transcriptions.create(
        model=os.getenv("OPENAI_TRANSCRIPTION_MODEL", "gpt-transcribe"),
        file=(filename, io.BytesIO(content), mime),
        prompt="Português do Brasil. Tema: plantas, jardinagem, botânica e cuidados com plantas.",
    )
    transcript = (result.text or "").strip()
    if not transcript:
        raise ValueError("Não consegui entender o áudio. Grave novamente em um lugar silencioso.")
    return transcript


class handler(BaseHTTPRequestHandler):
    """GET /api fornece configuração pública; POST /api autentica e executa o chat."""

    def log_message(self, _format: str, *_args: Any) -> None:
        # Evita registrar tokens, e-mails, mensagens ou dados de fotos nos logs padrão.
        return

    def do_OPTIONS(self) -> None:  # noqa: N802
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", os.getenv("APP_ORIGIN", "*"))
        self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.end_headers()

    def do_GET(self) -> None:  # noqa: N802
        """Retorna somente URL e chave pública/anon do Supabase."""
        public_key = os.getenv("SUPABASE_PUBLISHABLE_KEY") or os.getenv("SUPABASE_ANON_KEY", "")
        if not os.getenv("SUPABASE_URL") or not public_key:
            send_json(self, 503, {"error": "O Supabase ainda não foi configurado."})
            return
        send_json(self, 200, {"app_name": APP_NAME, "supabase_url": os.environ["SUPABASE_URL"], "supabase_public_key": public_key})

    def do_POST(self) -> None:  # noqa: N802
        """Valida o usuário, tenta Grok e usa OpenAI no erro ou resposta sem confiança."""
        token = self.headers.get("Authorization", "").removeprefix("Bearer ").strip()
        if not token or not verify_user(token):
            send_json(self, 401, {"error": "Sua sessão expirou. Entre novamente."})
            return
        transcript = ""
        try:
            length = int(self.headers.get("Content-Length", "0"))
            # O tamanho fica abaixo do limite padrão de payload das funções da Vercel.
            if not 0 < length <= 4_400_000:
                raise ValueError("O envio ficou grande demais. Use uma foto ou um áudio mais curto.")
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
            prompt, history = payload.get("message", ""), payload.get("history", [])
            audio = validate_audio(payload.get("audio"))
            if audio and not os.getenv("OPENAI_API_KEY"):
                send_json(self, 503, {"error": "Adicione uma nova chave OpenAI em OPENAI_API_KEY para habilitar áudio."})
                return
            if not isinstance(prompt, str) or len(prompt) > 4000 or (not prompt.strip() and not payload.get("image") and not audio):
                raise ValueError("Escreva uma pergunta ou envie uma foto ou áudio.")
            if not isinstance(history, list) or len(history) > 12:
                raise ValueError("O histórico enviado é inválido.")
            image_part = validate_image(payload.get("image"))
            if audio:
                try:
                    transcript = transcribe_audio(audio)
                except ValueError:
                    raise
                except Exception:
                    send_json(self, 502, {"error": "Não consegui transcrever o áudio. Confira sua nova chave OpenAI, os créditos e tente novamente."})
                    return
            final_prompt = prompt.strip()
            if transcript:
                final_prompt = f"{final_prompt}\n\nTranscrição do áudio: {transcript}".strip()
            if not final_prompt and image_part:
                final_prompt = "Identifique esta planta pela foto e conte como cuidar dela."
            user_content: Any = final_prompt
            if image_part:
                user_content = [{"type": "text", "text": final_prompt}, image_part]
            safe_history = [
                {"role": item["role"], "content": item["content"][:4000]}
                for item in history if isinstance(item, dict) and item.get("role") in ("user", "assistant") and isinstance(item.get("content"), str)
            ]
            messages = [{"role": "system", "content": SYSTEM_PROMPT}, *safe_history, {"role": "user", "content": user_content}]
        except (ValueError, json.JSONDecodeError, UnicodeDecodeError) as exc:
            send_json(self, 400, {"error": str(exc)})
            return

        configured = [provider for provider, key in (("grok", "GROK_API_KEY"), ("openai", "OPENAI_API_KEY")) if os.getenv(key)]
        if not configured:
            send_json(self, 503, {"error": "Configure as chaves Grok e OpenAI nas variáveis de ambiente."})
            return
        for provider in ("grok", "openai"):
            key_name = "GROK_API_KEY" if provider == "grok" else "OPENAI_API_KEY"
            if not os.getenv(key_name):
                continue
            try:
                result = call_provider(provider, messages)
                if result["answerable"] and result["answer"]:
                    send_json(self, 200, {"answer": result["answer"], "transcript": transcript, "provider": provider, "fallback_used": provider == "openai"})
                    return
            except Exception:
                # Não devolve ao navegador detalhes internos ou dados do provedor.
                pass
        send_json(self, 502, {"error": "Não consegui obter uma resposta. Verifique as chaves, os créditos e tente novamente."})
