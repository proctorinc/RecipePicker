# App hardening: master list

Five reviews (security, data, sync, UI behaviour, AI picker), merged and de-duplicated. Recipe parsing and visual design are out of scope.

Status: `[ ]` open, `[x]` fixed, `[~]` partly fixed, `[-]` deliberately not done (reason given).

## A. Foundation
- [x] A1 A new, empty database cannot be created (original 0000 migration was deleted)
- [x] A2 Async transactions fail on local SQLite and leave partial writes
- [x] A3 Missing indexes: reviews by household, sync runs by status
- [x] A4 `db:migrate` does one lookup per ingredient on every run
- [x] A5 39 failing tests and 4 type errors before any change
- [x] A6 Overlapping local transactions could freeze the dev server

## B. Accounts, security and public pages
- [x] B1 Owner who opens their own invite is demoted, leaving the kitchen ownerless
- [~] B2 Joining a kitchen is not atomic, one invite can be used twice, and a sole owner can abandon their kitchen. Remaining: a blocked sole owner has no in-app way to transfer or leave a kitchen
- [x] B3 Opening an invite creates a throwaway kitchen; used or expired invites still show Join
- [x] B4 Image optimizer is an open proxy, and each card costs two optimizations
- [x] B5 Signed-out visitors to `/recipe/*` get an error instead of sign-in
- [x] B6 Real error messages are hidden, while raw internal errors are shown
- [x] B7 Server-side image fetch can reach private hosts and has no streaming size cap
- [x] B8 First sign-in can create two kitchens
- [x] B9 One Clerk API call per member on every page
- [x] B10 Removed recipes stay public; public pages query twice and are indexable
- [x] B11 Audit logs lack the user and kitchen
- [x] B12 No security headers; expired OAuth states never purged
- [x] B13 Import and ingredient-search routes lack error handling

## C. Saving data
- [x] C1 Members can call owner-only ingredient and parsing actions
- [x] C2 A malformed edit payload deletes recipe content; saves are not atomic
- [x] C3 Title-only edits do not reach the public page
- [x] C4 Changing AI provider with a blank key sends the old key to the new provider; a failed test overwrites a working key
- [x] C5 "Today" uses server time instead of kitchen time
- [x] C6 Editing a review's date is ignored; reviews can link to the wrong meal
- [x] C7 Merging ingredients ignores alternatives and is not atomic
- [x] C8 Replaced or deleted photos and logos are never removed from storage
- [~] C9 Publishing can create duplicate or lost Pinterest pins, and re-uploads images. Remaining: a sync that imports a Pin in the moment before it is linked can still leave a duplicate recipe
- [x] C10 Photos over about 4.5 MB fail on Vercel
- [x] C11 Cart check and reorder write one row at a time and lose position
- [x] C12 Excessive path revalidation

## D. Queries and cost
- [x] D1 Ingredient search and catalog search always throw
- [x] D2 Links prefetch whole dynamic pages
- [x] D3 Feed loads the whole library and sends raw database rows to the browser
- [x] D4 Viewing an unparsed recipe stores an empty "version 1"
- [x] D5 Settings pages load the full feed and call Pinterest on every render
- [x] D6 Feed cache never expires, is not per kitchen, and rewrites itself on every scroll frame
- [x] D7 Infinite scroll mixes searches, restarts from the top, and fails silently
- [x] D8 History loads the whole library, uses server time, and leaves adjacent days empty
- [x] D9 Collections count removed recipes and load everything
- [x] D10 Recipe ops list and detail over-fetch
- [x] D11 Layout scans all reviews
- [~] D12 A 0.5 rating filter is lost on reload; "restore last search" never works; the tag page ignores its filters. Remaining: "restore last search" was removed instead; it never worked
- [x] D13 Custom image cards show the old pin preview; review-queue counts cover one page only
- [~] D14 Saved-for-later tag is re-ensured on every read; unused queries. Remaining: the first page of each new search still re-seeds the ingredient catalog (parsing code)

## E. Pinterest sync
- [x] E1 Scope string is split on the wrong character, so publishing is always disabled
- [x] E2 Any sync error demands a Pinterest reconnect
- [x] E3 A source-URL collision permanently breaks sync
- [x] E4 Remediation script misses child tables
- [x] E5 One missing board stops every board
- [x] E6 Every open tab polls forever
- [x] E7 Nightly sync rewrites every unchanged pin, one statement at a time
- [x] E8 Sync bookkeeping rows are never deleted
- [x] E9 Nightly scheduler runs every minute and can still miss the night
- [x] E10 Hourly sync may walk whole boards
- [x] E11 Retried pages lose work; recipes from failed syncs are never parsed
- [x] E12 Adding a board during a sync reports failure; retry shows no progress and takes no lease
- [x] E13 Long healthy syncs are marked failed; leases leak
- [x] E14 No timeouts or rate-limit handling; token refresh race
- [x] E15 Connect link is prefetched, creating OAuth rows
- [x] E16 Every feed load triggers a sync check
- [x] E17 Wrong labels for cancelled syncs and next sync time
- [x] E18 Dead duplicate sync code

