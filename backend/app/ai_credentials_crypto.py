"""Authenticated symmetric encryption for database-stored AI provider credentials (Phase 4.1).

Uses ``cryptography.fernet.Fernet`` (AES-128-CBC with PKCS7 padding and
HMAC-SHA256 authentication) keyed exclusively by ``AI_CREDENTIALS_ENCRYPTION_KEY``.
Never reuses ``APP_SECRET_KEY`` and never exposes plaintext keys, ciphertexts,
or encryption keys in exception messages or logs.
"""

from __future__ import annotations

from cryptography.fernet import Fernet, InvalidToken

from app.config import settings

DEFAULT_ENCRYPTION_KEY_VERSION = "v1"


class CredentialCryptoError(RuntimeError):
    """Base error for AI credential encryption/decryption failures."""


class CredentialEncryptionUnavailableError(CredentialCryptoError):
    """Raised when AI_CREDENTIALS_ENCRYPTION_KEY is not configured."""


class CredentialEncryptionConfigError(CredentialCryptoError):
    """Raised when AI_CREDENTIALS_ENCRYPTION_KEY has an invalid format."""


class CredentialDecryptionError(CredentialCryptoError):
    """Raised when a stored ciphertext is corrupted or fails authentication."""


def generate_encryption_key() -> str:
    """Generate a new URL-safe base64-encoded 32-byte Fernet key."""
    return Fernet.generate_key().decode("ascii")


def _build_fernet(encryption_key: str | None = None) -> Fernet:
    raw = (
        settings.ai_credentials_encryption_key
        if encryption_key is None
        else encryption_key
    )
    cleaned = (raw or "").strip()
    if not cleaned:
        raise CredentialEncryptionUnavailableError(
            "AI_CREDENTIALS_ENCRYPTION_KEY is not configured."
        )
    try:
        return Fernet(cleaned.encode("ascii"))
    except (ValueError, TypeError, UnicodeEncodeError) as error:
        raise CredentialEncryptionConfigError(
            "AI_CREDENTIALS_ENCRYPTION_KEY must be a valid 32-byte URL-safe base64 Fernet key."
        ) from error


def validate_optional_encryption_key(encryption_key: str | None = None) -> None:
    """Validate AI_CREDENTIALS_ENCRYPTION_KEY if non-empty; allow missing/empty keys.

    Raises ``CredentialEncryptionConfigError`` for any malformed non-empty key
    without exposing the key value.
    """
    raw = (
        settings.ai_credentials_encryption_key
        if encryption_key is None
        else encryption_key
    )
    if raw is None:
        return
    if not isinstance(raw, str):
        raise CredentialEncryptionConfigError(
            "AI_CREDENTIALS_ENCRYPTION_KEY must be a valid 32-byte URL-safe base64 Fernet key."
        )
    if not raw.strip():
        return
    _build_fernet(raw)


def is_encryption_key_valid(encryption_key: str | None = None) -> bool:
    """Return True only when an encryption key is present and validly formatted."""
    try:
        _build_fernet(encryption_key)
        return True
    except CredentialCryptoError:
        return False


def encrypt_api_key(
    plaintext_api_key: str,
    *,
    encryption_key: str | None = None,
) -> str:
    """Encrypt a non-empty API key and return an authenticated Fernet token string."""
    if not isinstance(plaintext_api_key, str) or not plaintext_api_key.strip():
        raise ValueError("API key must be a non-empty string.")
    fernet = _build_fernet(encryption_key)
    token = fernet.encrypt(plaintext_api_key.strip().encode("utf-8"))
    return token.decode("ascii")


def decrypt_api_key(
    ciphertext: str,
    *,
    encryption_key: str | None = None,
) -> str:
    """Decrypt and authenticate a stored Fernet ciphertext into the plaintext API key."""
    if not isinstance(ciphertext, str) or not ciphertext.strip():
        raise CredentialDecryptionError("Stored AI credential ciphertext is empty or invalid.")
    fernet = _build_fernet(encryption_key)
    try:
        plaintext_bytes = fernet.decrypt(ciphertext.strip().encode("ascii"))
        plaintext = plaintext_bytes.decode("utf-8").strip()
    except (InvalidToken, ValueError, TypeError, UnicodeError) as error:
        raise CredentialDecryptionError(
            "Stored AI credential could not be decrypted."
        ) from error
    if not plaintext:
        raise CredentialDecryptionError("Stored AI credential decrypted to an empty value.")
    return plaintext
