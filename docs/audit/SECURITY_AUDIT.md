# Security audit

| Check | Result |
|---|---|
| Server-side permissions | 17 forbidden cashier requests all refused |
| Branch isolation | Fixed for purchases, transfers, held bills, staff |
| Raising own rights | Fixed: only the Super Admin gives high roles or edits roles |
| Price tampering | Fixed |
| Cost and profit leaks | Fixed in invoices, repeats, units, branch list |
| SQL injection | All values are bound; injection test passed |
| XSS | React escapes output; no raw HTML used |
| CSV formula injection | Fixed in exports |
| Passwords | PBKDF2 hashed; accounts lock for 15 minutes after 5 wrong tries |
| Sessions | 24 hours, stored hashed; cached data cleared at sign-out |
| Large requests | Refused above 2 MB |
| Secrets in the repository | No API keys found. **Demo passwords and PINs are in README.md and worker/seed.ts** |

## Do now
1. Change the Admin password and PIN on the live site. Remove or change every demo employee.
2. Keep the GitHub repository private.
3. Add a Cloudflare rate-limit rule on `/api/auth/*`; the lock works per account, not per address.
4. New passwords use 10,000 hash rounds because of the free-plan CPU limit. Use long passwords; 4-digit PINs are weak, so keep them for cashiers only.
