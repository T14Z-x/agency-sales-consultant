CREATE TABLE IF NOT EXISTS service_catalog (
    id VARCHAR(64) PRIMARY KEY,
    slug VARCHAR(64) NOT NULL UNIQUE,
    name VARCHAR(160) NOT NULL,
    description TEXT NOT NULL,
    capabilities_json JSON NOT NULL DEFAULT '[]',
    exclusions_json JSON NOT NULL DEFAULT '[]',
    approval_status VARCHAR(24) NOT NULL DEFAULT 'draft'
        CHECK (approval_status IN ('draft', 'approved', 'archived')),
    version INTEGER NOT NULL DEFAULT 1,
    approved_by VARCHAR(64) REFERENCES admin_users(id) ON DELETE SET NULL,
    approved_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO service_catalog (
    id,
    slug,
    name,
    description,
    capabilities_json,
    exclusions_json,
    approval_status
)
VALUES
(
    'svc_business_website',
    'business-website',
    'Business Website',
    'Professional company website to present your brand, services, and capture enquiries.',
    '["company profile", "service pages", "contact and lead forms", "mobile responsive design", "basic on-page SEO"]',
    '["online cart and checkout", "custom user portals", "ERP integrations"]',
    'draft'
),
(
    'svc_ecommerce_website',
    'ecommerce-website',
    'E-commerce Website',
    'Online store for selling products with catalogue management, cart, checkout, and order tracking.',
    '["product catalogue", "shopping cart", "online checkout", "payment gateway integration", "order management"]',
    '["custom multi-vendor marketplace", "native mobile apps", "warehouse ERP software"]',
    'draft'
),
(
    'svc_landing_page',
    'landing-page',
    'Landing Page',
    'Focused single-page site designed around one campaign, product launch, or conversion goal.',
    '["single campaign page", "conversion-focused layout", "lead capture form", "analytics tracking"]',
    '["multi-page CMS", "e-commerce checkout", "user authentication"]',
    'draft'
),
(
    'svc_custom_website',
    'custom-website',
    'Custom Website',
    'Tailored marketing or content website with bespoke layout, structure, and interactive sections.',
    '["bespoke UI design", "custom content structure", "CMS integration", "interactive components"]',
    '["complex multi-role SaaS workflows", "native mobile apps"]',
    'draft'
),
(
    'svc_portfolio_website',
    'portfolio-website',
    'Portfolio Website',
    'Visual showcase website for creatives, agencies, or consultants to display work samples and case studies.',
    '["project galleries", "case study pages", "about and bio", "contact enquiry form"]',
    '["e-commerce checkout", "booking calendar engine"]',
    'draft'
),
(
    'svc_booking_website',
    'booking-website',
    'Booking Website',
    'Website with appointment, class, or reservation scheduling and customer booking notifications.',
    '["availability calendar", "time-slot booking", "service selection", "booking confirmation emails"]',
    '["full hospital or clinic EHR", "custom marketplace payouts"]',
    'draft'
),
(
    'svc_website_redesign',
    'website-redesign',
    'Website Redesign',
    'Modernize an existing website to improve visual design, speed, mobile usability, and conversion.',
    '["UX and layout refresh", "mobile responsiveness", "speed optimization", "content restructuring"]',
    '["unrelated backend software rebuilds without scoping"]',
    'draft'
),
(
    'svc_maintenance_seo',
    'website-maintenance-seo',
    'Website Maintenance & SEO',
    'Ongoing site updates, backups, security monitoring, and search engine optimization.',
    '["regular backups", "security and plugin updates", "technical SEO checks", "performance monitoring"]',
    '["paid ad spend management", "full website rebuilds"]',
    'draft'
),
(
    'svc_custom_web_app',
    'custom-web-app',
    'Custom Web Application',
    'Interactive web software with user accounts, role permissions, dashboards, and custom workflows.',
    '["user accounts and roles", "custom workflows", "admin dashboards", "API integrations", "database-backed tools"]',
    '["fixed-price delivery without technical scoping"]',
    'draft'
)
ON CONFLICT (slug) DO NOTHING;
