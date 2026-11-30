# LAMMA — Legal & operational approvals checklist

> **Not legal advice.** This list records what the platform is likely to need in Saudi Arabia, so that each item can be verified by a qualified lawyer, tax advisor or the relevant authority.
>
> **Nothing here is marked "compliant".** An item is only ticked when there is written evidence (licence, registration certificate, adviser sign-off) stored in the project records.

| # | Area | What needs to be confirmed | Who verifies | Platform support today | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | Company & e-commerce | Commercial registration covering online marketplace activity. Disclosures required under the E-Commerce Law and its regulations (business identity, CR number, contact details, terms, prices, delivery and returns) | Lawyer · Ministry of Commerce | Footer and legal pages: ⬜ | ☐ |
| 2 | Marketplace liability | Platform vs merchant responsibilities. Merchant agreement (commission, payouts, SLAs, chargebacks, prohibited items). Customer terms of service | Lawyer | Merchant onboarding captures CR number: 🟡 | ☐ |
| 3 | Personal data (PDPL) | Privacy notice, lawful basis and consent, data-subject requests, retention, breach procedure, processor contracts, rules on transferring data outside the Kingdom (affects hosting region and SaaS providers) | Lawyer / DPO · SDAIA | Minimal data collection, masked phones in logs, per-order secret links: ✅. Consent and data-subject tooling: ⬜ | ☐ |
| 4 | VAT & e-invoicing | VAT registration and threshold. Whether LAMMA acts as agent or principal for merchant sales. How prices and VAT are displayed. E-invoicing (FATOORA) obligations for LAMMA and merchants. VAT on commissions and delivery fees | Tax advisor · ZATCA | No VAT logic yet. Emails make no VAT claim: ⬜ | ☐ |
| 5 | Payments | Use a licensed payment provider. Whether collecting on behalf of merchants and splitting payouts needs a specific provider product or licence. Refund and chargeback handling. **Pooled group payments** | Payment provider + lawyer · SAMA rules | Demo provider only; no card data ever touches LAMMA: ✅. Real provider: ⬜ | ☐ |
| 6 | SMS / WhatsApp | Registered SMS sender ID. Consent for marketing messages. WhatsApp Business policy opt-in | SMS provider · CST · Meta | OTP only (transactional). Marketing consent: ⬜ | ☐ |
| 7 | Food merchants | Licences for merchants selling cakes, chocolate and desserts (municipal and food-safety). Delivery temperature and handling | Merchant onboarding + lawyer · SFDA / municipality | Document upload in onboarding: ⬜ | ☐ |
| 8 | Cosmetics & perfumes | Product registration or notification requirements for beauty, skincare and fragrance items | Merchant onboarding · SFDA | ⬜ | ☐ |
| 9 | Toys & baby products | Conformity and safety certificates for toys and children's products | Merchant onboarding · SASO (SABER) | Age-suitability filters exist: ✅. Certificates: ⬜ | ☐ |
| 10 | Consumer protection | Return and refund rules, especially exceptions for perishable and personalised items. Cancellation windows. Complaint handling | Lawyer · Ministry of Commerce | Cancel before acceptance, refund on rejection: ✅. Returns flow: ⬜ | ☐ |
| 11 | Brand | Register the LAMMA / لَمّة name and the new logo as trademarks. Confirm rights in the logo artwork with its designer | Trademark agent · SAIP | ⬜ | ☐ |
| 12 | Images | Usage rights for product photos. Some supplied photos show third-party packaging | Lawyer / merchants | Flagged in README: ✅ | ☐ |
| 13 | Security | Penetration test before launch. Payment provider security requirements. Incident response plan. Backup and restore drills (first drill passed, see `AUDIT.md`) | Security firm | RBAC, rate limits, audit (⬜ Phase 2), backups: 🟡 | ☐ |
| 14 | Accessibility | No specific legal mandate identified. Target WCAG 2.1 AA as good practice | Internal QA | Contrast checked for brand tokens: 🟡 | ☐ |

**Release gate:** real customer payments stay disabled until items 1–5, 10 and 13 have written sign-off, and merchant contracts, payout handling and refund flows are in place.
