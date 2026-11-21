ALTER TABLE service_catalog
    ADD COLUMN IF NOT EXISTS division VARCHAR(32) NOT NULL DEFAULT 'tech-products',
    ADD COLUMN IF NOT EXISTS deliverables_json JSON NOT NULL DEFAULT '[]',
    ADD COLUMN IF NOT EXISTS engagement_models_json JSON NOT NULL DEFAULT '["project"]',
    ADD COLUMN IF NOT EXISTS requires_discovery BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE leads
    ADD COLUMN IF NOT EXISTS recommended_services_json JSON NOT NULL DEFAULT '[]',
    ADD COLUMN IF NOT EXISTS requires_technical_review BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE service_catalog
SET requires_discovery = TRUE
WHERE slug = 'custom-web-app';

INSERT INTO service_catalog (
    id,
    slug,
    division,
    name,
    description,
    capabilities_json,
    exclusions_json,
    deliverables_json,
    engagement_models_json,
    requires_discovery,
    approval_status
)
VALUES
(
    'svc_brand_strategy',
    'brand-strategy-identity',
    'brand-creative',
    'Brand Strategy & Identity',
    'Brand positioning, messaging direction, logo suite, visual identity systems, and brand guidelines.',
    '["brand discovery", "positioning and messaging", "logo design", "visual identity", "brand guidelines"]',
    '["trademark legal registration", "print production vendor fees"]',
    '["brand strategy summary", "logo suite", "colour and typography system", "brand guidelines"]',
    '["project"]',
    FALSE,
    'draft'
),
(
    'svc_ui_ux_design',
    'ui-ux-website-design',
    'brand-creative',
    'UI/UX & Website Design',
    'UX research, information architecture, wireframes, responsive interface design, and design systems.',
    '["UX research", "user flows", "wireframes", "UI design", "design systems", "Figma prototypes"]',
    '["front-end or back-end code implementation unless scoped separately"]',
    '["sitemap", "user flows", "wireframes", "high-fidelity UI designs", "design handoff files"]',
    '["project"]',
    FALSE,
    'draft'
),
(
    'svc_graphic_design',
    'graphic-design-production',
    'brand-creative',
    'Graphic Design & Creative Production',
    'Campaign graphics, social media creatives, pitch decks, and digital or print marketing collateral.',
    '["campaign graphics", "social media creatives", "pitch decks", "print collateral", "visual content systems"]',
    '["physical printing and shipping costs"]',
    '["campaign concepts", "social media artwork", "ad creatives", "presentation layouts"]',
    '["project", "retainer"]',
    FALSE,
    'draft'
),
(
    'svc_video_motion',
    'video-motion-ai-creative',
    'brand-creative',
    'Video, Motion & AI-Assisted Creative',
    'Video editing, motion graphics, short-form promotional videos, and AI-assisted UGC-style ad creatives.',
    '["video editing", "motion graphics", "short-form reels", "AI UGC video ads", "campaign video assets"]',
    '["on-location film crew production unless agreed separately"]',
    '["edited videos", "motion assets", "short-form ad variations", "platform-ready exports"]',
    '["project", "retainer"]',
    FALSE,
    'draft'
),
(
    'svc_digital_strategy',
    'digital-marketing-strategy',
    'digital-growth',
    'Digital Marketing Strategy',
    'Channel planning, audience and customer journey mapping, campaign strategy, and performance reviews.',
    '["channel planning", "campaign strategy", "customer journey mapping", "marketing audit"]',
    '["paid media ad spend", "guaranteed revenue outcomes"]',
    '["digital channel plan", "audience journey map", "campaign optimisation recommendations"]',
    '["project", "discovery"]',
    FALSE,
    'draft'
),
(
    'svc_performance_ads',
    'performance-marketing-ads',
    'digital-growth',
    'Performance Marketing & Paid Ads',
    'Meta (Facebook/Instagram) and Google paid advertising setup, creative testing, and campaign optimisation.',
    '["Meta ads", "Facebook and Instagram ads", "Google ads", "campaign setup", "A/B testing", "ROAS optimisation"]',
    '["advertising media spend", "guaranteed ad performance or sales"]',
    '["campaign plan", "ad account and campaign setup", "optimisation actions", "performance reports"]',
    '["retainer"]',
    FALSE,
    'draft'
),
(
    'svc_social_media',
    'social-media-management',
    'digital-growth',
    'Social Media Management & Content',
    'Monthly content calendars, profile management, creative coordination, publishing workflows, and reporting.',
    '["social media planning", "content calendar", "page management", "post creatives", "monthly reporting"]',
    '["24/7 crisis PR", "paid ad spend"]',
    '["monthly content calendar", "agreed post assets and captions", "publishing support", "monthly summary"]',
    '["retainer"]',
    FALSE,
    'draft'
),
(
    'svc_seo',
    'seo-optimization',
    'digital-growth',
    'Search Engine Optimisation (SEO)',
    'Technical and on-page SEO audits, keyword planning, metadata updates, and search visibility monitoring.',
    '["SEO audit", "on-page optimisation", "technical SEO", "keyword planning", "search visibility monitoring"]',
    '["guaranteed search rankings or traffic volume", "paid link buying"]',
    '["SEO audit", "prioritised recommendations", "metadata and on-page updates", "content briefs"]',
    '["project", "retainer"]',
    FALSE,
    'draft'
),
(
    'svc_ecom_growth',
    'ecommerce-growth-marketing',
    'digital-growth',
    'E-commerce Growth Marketing',
    'Paid acquisition, promotional creatives, and conversion journey optimisation for online stores.',
    '["e-commerce campaigns", "paid acquisition", "conversion optimisation", "promotional creative"]',
    '["advertising media spend", "guaranteed revenue"]',
    '["campaign plan", "promotional creative direction", "paid campaign management", "CRO recommendations"]',
    '["retainer"]',
    FALSE,
    'draft'
),
(
    'svc_crm_erp',
    'crm-erp-systems',
    'tech-products',
    'CRM & ERP Systems',
    'CRM customisation, ERP and business management systems, sales workflows, and operational reporting.',
    '["CRM development", "ERP systems", "sales workflows", "operational reporting", "process digitisation"]',
    '["fixed quote without prior discovery and process mapping"]',
    '["discovery and process map", "configured CRM or ERP modules", "user testing", "training and handover"]',
    '["discovery", "project"]',
    TRUE,
    'draft'
),
(
    'svc_ai_chatbots',
    'ai-support-chatbots',
    'ai-automation',
    'AI Customer Support Chatbots',
    'Website AI chatbots with FAQ/knowledge-base retrieval, enquiry routing, and human handoff workflows.',
    '["AI chatbot", "FAQ assistant", "RAG knowledge retrieval", "enquiry routing", "human handoff"]',
    '["third-party LLM API token costs", "unverified client knowledge accuracy"]',
    '["use-case definition", "chatbot configuration", "agreed integrations", "testing and handover"]',
    '["project", "discovery"]',
    TRUE,
    'draft'
),
(
    'svc_ai_sales_agents',
    'ai-sales-agents',
    'ai-automation',
    'AI Sales Agents & Lead Qualification',
    'AI-assisted enquiry handling, structured lead qualification, CRM workflows, and follow-up routing.',
    '["AI sales agent", "lead qualification", "lead capture", "CRM workflow integration", "routing automation"]',
    '["autonomous binding pricing or contracts", "third-party API consumption fees"]',
    '["qualification design", "agent implementation", "CRM or channel integration", "testing and review"]',
    '["project", "discovery"]',
    TRUE,
    'draft'
),
(
    'svc_workflow_automation',
    'workflow-automation',
    'ai-automation',
    'Business Process & Workflow Automation',
    'Cross-platform automation using n8n and Make for forms, notifications, approvals, and data sync.',
    '["n8n automation", "Make automation", "cross-platform sync", "notification workflows", "task automation"]',
    '["third-party SaaS subscription fees"]',
    '["process map", "automation workflows", "error handling", "documentation and handover"]',
    '["project", "retainer"]',
    FALSE,
    'draft'
),
(
    'svc_ai_integrations',
    'ai-integrations-consulting',
    'ai-automation',
    'AI Integrations & Consulting',
    'AI opportunity assessments, model API integrations, custom AI features, and technical architecture.',
    '["AI consulting", "model API integration", "custom AI features", "AI agent architecture"]',
    '["third-party API usage fees", "fixed price without technical scoping"]',
    '["discovery findings", "recommended architecture", "prototype or implementation", "usage guidance"]',
    '["discovery", "project"]',
    TRUE,
    'draft'
),
(
    'svc_rag_solutions',
    'rag-knowledge-solutions',
    'ai-automation',
    'RAG & Knowledge-Base Solutions',
    'Document ingestion pipelines, internal knowledge assistants, semantic retrieval, and evaluation.',
    '["RAG pipeline", "document retrieval", "internal knowledge assistant", "semantic search", "evaluation"]',
    '["third-party embedding or LLM API fees"]',
    '["ingestion pipeline", "retrieval configuration", "assistant interface", "evaluation tests"]',
    '["discovery", "project"]',
    TRUE,
    'draft'
)
ON CONFLICT (slug) DO NOTHING;
