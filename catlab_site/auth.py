"""Single-owner login: a PBKDF2 password hash and a signing secret, both from the environment; signed cookie sessions.

    python -m catlab_site.auth hash            # prompts for a password, prints CATLAB_PASSWORD_HASH
    python -m catlab_site.auth secret          # prints a fresh CATLAB_SECRET

No password, hash or secret is ever stored in the repository.
"""
from __future__ import annotations

import base64
import getpass
import hashlib
import hmac
import os
import secrets
import sys

from itsdangerous import BadSignature, SignatureExpired, URLSafeTimedSerializer

ALGO = "pbkdf2_sha256"
ITERATIONS = 600_000
SESSION_MAX_AGE = 30 * 24 * 3600          # seconds
COOKIE = "catlab_session"


def hash_password(password: str, *, iterations: int = ITERATIONS, salt: bytes | None = None) -> str:
    salt = salt or secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
    return f"{ALGO}${iterations}${base64.b64encode(salt).decode()}${base64.b64encode(dk).decode()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        algo, iters, salt_b64, dk_b64 = stored.split("$")
        if algo != ALGO:
            return False
        dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), base64.b64decode(salt_b64), int(iters))
        return hmac.compare_digest(dk, base64.b64decode(dk_b64))
    except (ValueError, TypeError):
        return False


class Settings:
    """Environment-driven configuration. Missing login settings put the site in 'setup' mode (nothing is served)."""

    def __init__(self, env: dict[str, str] | None = None):
        env = os.environ if env is None else env
        self.password_hash = env.get("CATLAB_PASSWORD_HASH", "")
        self.secret = env.get("CATLAB_SECRET", "")
        self.owner = env.get("CATLAB_OWNER", "owner")
        self.api_url = env.get("CATLAB_API_URL", "").rstrip("/")
        self.kb_path = env.get("CATLAB_KB_JSON", "")
        self.site_name = env.get("CATLAB_SITE_NAME", "Cat Lab")

    @property
    def configured(self) -> bool:
        return bool(self.password_hash and self.secret and len(self.secret) >= 32)

    def serializer(self) -> URLSafeTimedSerializer:
        return URLSafeTimedSerializer(self.secret, salt="catlab-session")

    def issue_session(self) -> str:
        return self.serializer().dumps({"u": self.owner, "n": secrets.token_hex(8)})

    def read_session(self, token: str | None) -> dict | None:
        if not token or not self.configured:
            return None
        try:
            data = self.serializer().loads(token, max_age=SESSION_MAX_AGE)
        except (BadSignature, SignatureExpired):
            return None
        return data if isinstance(data, dict) and data.get("u") == self.owner else None


def main(argv: list[str] | None = None) -> int:
    argv = sys.argv[1:] if argv is None else argv
    cmd = argv[0] if argv else "help"
    if cmd == "hash":
        pw = getpass.getpass("Owner password: ")
        if pw != getpass.getpass("Again: "):
            print("passwords differ", file=sys.stderr)
            return 1
        if len(pw) < 12:
            print("use at least 12 characters", file=sys.stderr)
            return 1
        print(f"CATLAB_PASSWORD_HASH={hash_password(pw)}")
    elif cmd == "secret":
        print(f"CATLAB_SECRET={secrets.token_urlsafe(48)}")
    else:
        print(__doc__)
    return 0


if __name__ == "__main__":
    sys.exit(main())
