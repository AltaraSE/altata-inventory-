# Altara Inventory • migration preview
This separate copy of v14 has no staff data. Keep the original live until verification. Use Node 24 and run npm test in this folder. The new checks use mocked authentication and synthetic data.

## Prepare a private copy
Download the owner's full backup and extract on a private computer outside GitHub. From this project run
```
node prepare.mjs "/absolute/path/to/folder-containing-inventory.json" "$HOME/Altara-private-test"
```
The destination must be new and outside Git. Keep the extracted folder in place. Compare all six counts and photos. The tool validates locally and produces sensitive SQL and a photo manifest. Never commit either.

## Stage on independent accounts
1. Create an empty Cloudflare D1 database and a private R2 bucket. Match names and database ID in wrangler.jsonc. Use a separate set for production. Keep backups private.
2. Using Wrangler CLI authenticated to the intended Cloudflare account, verify the destination is empty. Run the following only against new staging resources.
```
wrangler d1 execute altara-inventory-db --remote --file="$HOME/Altara-private-test/restore.sql"
node upload-photos.mjs "$HOME/Altara-private-test/photos.json" altara-inventory-photos --confirm-new-bucket
```
After any partial failure use fresh resources. Photo upload writes matching keys.
3. Create a Supabase Auth project with email/password enabled. Disable public signups. Provision confirmed users individually using their existing email addresses. Start with the owner only. Configure rate limits and password policy. Set Worker secrets AUTH_URL (https://PROJECTREF.supabase.co without trailing slash), AUTH_KEY (publishable key only), OWNER_EMAIL and STAFF_EMAILS (comma-separated approved addresses). Never commit secrets. Removing someone requires removing their address from the list and revoking the account. Review imported managers before admitting staff.
4. Deploy with Wrangler from the repository root. Missing auth configuration blocks data access. Verify outsider denial, owner backup, product photos, profile names, stock, reservations and manager permissions. Test staff on a phone. Sessions last up to one hour, then reload and sign in again. Logout clears the browser cookie. Password resets are admin-assisted in this preview.
5. At cutover pause edits, repeat from a fresh backup into new empty production resources, reconcile all counts and test again. Retain the old site read-only by operational agreement. If switching back, reconcile new changes first.
