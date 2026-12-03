import { FloatingChatWidget } from '@/components/visitor-chat/FloatingChatWidget';

const SERVICE_DIVISIONS = [
  {
    title: 'Brand & Creative',
    description:
      'Visual identity systems, messaging direction, and creative assets structured around project goals.',
  },
  {
    title: 'Digital Growth',
    description:
      'Campaign planning, funnel analysis, and acquisition channels aligned with measurable targets.',
  },
  {
    title: 'Technology & Digital Products',
    description:
      'Websites, web applications, and product engineering scoped to timeline and technical constraints.',
  },
  {
    title: 'AI & Automation',
    description:
      'Workflow automation and assistant integrations designed with human review and operational safeguards.',
  },
];

export default function WidgetPreviewPage() {
  return (
    <div
      style={{
        minHeight: '100vh',
        background: 'var(--bg-canvas)',
        color: 'var(--text-primary)',
        fontFamily: 'var(--font-sans)',
      }}
    >
      <header
        style={{
          borderBottom: '1px solid var(--border-subtle)',
          background: 'var(--bg-surface)',
        }}
      >
        <div
          style={{
            maxWidth: 1080,
            margin: '0 auto',
            padding: '16px 24px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 16,
            flexWrap: 'wrap',
          }}
        >
          <strong style={{ fontSize: '1.05rem', fontFamily: 'var(--font-display)' }}>
            Agency Studio (Preview)
          </strong>
          <nav
            aria-label="Preview navigation"
            style={{ display: 'flex', gap: 20, fontSize: '0.92rem' }}
          >
            <a href="#about" style={{ color: 'inherit', textDecoration: 'none' }}>
              About
            </a>
            <a
              href="#services"
              style={{ color: 'inherit', textDecoration: 'none' }}
            >
              Services
            </a>
          </nav>
        </div>
      </header>

      <main style={{ maxWidth: 1080, margin: '0 auto', padding: '48px 24px 120px' }}>
        <section
          style={{
            padding: '40px 28px',
            borderRadius: 'var(--radius-xl)',
            background: 'var(--bg-surface)',
            border: '1px solid var(--border-subtle)',
            marginBottom: 40,
          }}
        >
          <p
            style={{
              margin: '0 0 10px',
              fontSize: '0.78rem',
              fontWeight: 600,
              letterSpacing: '0.05em',
              textTransform: 'uppercase',
              color: 'var(--brand-text)',
            }}
          >
            Local Widget Preview
          </p>
          <h1
            style={{
              margin: '0 0 14px',
              fontSize: 'clamp(1.75rem, 3vw, 2.4rem)',
              lineHeight: 1.2,
              letterSpacing: '-0.025em',
            }}
          >
            Multi-division agency capabilities, guided by a consultative assistant
          </h1>
          <p
            style={{
              margin: 0,
              maxWidth: 680,
              color: 'var(--text-secondary)',
              fontSize: '1rem',
              lineHeight: 1.6,
            }}
          >
            This neutral placeholder page previews the floating AI Sales
            Consultant widget over a standard website layout. Use the launcher
            in the bottom-right corner to test conversation flow, attachments,
            privacy controls, and human handoff.
          </p>
        </section>

        <section id="about" style={{ marginBottom: 40 }}>
          <h2 style={{ margin: '0 0 10px', fontSize: '1.35rem' }}>
            About This Preview Environment
          </h2>
          <p
            style={{
              margin: 0,
              maxWidth: 740,
              color: 'var(--text-secondary)',
              lineHeight: 1.65,
            }}
          >
            The page scrolls normally while the floating widget stays anchored
            above page content. All chat requests reuse the existing FastAPI
            visitor endpoints and `useVisitorChat` hook.
          </p>
        </section>

        <section id="services">
          <h2 style={{ margin: '0 0 18px', fontSize: '1.35rem' }}>
            Service Divisions
          </h2>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
              gap: 16,
            }}
          >
            {SERVICE_DIVISIONS.map((division) => (
              <article
                key={division.title}
                style={{
                  padding: 20,
                  borderRadius: 'var(--radius-lg)',
                  background: 'var(--bg-surface)',
                  border: '1px solid var(--border-subtle)',
                }}
              >
                <h3 style={{ margin: '0 0 8px', fontSize: '1.02rem' }}>
                  {division.title}
                </h3>
                <p
                  style={{
                    margin: 0,
                    color: 'var(--text-secondary)',
                    fontSize: '0.9rem',
                    lineHeight: 1.55,
                  }}
                >
                  {division.description}
                </p>
              </article>
            ))}
          </div>
        </section>
      </main>

      <FloatingChatWidget />
    </div>
  );
}
