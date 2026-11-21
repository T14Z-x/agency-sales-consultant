"""Tests for safe live website URL auditing and SSRF protection."""

import httpx

from app.url_audit import (
    audit_website_url,
    extract_first_url,
    format_audit_for_sales_context,
    is_safe_public_url,
)


def test_extract_first_url_normalizes_and_ignores_emails():
    assert extract_first_url("Can you review https://example.com/pricing?") == "https://example.com/pricing"
    assert extract_first_url("Check www.myagency.co/work, thanks!") == "https://www.myagency.co/work"
    assert extract_first_url("Email me at founder@example.com please") is None
    assert extract_first_url("No links here") is None


def test_ssrf_blocks_private_and_local_targets():
    for bad_url in [
        "http://localhost:8000/health",
        "http://127.0.0.1/admin",
        "http://192.168.1.10/",
        "http://10.0.0.1/",
        "http://169.254.169.254/latest/meta-data/",
        "http://internal-db.local/",
        "ftp://example.com/file",
    ]:
        safe, reason = is_safe_public_url(bad_url)
        assert not safe, f"Expected {bad_url} to be blocked"
        assert reason


def test_audit_website_url_extracts_ux_seo_and_platform_signals():
    html = """
    <!doctype html>
    <html>
      <head>
        <title>Acme Bakery — Fresh Artisan Bread</title>
        <meta name="description" content="Order fresh sourdough online in Dhaka.">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <script src="/_next/static/chunks/main.js"></script>
      </head>
      <body>
        <h1>Fresh Bread Delivered Daily</h1>
        <h2>Our Menu</h2>
        <h2>How Ordering Works</h2>
        <img src="/hero.jpg" alt="Sourdough loaf">
        <img src="/gallery.jpg">
        <a href="/contact">Book a tasting</a>
      </body>
    </html>
    """
    transport = httpx.MockTransport(
        lambda request: httpx.Response(
            200,
            headers={"content-type": "text/html; charset=utf-8"},
            text=html,
        )
    )

    result = audit_website_url(
        "https://acmebakery.example",
        transport=transport,
        skip_dns_check=True,
    )

    assert result.status == "ok"
    assert result.status_code == 200
    assert result.uses_https is True
    assert result.title == "Acme Bakery — Fresh Artisan Bread"
    assert result.meta_description == "Order fresh sourdough online in Dhaka."
    assert result.has_viewport_meta is True
    assert result.h1_headings == ["Fresh Bread Delivered Daily"]
    assert result.h2_count == 2
    assert result.image_count == 2
    assert result.images_missing_alt == 1
    assert result.link_count == 1
    assert result.has_cta_signals is True
    assert "Next.js" in result.platform_hints

    formatted = format_audit_for_sales_context(result)
    assert "Acme Bakery" in formatted
    assert "missing alt text" in formatted
    assert "Next.js" in formatted


def test_audit_website_url_handles_403_and_non_html_gracefully():
    blocked_transport = httpx.MockTransport(
        lambda request: httpx.Response(403, text="Forbidden")
    )
    blocked = audit_website_url(
        "https://protected.example",
        transport=blocked_transport,
        skip_dns_check=True,
    )
    assert blocked.status == "blocked"
    assert blocked.status_code == 403
    assert "blocked" in format_audit_for_sales_context(blocked)

    pdf_transport = httpx.MockTransport(
        lambda request: httpx.Response(
            200,
            headers={"content-type": "application/pdf"},
            content=b"%PDF-1.4",
        )
    )
    non_html = audit_website_url(
        "https://brochure.example/deck.pdf",
        transport=pdf_transport,
        skip_dns_check=True,
    )
    assert non_html.status == "non_html"