## F. AI picker
- [x] F1 Model list contains retired models
- [x] F2 AI failures are silent
- [x] F3 AI writes its reply without seeing the recipes shown
- [x] F4 Asking for one recipe returns several
- [x] F5 Non-recipes are suggested
- [x] F6 Bad ratings raise a recipe's rank
- [x] F7 Exclusions and matching are unreliable
- [~] F8 No limits on input, output, time or rate. Remaining: the limit is 60 messages an hour per kitchen, because messages do not record a sender
- [~] F9 Every message loads all recipes, all chats and re-seeds the catalog. Remaining: each message still reads all of the kitchen's ingredient rows, without the large columns
- [x] F10 AI has no conversation memory
- [x] F11 Follow-ups are phrased as questions
- [x] F12 "Add more" adds nothing; time matching is wrong; raw tokens in replies
- [x] F13 Concurrent sends lose replies; chat ownership is checked after paying
- [x] F14 Network drop replaces the page; late replies overwrite the view
- [x] F15 Invalid nested buttons and broken keyboard use
- [x] F16 A downgraded owner cannot remove their key

## G. UI behaviour
- [x] G1 Saving a review causes an endless refresh loop
- [x] G2 Accepting one ingredient skips the rest of the queue
- [x] G3 Typing in the recipe editor can exit edit mode
- [x] G4 Unit-less ingredients do not scale, and editing loses the quantity
- [x] G5 Shopping cart duplicates, drops and fails to merge items
- [x] G6 Cart ticks flicker back; the cart cannot be reordered on touch
- [x] G7 Recipe ops page reloads everything every 15 seconds
- [x] G8 Tall dialogs are cut off on phones
- [x] G9 Navigation progress and double-click guard never work
- [x] G10 History search calls the server per keystroke; cart mode cannot be cancelled
- [x] G17 Kitchens never picked up the owner's time zone and stayed on UTC
- [x] G11 Wrong dates and hydration mismatches
- [x] G12 Expensive or destructive actions have no confirmation
- [x] G13 Review photo forces the camera; a failed submit silently drops the image
- [x] G14 Failed tag save is not rolled back; duplicate refreshes
- [x] G15 One page error replaces the whole app shell
- [~] G16 Smaller control bugs and accessibility gaps. Remaining: comboboxes still have no arrow-key support

## Go-live checklist

- [ ] Back up the production database, then run `npm run db:migrate` against it. Migration 0026 only adds two indexes; the app also works without them.
- [ ] Deploy while no Pinterest sync is running. A sync in progress may look busy for up to 10 minutes.
- [ ] After deploying, re-sync `/api/inngest` in Inngest so the new 15-minute schedule replaces the every-minute one.
- [ ] Confirm the Blob token or store ID (`BLOB_READ_WRITE_TOKEN` or `BLOB_STORE_ID`, or the `RECIPES_` versions) is set in Vercel. Without it, old photos are not cleaned up.
- [ ] Confirm the Vercel plan allows functions to run for 300 seconds (Inngest route, unchanged) and 30 seconds (AI picker, new).
- [ ] For each AI provider in use, send one picker message and parse one recipe. The replacement models have not been called with a real key.
- [ ] Deploy before 2027-01-14, when `gpt-4o-mini` and `gpt-4.1` shut down.
- [ ] Run a Pinterest sync. Kitchens wrongly marked "reconnect" recover after one successful sync.
- [ ] Optional: dry-run `npm run remediate:pinterest-sources` and review the output before applying it.

No new environment variables are required.

## For the recipe parsing work

- The AI model list changed and parsing shares it. Re-test parsing on the new models.
- `ingredientSuggestionSchema` and `ingredientParseSchema` in `ingredient-ai.ts` use `.optional()`, which OpenAI strict mode probably rejects without a visible error. Not tested.
- Ingredients starting with a checkbox character ("▢ 1 tablespoon sugar") keep the character, and their quantity is not parsed, so they do not scale or merge in the cart.
- One recipe in the dev database (`es0uyy966qwyhsejvixy8if0`) has 704 parsed ingredients.
- `ensureDefaultIngredientCatalog` runs on every new search and can undo a user's ingredient family edits.
- Re-parsing does not update saved recipe versions, so public pages can show old content.
- The parser's own page fetch follows redirects without checking for private addresses. `lib/server/safe-fetch.ts` does this safely.
