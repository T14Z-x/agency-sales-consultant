# 12 — Security, Privacy and Governance

## Security objectives

Protect prospect information, agency knowledge, credentials, business operations and external integrations against unauthorized access, disclosure, manipulation and misuse.

## Identity and access

- Separate prospect and operator experiences.
- Authenticate operators.
- Apply role-based access control and least privilege.
- Restrict administrative and commercial actions to authorized roles.
- Use short-lived, secure session credentials where appropriate.
- Protect cookies with secure, HttpOnly and SameSite settings when cookie sessions are used.
- Add MFA for privileged operator accounts where supported.

## Data protection

- Use TLS in transit.
- Encrypt databases, backups and object storage at rest.
- Store secrets in environment injection or a secrets manager.
- Minimize collection of personal data.
- Restrict transcript access.
- Define retention by data category and purpose.
- Support correction, export and deletion workflows where legally required.
- Ensure logs do not accidentally contain secrets or unnecessary personal information.

## Consent and international obligations

The agency serves international prospects. Determine applicable privacy and electronic-marketing requirements based on the prospect's location, channel and business context. Obtain legal advice for applicable obligations; this document is not legal advice.

Record consent/notice versions and purposes. Marketing consent must not be assumed from starting a support or sales conversation. Provide a clear opt-out where applicable.

## AI-specific threats

- Prompt injection in user messages and documents.
- Malicious or misleading retrieved content.
- Tool misuse and unauthorized actions.
- Cross-customer or cross-tenant data leakage.
- Data exfiltration through model prompts/logs.
- Model hallucination and unsupported commercial claims.
- Denial of service and cost-exhaustion attacks.

## Mitigations

- Treat all external content as untrusted.
- Use allowlisted tools with typed schemas.
- Apply authorization outside the model.
- Require confirmation/approval for consequential actions.
- Restrict outbound network destinations.
- Limit file type, size and parsing resources.
- Apply rate limits, quotas and token limits.
- Separate public and internal knowledge.
- Test tenant isolation if multi-tenant.
- Maintain audit logs for approvals and external actions.
- Red-team prompt injection and data leakage.

## Human approval

Human approval is mandatory for:
- Final price/quotation.
- Discounts or commercial exceptions.
- Contractual terms.
- Scope commitments outside approved catalogue.
- Delivery commitments.
- Refunds, payment actions or binding orders.
- Sensitive/high-risk integrations.

## Incident response

Define owners and procedures for credential exposure, data breach, prompt-injection exploitation, provider compromise, accidental disclosure and service outage. Include containment, investigation, notification assessment, recovery and lessons learned.

## Production readiness gate

Do not launch publicly until authentication, authorization, privacy notice, retention, deletion, backup/restore, monitoring, rate limits, secrets management and incident ownership are in place.
