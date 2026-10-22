# CLAUDE.md

## Internal architecture doc — keep in sync

There is a canonical internal architecture / study doc for this gateway in Notion:

**LetzTech Payment Gateway — Architecture & Study Guide**
https://app.notion.com/p/3e5b29222290810a8adfd181f77c5c75?pvs=204

Treat this as the internal reference doc for the system. **Whenever you make a change
that affects anything documented there, update the Notion doc in the same session** —
do not let it drift. That includes:

- New/changed modules, services, or their dependencies (Level 3 module map)
- New endpoints or changes to the payment flow (§5 sequence diagram)
- Changes to `ALLOWED_TRANSITIONS` or payment statuses (§6 state machine)
- Schema/entity changes (§7 data model / ER diagram)
- Changes to idempotency, the transactional outbox, or webhook handling (§8)
- New external integrations or provider/fraud adapters (§2 context, ports & adapters)
- Auth, encryption, redaction, or observability changes (§9)
- Resolving any of the "known stubs / not-yet-wired" items (§10 callout)

To edit it: load the Notion tools and use `notion-fetch` to read current content, then
`notion-update-page` (or `update`) to apply the change. Keep the Mermaid diagrams and the
"Where to look in the code" file map accurate.
