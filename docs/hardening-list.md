# App hardening: master list

Five reviews (security, data, sync, UI behaviour, AI picker), merged and de-duplicated. Recipe parsing and visual design are out of scope.

Status: `[ ]` open, `[x]` fixed, `[~]` partly fixed, `[-]` deliberately not done (reason given).

## A. Foundation
- [ ] A1 A new, empty database cannot be created (original 0000 migration was deleted)
- [ ] A2 Async transactions fail on local SQLite and leave partial writes
- [ ] A3 Missing indexes: reviews by household, sync runs by status
- [ ] A4 `db:migrate` does one lookup per ingredient on every run
- [ ] A5 39 failing tests and 4 type errors before any change

## B. Accounts, security and public pages
- [ ] B1 Owner who opens their own invite is demoted, leaving the kitchen ownerless
- [ ] B2 Joining a kitchen is not atomic, one invite can be used twice, and a sole owner can abandon their kitchen
- [ ] B3 Opening an invite creates a throwaway kitchen; used or expired invites still show Join
- [ ] B4 Image optimizer is an open proxy, and each card costs two optimizations
- [ ] B5 Signed-out visitors to `/recipe/*` get an error instead of sign-in
- [ ] B6 Real error messages are hidden, while raw internal errors are shown
- [ ] B7 Server-side image fetch can reach private hosts and has no streaming size cap
- [ ] B8 First sign-in can create two kitchens
- [ ] B9 One Clerk API call per member on every page
- [ ] B10 Removed recipes stay public; public pages query twice and are indexable
- [ ] B11 Audit logs lack the user and kitchen
- [ ] B12 No security headers; expired OAuth states never purged
- [ ] B13 Import and ingredient-search routes lack error handling

## C. Saving data
- [ ] C1 Members can call owner-only ingredient and parsing actions
- [ ] C2 A malformed edit payload deletes recipe content; saves are not atomic
- [ ] C3 Title-only edits do not reach the public page
- [ ] C4 Changing AI provider with a blank key sends the old key to the new provider; a failed test overwrites a working key
- [ ] C5 "Today" uses server time instead of kitchen time
- [ ] C6 Editing a review's date is ignored; reviews can link to the wrong meal
- [ ] C7 Merging ingredients ignores alternatives and is not atomic
- [ ] C8 Replaced or deleted photos and logos are never removed from storage
- [ ] C9 Publishing can create duplicate or lost Pinterest pins, and re-uploads images
- [ ] C10 Photos over about 4.5 MB fail on Vercel
- [ ] C11 Cart check and reorder write one row at a time and lose position
- [ ] C12 Excessive path revalidation

## D. Queries and cost
- [ ] D1 Ingredient search and catalog search always throw
- [ ] D2 Links prefetch whole dynamic pages
- [ ] D3 Feed loads the whole library and sends raw database rows to the browser
- [ ] D4 Viewing an unparsed recipe stores an empty "version 1"
- [ ] D5 Settings pages load the full feed and call Pinterest on every render
- [ ] D6 Feed cache never expires, is not per kitchen, and rewrites itself on every scroll frame
- [ ] D7 Infinite scroll mixes searches, restarts from the top, and fails silently
- [ ] D8 History loads the whole library, uses server time, and leaves adjacent days empty
- [ ] D9 Collections count removed recipes and load everything
- [ ] D10 Recipe ops list and detail over-fetch
- [ ] D11 Layout scans all reviews
- [ ] D12 A 0.5 rating filter is lost on reload; "restore last search" never works; the tag page ignores its filters
- [ ] D13 Custom image cards show the old pin preview; review-queue counts cover one page only
- [ ] D14 Saved-for-later tag is re-ensured on every read; unused queries

## E. Pinterest sync
- [ ] E1 Scope string is split on the wrong character, so publishing is always disabled
- [ ] E2 Any sync error demands a Pinterest reconnect
- [ ] E3 A source-URL collision permanently breaks sync
- [ ] E4 Remediation script misses child tables
- [ ] E5 One missing board stops every board
- [ ] E6 Every open tab polls forever
- [ ] E7 Nightly sync rewrites every unchanged pin, one statement at a time
- [ ] E8 Sync bookkeeping rows are never deleted
- [ ] E9 Nightly scheduler runs every minute and can still miss the night
- [ ] E10 Hourly sync may walk whole boards
- [ ] E11 Retried pages lose work; recipes from failed syncs are never parsed
- [ ] E12 Adding a board during a sync reports failure; retry shows no progress and takes no lease
- [ ] E13 Long healthy syncs are marked failed; leases leak
- [ ] E14 No timeouts or rate-limit handling; token refresh race
- [ ] E15 Connect link is prefetched, creating OAuth rows
- [ ] E16 Every feed load triggers a sync check
- [ ] E17 Wrong labels for cancelled syncs and next sync time
- [ ] E18 Dead duplicate sync code

## F. AI picker
- [ ] F1 Model list contains retired models
- [ ] F2 AI failures are silent
- [ ] F3 AI writes its reply without seeing the recipes shown
- [ ] F4 Asking for one recipe returns several
- [ ] F5 Non-recipes are suggested
- [ ] F6 Bad ratings raise a recipe's rank
- [ ] F7 Exclusions and matching are unreliable
- [ ] F8 No limits on input, output, time or rate
- [ ] F9 Every message loads all recipes, all chats and re-seeds the catalog
- [ ] F10 AI has no conversation memory
- [ ] F11 Follow-ups are phrased as questions
- [ ] F12 "Add more" adds nothing; time matching is wrong; raw tokens in replies
- [ ] F13 Concurrent sends lose replies; chat ownership is checked after paying
- [ ] F14 Network drop replaces the page; late replies overwrite the view
- [ ] F15 Invalid nested buttons and broken keyboard use
- [ ] F16 A downgraded owner cannot remove their key

## G. UI behaviour
- [ ] G1 Saving a review causes an endless refresh loop
- [ ] G2 Accepting one ingredient skips the rest of the queue
- [ ] G3 Typing in the recipe editor can exit edit mode
- [ ] G4 Unit-less ingredients do not scale, and editing loses the quantity
- [ ] G5 Shopping cart duplicates, drops and fails to merge items
- [ ] G6 Cart ticks flicker back; the cart cannot be reordered on touch
- [ ] G7 Recipe ops page reloads everything every 15 seconds
- [ ] G8 Tall dialogs are cut off on phones
- [ ] G9 Navigation progress and double-click guard never work
- [ ] G10 History search calls the server per keystroke; cart mode cannot be cancelled
- [ ] G11 Wrong dates and hydration mismatches
- [ ] G12 Expensive or destructive actions have no confirmation
- [ ] G13 Review photo forces the camera; a failed submit silently drops the image
- [ ] G14 Failed tag save is not rolled back; duplicate refreshes
- [ ] G15 One page error replaces the whole app shell
- [ ] G16 Smaller control bugs and accessibility gaps
