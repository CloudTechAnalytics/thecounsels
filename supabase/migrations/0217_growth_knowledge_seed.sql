-- ============================================================================
-- Migration 0217 — Counsel Growth AI: starting knowledge base.
--
-- PUBLISHED documents contain only facts taken from the live product:
--   src/features/landing/lib/pricing-data.ts (public prices),
--   public.plans.features in production (what each plan really unlocks),
--   the onboarding flow (30-day trial, Paystack, NGN only),
--   src/features/landing/pages/features-page.tsx (feature descriptions),
--   and John's own approved outreach emails (templates).
-- DRAFT documents (objection answers, limitations, scripts) need John's
-- review before the assistant will use them.
-- Placeholders in templates: {firm} {first_name} {trial_end} {pain}
-- Idempotent: each document is inserted only if its title is not there yet.
-- ============================================================================

insert into growth.knowledge_documents (title, category, template_key, status, source, tags, body)
select x.title, x.category, x.template_key, x.status, x.source, x.tags, x.body
  from (values

('What The Counsel is', 'product_overview', null, 'published',
 'thecounsels.org Features page; plans table', array['overview','what is'],
$t$The Counsel is practice management software for law firms across Africa, built by CloudTech Analytics. It runs a law firm from one place: matters (cases), clients, court dates and hearings, documents, tasks, time and billing, reports, team messaging, and HR (staff records, leave, and on larger plans appraisals and payroll).

Each firm gets its own private workspace. Staff sign in with their own accounts and see what their role allows.

Website: https://thecounsels.org. Every firm can try it free for 30 days, no card needed.$t$),

('Plans and prices', 'plans_pricing', null, 'published',
 'src/features/landing/lib/pricing-data.ts; public.plans (production)', array['price','pricing','cost','plan','basic','professional','business','enterprise','naira'],
$t$All prices are in Nigerian naira (NGN) and are per firm, not per user.

Basic: N15,000 per month (N41,000 per quarter, N77,000 for 6 months, N150,000 per year). Up to 3 users, 10 GB storage. For solo lawyers and small firms. Includes core matter management, clients and contacts, documents, hearings and calendar, tasks, billing and reports.

Professional: N50,000 per month (N135,000 per quarter, N258,000 for 6 months, N500,000 per year). Up to 10 users, 250 GB storage. Everything in Basic, plus the AI assistant, the HR workspace (employees, reporting lines, leave, onboarding, HR documents and HR requests), team messaging, WhatsApp reminders and appointments.

Business: N100,000 per month (N270,000 per quarter, N516,000 for 6 months, N1,000,000 per year). Up to 25 users, 500 GB storage. Everything in Professional, plus appraisals, payroll and payslips, fund requests, expense retirement and the approval centre, circulars, inventory, power management and surveys.

Enterprise: custom price, custom number of users and storage. Everything in Business, with custom integrations, custom workflows and dedicated onboarding. Talk to sales.

Paying yearly costs the same as 10 months (two months free). Payment is by card or bank through Paystack.$t$),

('Free trial and how to start', 'onboarding', null, 'published',
 'Onboarding flow (plan-step.tsx, onboarding-page.tsx); 1-2-3 email', array['trial','free','sign up','start','register','card'],
$t$Free trial: any firm can try The Counsel free for 30 days. No card is needed to start.

How to start: go to https://thecounsels.org, create an account, verify your email, then set up your firm (name, country) and choose the free trial or a paid plan. The firm's workspace is ready straight away, and you can add your colleagues.

When the trial ends, the firm picks a plan and pays through Paystack to keep using it. Data entered during the trial stays in the workspace.$t$),

('What The Counsel does, feature by feature', 'features', null, 'published',
 'src/features/landing/pages/features-page.tsx', array['features','matters','cases','clients','hearings','court','documents','billing','invoices','reports','tasks','messaging','hr','assistant'],
$t$Dashboard: log in and see what needs you today, without opening five tools or calling the office.

Matters (cases): every case from intake to close. Each matter is numbered and has a status, a client, a practice area and a named lead lawyer, so nobody has to ask where a case stands. Each matter has its own timeline, documents and notes.

Clients: one record for every client, individuals and companies, with their contacts and every matter they are connected to.

Court dates and hearings: record the court, judge, courtroom, date and outcome on the matter. Everyone sees the same date, and reminders go out before the day. There is also a firm calendar.

Documents: contracts, filings and evidence are stored against the matter in private storage, so finding a document never means searching someone's inbox.

Time and billing: log time and expenses, turn unbilled work into numbered invoices and record payments, with earned, collected and owed always in view.

Reports: financial, productivity, matter and client reports, filtered by date, lawyer, client or practice area.

Tasks: assign work to a named person, tie it to a matter, set a priority and a due date.

Team messaging: firm channels and direct messages beside your matters (Professional and above).

HR: staff records, departments, leave and HR requests (Professional and above); appraisals, payroll and payslips on Business and above.

AI assistant: ask about your own hearings, tasks and appointments in plain language, or have a matter summarised (Professional and above).$t$),

-- ── Templates (John's approved wording) ─────────────────────────────────────
('Cold email: 1, 2 or 3?', 'template', 'cold_first_touch', 'published',
 'Instagram-Outreach/email-template-1-2-3.html (approved by John 23 Nov 2026)', array['cold email','first touch'],
$t$Subject: Quick one for {firm}: 1, 2 or 3?

Good day {firm} team,

I'm John Adeleke. I build The Counsel, software that runs a law firm from one place, for firms across Africa.

I'll keep this short. Managing partners keep telling us about the same three problems. Which one costs {firm} the most right now?

1. Court dates. Hearings and adjournments live in a diary or a WhatsApp group, and someone finds out too late.
2. Unbilled time. Hours that were worked but never reached an invoice, and fees nobody followed up.
3. Staff admin. Leave, payroll, staff advances and approvals run on paper and spreadsheets.

Just reply with the number. I'll send back a short video showing how firms fix that exact problem in The Counsel. No call, no obligation.

Prefer to look for yourself? thecounsels.org is free for 30 days, no card needed.

Best regards,
John Adeleke
Founder, The Counsel

You're receiving this because {firm} publishes this address as a business contact. If this isn't relevant, just reply STOP and I won't email again.$t$),

('Follow-up: no reply yet', 'template', 'followup_no_response', 'published',
 'Follow-up wording approved by John 1 Dec 2026', array['follow up','no response'],
$t$Subject: Following up: 1, 2 or 3 for {firm}?

Hello {firm} team,

A quick follow-up to my earlier email. Which of these takes up the most time at {firm}?

1. Court dates and cause lists that keep shifting
2. Billable time that never makes it onto an invoice
3. Staff admin: leave, appraisals and payroll

Just reply with the number and I'll send you a short video showing how The Counsel handles it. Or try it yourself, free for 30 days: https://thecounsels.org

This is my only follow-up. If it isn't relevant, reply STOP and I won't email you again.

John Adeleke
Founder, The Counsel (CloudTech Analytics)$t$),

('Trial check-in', 'template', 'trial_checkin', 'published',
 'Trial check-in wording approved by John 1 Dec 2026', array['trial','check in'],
$t$Subject: How is The Counsel working for {firm}?

Hello {first_name},

Thank you for trying The Counsel. Your free trial runs until {trial_end}, so I wanted to check in: is everything working the way you need it to?

If it would help, I can give you or your colleagues a 15-minute walkthrough of the parts that matter most to you (court dates, billing, documents or staff), at a time that suits you. Just reply with a time.

John Adeleke
Founder, The Counsel$t$),

-- ── Drafts for John to review ───────────────────────────────────────────────
('After a demo', 'template', 'post_demo', 'draft',
 'Draft by the assistant setup — review before publishing', array['demo','after demo'],
$t$Subject: Thank you, {firm}: next steps with The Counsel

Hello {first_name},

Thank you for your time today. As promised, here is a short summary.

You mentioned {pain}. In The Counsel that is handled by [fill in the feature you showed].

Next step: start your free 30-day trial at https://thecounsels.org (no card needed), and I can set up your workspace with you on a short call. Which day this week suits you?

John Adeleke
Founder, The Counsel$t$),

('Trial ending soon', 'template', 'trial_ending', 'draft',
 'Draft — review before publishing', array['trial','ending','convert'],
$t$Subject: Your The Counsel trial ends on {trial_end}

Hello {first_name},

Your free trial of The Counsel ends on {trial_end}. To keep your matters, documents and data, choose a plan in Firm Settings > Plan & Billing before then.

Most firms your size choose [Basic / Professional / Business]. Paying yearly gives you two months free.

If you have any questions, reply to this email and I'll help.

John Adeleke
Founder, The Counsel$t$),

('LinkedIn: connection note', 'template', 'linkedin_note', 'draft',
 'Draft based on John''s LinkedIn outreach (linkedin-log.md) — review', array['linkedin'],
$t$Hello {first_name}, I build The Counsel, software that runs a law firm from one place (court dates, billing, documents and staff). Quick question: which costs your firm more time, 1) shifting court dates, 2) unbilled hours, or 3) staff admin? Happy to send a 2-minute video for whichever it is. If you know a managing partner or practice manager who would find it useful, an introduction would mean a lot.$t$),

('Objection: "We are not considering software right now"', 'objection', null, 'draft',
 'Draft from real replies (linkedin-log.md) — review', array['timing','not now','later'],
$t$Acknowledge it and do not push. Suggested reply: "Understood, thank you for letting me know. Would it be all right if I checked back in a few months? If it helps in the meantime, the free 30-day trial needs no card, so your team can look at it whenever it suits." Then set a follow-up for 3 months and do not contact before then. If they say no to that too, mark them Do not contact.$t$),

('Objection: "We already use another system"', 'objection', null, 'draft',
 'Draft from real replies (a prospect uses a competitor) — review', array['competitor','already have','existing system'],
$t$Ask what they like about it and what they wish it did better. Do not criticise the other product. Points to make only if true for them: The Counsel covers cases, court dates, billing AND HR/payroll in one place (Business plan), so firms can stop paying for several tools; prices are per firm in naira, not per user; the 30-day trial needs no card. [John to add: how we help firms move their existing data across.]$t$),

('Objection: "It is too expensive"', 'objection', null, 'draft',
 'Draft — review', array['price','expensive','cost','budget'],
$t$Check the plan fits their size first: a firm of up to 3 people only needs Basic at N15,000 a month. Prices are per firm, not per user, so a 10-person firm on Professional pays N50,000 a month in total, about N5,000 per person. Paying yearly gives two months free. Ask what one missed court date or one unbilled week of work costs them. [John to decide: whether any setup or onboarding is offered free, as offered to some firms.]$t$),

('Objection: "Is our data safe?"', 'objection', null, 'draft',
 'Draft — John to confirm hosting and backup facts before publishing', array['security','data','privacy','safe','confidential'],
$t$Each firm's data is kept separate from every other firm's at the database level, and each person only sees what their role allows. Documents are kept in private storage, not public links. [John to confirm before publishing: where the data is hosted, backup frequency, and any certifications. Do not state anything here that is not confirmed.]$t$),

('Known limitations', 'limitations', null, 'draft',
 'Draft — John to complete', array['limitations','not supported','currency'],
$t$Payments: plans can currently only be paid in Nigerian naira (NGN) through Paystack; other currencies are not yet available at checkout.
Office documents (Word, Excel, PowerPoint) are previewed with Microsoft's online viewer; PDFs and images open directly in the app.
[John to add anything else prospects ask for that The Counsel does not do yet.]$t$)

) as x(title, category, template_key, status, source, tags, body)
where not exists (select 1 from growth.knowledge_documents d where d.title = x.title);
