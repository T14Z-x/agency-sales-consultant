"""Safe, bounded live website URL audit for consultative sales discovery.

Extracts high-level UX, SEO, mobile, and tech-stack signals from public web pages
with strict SSRF protection, short timeouts, and size caps.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from html.parser import HTMLParser
import ipaddress
import re
import socket
from time import perf_counter
from urllib.parse import urljoin, urlparse

import httpx

MAX_HTML_BYTES = 512 * 1024
AUDIT_TIMEOUT_SECONDS = 5.0
MAX_REDIRECTS = 3

_URL_PATTERN = re.compile(
    r"(?:https?://[^\s<>\"'()]+|(?<![@\w])www\.[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+(?:[/?#][^\s<>\"'()]*)?)",
    re.IGNORECASE,
)

_CTA_KEYWORDS = (
    "contact",
    "book",
    "quote",
    "get started",
    "free consultation",
    "demo",
    "buy",
    "shop",
    "order",
    "whatsapp",
    "call",
    "schedule",
)


@dataclass
class WebsiteAuditResult:
    """Structured snapshot of a public website for sales discovery context."""

    requested_url: str
    final_url: str | None = None
    status: str = "ok"  # ok | blocked | unreachable | invalid_url | non_html | error
    status_code: int | None = None
    response_time_ms: int | None = None
    uses_https: bool = False
    title: str | None = None
    meta_description: str | None = None
    has_viewport_meta: bool = False
    h1_headings: list[str] = field(default_factory=list)
    h2_count: int = 0
    image_count: int = 0
    images_missing_alt: int = 0
    link_count: int = 0
    has_cta_signals: bool = False
    platform_hints: list[str] = field(default_factory=list)
    error_note: str | None = None


class _AuditHTMLParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.in_title = False
        self.in_h1 = False
        self.in_ignored_tag = 0
        self.title_parts: list[str] = []
        self.current_h1_parts: list[str] = []
        self.h1_headings: list[str] = []
        self.h2_count = 0
        self.meta_description: str | None = None
        self.has_viewport_meta = False
        self.image_count = 0
        self.images_missing_alt = 0
        self.link_count = 0
        self.cta_found = False

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        tag_lower = tag.lower()
        attr_map = {k.lower(): (v or "") for k, v in attrs}

        if tag_lower in {"script", "style", "noscript", "svg"}:
            self.in_ignored_tag += 1
            return

        if tag_lower == "title":
            self.in_title = True
        elif tag_lower == "h1":
            self.in_h1 = True
            self.current_h1_parts = []
        elif tag_lower == "h2":
            self.h2_count += 1
        elif tag_lower == "meta":
            name = attr_map.get("name", "").strip().lower()
            content = attr_map.get("content", "").strip()
            if name == "description" and content and not self.meta_description:
                self.meta_description = _clean_text(content, 260)
            elif name == "viewport" and content:
                self.has_viewport_meta = True
        elif tag_lower == "img":
            self.image_count += 1
            if not attr_map.get("alt", "").strip():
                self.images_missing_alt += 1
        elif tag_lower == "a":
            self.link_count += 1
            href = attr_map.get("href", "").lower()
            if any(kw in href for kw in ("contact", "book", "quote", "wa.me", "tel:", "mailto:")):
                self.cta_found = True

    def handle_endtag(self, tag: str) -> None:
        tag_lower = tag.lower()
        if tag_lower in {"script", "style", "noscript", "svg"}:
            if self.in_ignored_tag > 0:
                self.in_ignored_tag -= 1
            return

        if tag_lower == "title":
            self.in_title = False
        elif tag_lower == "h1" and self.in_h1:
            self.in_h1 = False
            heading = _clean_text(" ".join(self.current_h1_parts), 120)
            if heading and len(self.h1_headings) < 3:
                self.h1_headings.append(heading)
            self.current_h1_parts = []

    def handle_data(self, data: str) -> None:
        if self.in_ignored_tag > 0:
            return
        if self.in_title:
            self.title_parts.append(data)
        if self.in_h1:
            self.current_h1_parts.append(data)
        if not self.cta_found:
            lowered = data.lower()
            if any(kw in lowered for kw in _CTA_KEYWORDS):
                self.cta_found = True


def _clean_text(text: str, max_len: int) -> str:
    collapsed = " ".join(text.split())
    if len(collapsed) <= max_len:
        return collapsed
    return collapsed[: max_len - 1].rstrip() + "…"


def extract_first_url(text: str) -> str | None:
    """Extract and normalize the first HTTP/HTTPS or www URL from user text."""
    match = _URL_PATTERN.search(text or "")
    if not match:
        return None
    raw = match.group(0).rstrip(".,;:!?)]}\"'")
    if raw.lower().startswith("www."):
        raw = f"https://{raw}"
    parsed = urlparse(raw)
    if parsed.scheme.lower() not in {"http", "https"} or not parsed.netloc:
        return None
    return raw


def _is_public_ip(ip_str: str) -> bool:
    try:
        ip_obj = ipaddress.ip_address(ip_str)
    except ValueError:
        return False
    return bool(
        ip_obj.is_global
        and not ip_obj.is_private
        and not ip_obj.is_loopback
        and not ip_obj.is_link_local
        and not ip_obj.is_multicast
        and not ip_obj.is_reserved
        and not ip_obj.is_unspecified
    )


def is_safe_public_url(url: str) -> tuple[bool, str | None]:
    """Verify URL uses http(s) and resolves only to public global IP addresses."""
    parsed = urlparse(url)
    if parsed.scheme.lower() not in {"http", "https"}:
        return False, "Only HTTP and HTTPS URLs can be inspected."
    hostname = (parsed.hostname or "").strip().lower()
    if not hostname:
        return False, "URL is missing a valid hostname."
    if hostname in {"localhost", "localhost.localdomain"} or hostname.endswith(
        (".local", ".internal", ".localhost")
    ):
        return False, "Local or internal hostnames cannot be inspected."

    # Check direct IP literal
    try:
        ipaddress.ip_address(hostname)
        if not _is_public_ip(hostname):
            return False, "Private or non-public IP addresses cannot be inspected."
        return True, None
    except ValueError:
        pass

    try:
        addr_info = socket.getaddrinfo(hostname, None, type=socket.SOCK_STREAM)
    except OSError:
        return False, "Could not resolve domain name."

    if not addr_info:
        return False, "Could not resolve domain name."

    for entry in addr_info:
        ip_str = entry[4][0]
        if not _is_public_ip(ip_str):
            return False, "Domain resolves to a non-public IP address."

    return True, None


def _detect_platform_hints(html_lower: str, headers: httpx.Headers) -> list[str]:
    hints: list[str] = []
    if "wp-content" in html_lower or "wp-includes" in html_lower:
        hints.append("WordPress")
    if "cdn.shopify.com" in html_lower or "shopify" in headers.get("x-shopid", "").lower():
        hints.append("Shopify")
    if "/_next/static" in html_lower or "next.js" in headers.get("x-powered-by", "").lower():
        hints.append("Next.js")
    if "webflow" in html_lower:
        hints.append("Webflow")
    if "wixstatic.com" in html_lower:
        hints.append("Wix")
    if "squarespace" in html_lower:
        hints.append("Squarespace")
    return hints


def audit_website_url(
    url: str,
    *,
    transport: httpx.BaseTransport | None = None,
    skip_dns_check: bool = False,
) -> WebsiteAuditResult:
    """Fetch a public website safely and extract structured UX/SEO/tech signals."""
    current_url = url
    started = perf_counter()

    try:
        with httpx.Client(
            timeout=AUDIT_TIMEOUT_SECONDS,
            follow_redirects=False,
            headers={"User-Agent": "AgencySalesConsultantAudit/1.0"},
            transport=transport,
        ) as client:
            response: httpx.Response | None = None
            for _ in range(MAX_REDIRECTS + 1):
                if not skip_dns_check:
                    safe, reason = is_safe_public_url(current_url)
                    if not safe:
                        return WebsiteAuditResult(
                            requested_url=url,
                            status="invalid_url",
                            error_note=reason,
                        )
                response = client.get(current_url)
                if response.is_redirect and response.headers.get("location"):
                    current_url = urljoin(current_url, response.headers["location"])
                    continue
                break

            if response is None:
                return WebsiteAuditResult(
                    requested_url=url,
                    status="error",
                    error_note="No response received.",
                )

            if response.is_redirect:
                return WebsiteAuditResult(
                    requested_url=url,
                    final_url=current_url,
                    status="error",
                    status_code=response.status_code,
                    error_note="Too many redirects.",
                )

            elapsed_ms = round((perf_counter() - started) * 1000)
            status_code = response.status_code
            uses_https = urlparse(current_url).scheme.lower() == "https"

            if status_code in {401, 403, 429}:
                return WebsiteAuditResult(
                    requested_url=url,
                    final_url=current_url,
                    status="blocked",
                    status_code=status_code,
                    response_time_ms=elapsed_ms,
                    uses_https=uses_https,
                    error_note=f"Site returned HTTP {status_code} (bot protection or access restricted).",
                )

            if status_code >= 400:
                return WebsiteAuditResult(
                    requested_url=url,
                    final_url=current_url,
                    status="unreachable",
                    status_code=status_code,
                    response_time_ms=elapsed_ms,
                    uses_https=uses_https,
                    error_note=f"Site returned HTTP {status_code}.",
                )

            content_type = response.headers.get("content-type", "").lower()
            if "text/html" not in content_type and "application/xhtml+xml" not in content_type:
                return WebsiteAuditResult(
                    requested_url=url,
                    final_url=current_url,
                    status="non_html",
                    status_code=status_code,
                    response_time_ms=elapsed_ms,
                    uses_https=uses_https,
                    error_note=f"URL returned non-HTML content ({content_type or 'unknown'}).",
                )

            raw_bytes = response.content[:MAX_HTML_BYTES]
            html_text = raw_bytes.decode(response.encoding or "utf-8", errors="replace")
            parser = _AuditHTMLParser()
            parser.feed(html_text)
            parser.close()

            title = _clean_text(" ".join(parser.title_parts), 160) or None
            platform_hints = _detect_platform_hints(html_text.lower(), response.headers)

            return WebsiteAuditResult(
                requested_url=url,
                final_url=current_url,
                status="ok",
                status_code=status_code,
                response_time_ms=elapsed_ms,
                uses_https=uses_https,
                title=title,
                meta_description=parser.meta_description,
                has_viewport_meta=parser.has_viewport_meta,
                h1_headings=parser.h1_headings,
                h2_count=parser.h2_count,
                image_count=parser.image_count,
                images_missing_alt=parser.images_missing_alt,
                link_count=parser.link_count,
                has_cta_signals=parser.cta_found,
                platform_hints=platform_hints,
            )
    except httpx.TimeoutException:
        return WebsiteAuditResult(
            requested_url=url,
            status="unreachable",
            error_note="The website took too long to respond (timed out after 5s).",
        )
    except httpx.HTTPError as exc:
        return WebsiteAuditResult(
            requested_url=url,
            status="unreachable",
            error_note=f"Could not connect to the website: {type(exc).__name__}.",
        )


def format_audit_for_sales_context(audit: WebsiteAuditResult) -> str:
    """Format a WebsiteAuditResult as a concise, untrusted-data context block."""
    if audit.status != "ok":
        return (
            f"Requested URL: {audit.requested_url}\n"
            f"Audit status: {audit.status}\n"
            f"Note: {audit.error_note or 'Could not inspect this URL.'}\n"
            "Instruction: Tell the prospect honestly that the live URL could not be inspected "
            "(and why) without guessing page contents; invite them to share a screenshot if helpful."
        )

    lines = [
        f"Audited URL: {audit.final_url or audit.requested_url}",
        f"HTTP status: {audit.status_code} | Response time: {audit.response_time_ms} ms | HTTPS: {'yes' if audit.uses_https else 'no'}",
        f"Title: {audit.title or '(missing <title>)'}",
        f"Meta description: {audit.meta_description or '(missing meta description)'}",
        f"Mobile viewport meta: {'present' if audit.has_viewport_meta else 'missing'}",
        f"H1 headings ({len(audit.h1_headings)}): {', '.join(audit.h1_headings) if audit.h1_headings else '(none found)'} | H2 count: {audit.h2_count}",
        f"Images: {audit.image_count} total, {audit.images_missing_alt} missing alt text | Links: {audit.link_count}",
        f"CTA / contact signals detected: {'yes' if audit.has_cta_signals else 'none clearly detected'}",
        f"Platform hints: {', '.join(audit.platform_hints) if audit.platform_hints else 'custom / not detected'}",
    ]
    return "\n".join(lines)
