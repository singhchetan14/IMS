# Decisions log: assumptions to review

Choices made while building without the owner's input. Each can be changed; please comment
or open an issue on any you disagree with.

| #   | Date       | Assumption or choice                                                                                       | Why                                                          | How to change                                   |
| --- | ---------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ----------------------------------------------- |
| 1   | 2026-12-10 | Staff sign in with **shop ID (slug) + email + password**; the same email can exist in several shops        | Multi-tenant SaaS; keeps shops fully separate                | Global accounts with shop switching later       |
| 2   | 2026-12-10 | A reused refresh token **revokes the whole sign-in family**                                                | Detects token theft (OAuth security best practice)           | Add a short grace window if tabs log out        |
| 3   | 2026-12-10 | Monthly **partitioning** of ledger and audit tables is **deferred**                                        | Not needed at pilot volumes; complicates unique keys         | Add when tables pass ~50M rows                  |
| 4   | 2026-12-10 | **Breached-password check** (k-anonymity API) **deferred**; length rules only for now                      | Needs an outbound call; self-hosted servers may be offline   | Add with an offline list or optional API        |
| 5   | 2026-12-10 | Passwords at least **12 characters**                                                                       | ASVS minimum is 8; 12 gives margin without composition rules | Change `passwordSchema`                         |
| 6   | 2026-12-10 | Account **locks for 15 minutes after 10** wrong passwords                                                  | Slows guessing without permanent lockouts                    | Constants in `identity.service.ts`              |
| 7   | 2026-12-10 | Sign-up creates the first location as a **store with code `MAIN`**                                         | "Selling within 15 minutes" goal                             | Rename in the UI                                |
| 8   | 2026-12-10 | Default currency **NPR**, money in **paisa**; VAT assumed **13%**                                          | Nepal first                                                  | Per-tenant settings (phase 1)                   |
| 9   | 2026-12-10 | One barcode per variant for now                                                                            | Simplest; plan allows several                                | Add a `barcodes` table                          |
| 10  | 2026-12-10 | Roles are carried in the access token (refreshed every 10 minutes)                                         | No database lookup per request                               | Shorter token life or a role-version check      |
| 11  | 2026-12-10 | Self-hosted backups are **logical dumps every 6 hours, kept 14 days**; off-site copy is the operator's job | Works on any server; no cloud dependency                     | `BACKUP_*` settings; add WAL archiving for PITR |
| 12  | 2026-12-10 | No license chosen yet                                                                                      | The owner's decision                                         | Add a LICENSE file                              |
