"""API administrativa: lista e bloqueia/desbloqueia contas Supabase Auth."""
from __future__ import annotations

import json
import os
import re
from http.server import BaseHTTPRequestHandler
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlencode, urlparse
from urllib.request import Request, urlopen


def send_json(handler: BaseHTTPRequestHandler, status: int, data: dict[str, Any]) -> None:
    body = json.dumps(data, ensure_ascii=False).encode("utf-8")
    handler.send_response(status)
    handler.send_header("Content-Type", "application/json; charset=utf-8")
    handler.send_header("Content-Length", str(len(body)))
    handler.send_header("Cache-Control", "no-store")
    handler.send_header("X-Content-Type-Options", "nosniff")
    origin = os.getenv("APP_ORIGIN", "*")
    handler.send_header("Access-Control-Allow-Origin", origin)
    handler.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
    handler.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
    handler.end_headers()
    handler.wfile.write(body)


def current_user(token: str) -> dict[str, Any] | None:
    url = os.getenv("SUPABASE_URL", "").rstrip("/")
    key = os.getenv("SUPABASE_PUBLISHABLE_KEY") or os.getenv("SUPABASE_ANON_KEY", "")
    if not url or not key:
        return None
    request = Request(f"{url}/auth/v1/user", headers={"apikey": key, "Authorization": f"Bearer {token}"})
    try:
        with urlopen(request, timeout=10) as response:
            user = json.loads(response.read().decode("utf-8"))
            return user if user.get("id") and user.get("email") else None
    except (HTTPError, URLError, TimeoutError, ValueError):
        return None


def is_admin(user: dict[str, Any]) -> bool:
    allowed = {email.strip().casefold() for email in os.getenv("ADMIN_EMAILS", "").split(",") if email.strip()}
    return bool(user.get("email") and user["email"].casefold() in allowed)


def service_headers() -> dict[str, str]:
    """Monta headers sem tratar a nova chave secreta como token JWT."""
    secret = os.getenv("SUPABASE_SECRET_KEY", "")
    if secret:
        return {"apikey": secret}
    legacy = os.getenv("SUPABASE_SERVICE_ROLE_KEY", "")
    return {"apikey": legacy, "Authorization": f"Bearer {legacy}"} if legacy else {}


class handler(BaseHTTPRequestHandler):
    """Endpoints disponíveis apenas a e-mails autorizados no servidor."""

    def log_message(self, _format: str, *_args: Any) -> None:
        return

    def do_OPTIONS(self) -> None:  # noqa: N802
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", os.getenv("APP_ORIGIN", "*"))
        self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.end_headers()

    def _admin(self) -> dict[str, Any] | None:
        token = self.headers.get("Authorization", "").removeprefix("Bearer ").strip()
        user = current_user(token) if token else None
        if not user or not is_admin(user):
            return None
        return user

    def do_GET(self) -> None:  # noqa: N802
        admin = self._admin()
        if not admin:
            send_json(self, 403, {"error": "Acesso reservado à administração."})
            return
        if parse_qs(urlparse(self.path).query).get("check") == ["1"]:
            send_json(self, 200, {"is_admin": True})
            return
        headers = service_headers()
        url = os.getenv("SUPABASE_URL", "").rstrip("/")
        if not url or not headers:
            send_json(self, 503, {"error": "Configure a chave secreta do Supabase e ADMIN_EMAILS na Vercel."})
            return
        query = parse_qs(urlparse(self.path).query)
        try:
            page = max(1, min(int(query.get("page", ["1"])[0]), 10000))
            per_page = max(1, min(int(query.get("per_page", ["50"])[0]), 100))
        except ValueError:
            send_json(self, 400, {"error": "Página inválida."})
            return
        endpoint = f"{url}/auth/v1/admin/users?{urlencode({'page': page, 'per_page': per_page})}"
        request = Request(endpoint, headers=headers)
        try:
            with urlopen(request, timeout=20) as response:
                result = json.loads(response.read().decode("utf-8"))
            users = result.get("users", [])
            safe_users = [{
                "id": user.get("id"),
                "email": user.get("email", ""),
                "full_name": (user.get("user_metadata") or {}).get("full_name", ""),
                "created_at": user.get("created_at"),
                "last_sign_in_at": user.get("last_sign_in_at"),
                "confirmed_at": user.get("confirmed_at"),
                "banned_until": user.get("banned_until"),
            } for user in users]
            send_json(self, 200, {"is_admin": True, "users": safe_users, "page": page, "per_page": per_page, "has_more": len(users) == per_page})
        except HTTPError as error:
            # Keep enough of Supabase's response to diagnose a bad/missing server key,
            # without returning request headers or credentials to the browser.
            try:
                detail = json.loads(error.read().decode("utf-8"))
                message = detail.get("msg") or detail.get("message") or detail.get("error_description") or detail.get("error")
            except (ValueError, UnicodeDecodeError):
                message = None
            safe_message = str(message)[:240] if message else "Resposta de erro do Supabase Auth."
            send_json(self, 502, {"error": f"Supabase Auth respondeu HTTP {error.code}: {safe_message}"})
        except (URLError, TimeoutError, ValueError):
            send_json(self, 502, {"error": "Não foi possível conectar ao Supabase Auth para carregar os usuários."})

    def do_POST(self) -> None:  # noqa: N802
        admin = self._admin()
        if not admin:
            send_json(self, 403, {"error": "Acesso reservado à administração."})
            return
        headers = service_headers()
        url = os.getenv("SUPABASE_URL", "").rstrip("/")
        if not url or not headers:
            send_json(self, 503, {"error": "Configure a chave secreta do Supabase e ADMIN_EMAILS na Vercel."})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 2000:
                raise ValueError
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
        except (ValueError, json.JSONDecodeError, UnicodeDecodeError):
            send_json(self, 400, {"error": "Solicitação inválida."})
            return
        user_id, action = payload.get("user_id"), payload.get("action")
        if not isinstance(user_id, str) or not re.fullmatch(r"[0-9a-fA-F-]{36}", user_id) or action not in {"block", "unblock"}:
            send_json(self, 400, {"error": "Usuário ou ação inválidos."})
            return
        if user_id == admin.get("id") and action == "block":
            send_json(self, 400, {"error": "Você não pode bloquear a própria conta administrativa."})
            return
        body = json.dumps({"ban_duration": "876000h" if action == "block" else "none"}).encode("utf-8")
        request = Request(
            f"{url}/auth/v1/admin/users/{user_id}",
            data=body,
            method="PUT",
            headers={**headers, "Content-Type": "application/json"},
        )
        try:
            with urlopen(request, timeout=20) as response:
                result = json.loads(response.read().decode("utf-8"))
            send_json(self, 200, {"ok": True, "user_id": user_id, "banned_until": result.get("banned_until")})
        except HTTPError as error:
            send_json(self, 400, {"error": "O Supabase recusou a alteração da conta."})
        except (URLError, TimeoutError, ValueError):
            send_json(self, 502, {"error": "Não consegui atualizar a conta no Supabase."})

