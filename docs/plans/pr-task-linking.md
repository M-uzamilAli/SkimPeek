# Plan: link PRs to the ClickUp task they belong to

**Status:** planned, not started · written 2026-12-01

## Goal

Open one feature and see all of its PRs together (backend and frontend), without
searching across repos. No work data leaves the PC unless the AI fallback is
switched on.

## The rule

Every branch carries its ClickUp task ID, for example
`feat/CU-86abc-approvals-revamp`. That ID is the binding between a PR and its task.

The branch name is the place for it: it is set once, it already shows on every PR
row, and ClickUp's own GitHub integration reads it there. The PR title is the
second place the matcher looks.

## What the user sees

1. **GitHub page:** a small switch at the top, **Who acts next | By task**.
   "By task" shows one heading per ClickUp task with its PRs under it. The heading
   takes the colour of its most urgent PR. PRs without a task go under
   "Not linked".
2. **A ClickUp task in the list:** its read view gets a "Pull requests" section,
   e.g. "Platform #731 · changes requested", "Web #569 · review pending".
3. **v2 only:** a PR with no ID shows a quiet suggestion:
   "Belongs to *Approvals revamp*? Yes / No".

## Parts

| Part | Job | New or changed |
|---|---|---|
| GitHub fetch (background app) | Gets the open PRs | Unchanged |
| Task matcher (background app) | Finds a task ID in the branch, then the title, then the description. Also catches sloppy forms: `cu86abc`, `CU_86ABC`, a pasted ClickUp link | New |
| Link store (the app's data file) | Remembers PR → task, including answers the user confirmed, so nothing is asked twice | New |
| GitHub page (window) | "By task" view and "Not linked" | Changed |
| Task read view (window) | Shows the task's PRs | Changed |
| AI fallback (v2) | For PRs with no ID: sends the trimmed branch name plus the open task names to Jev (TypeSafe AI), which returns a probability per task | New, off by default |

## One PR, start to finish

1. The app fetches PRs; the matcher looks for an ID.
2. **ID found:** the PR is linked to that task and saved. Done.
3. **No ID, AI off (v1):** the PR stays under "Not linked".
4. **No ID, AI on (v2):** the app sends Jev only the branch words and the task
   names. 0.9 or higher → suggest; 0.6–0.9 → ask the user; below that → leave it.
5. The user's Yes / No is saved; that PR is never sent again.

## Three layers of matching

| Layer | Catches | Example | Leaves the PC? |
|---|---|---|---|
| 1. Exact rule | The ID written the agreed way | `fix/CU-86abc-approvals` | No |
| 2. Forgiving matcher | Same ID, sloppy format | `cu86abc`, `CU_86ABC`, a ClickUp link in the description | No |
| 3. AI fallback (v2) | No ID anywhere | `feat/approvals-revamp` | Only the trimmed branch words + task names |

## Stages

- **v1 (about a day):** ID rule, forgiving matcher, link store, "By task" view,
  PRs in the task view. Private and free.
- **v1.5:** also fetch PRs merged in the last 14 days, so a task shows
  "backend merged, frontend in review" instead of losing the merged half.
- **v2:** Jev fallback behind a Settings switch
  "Use AI for PRs without a task ID" (off by default), with Yes / No suggestions.

## What may be sent to the AI (v2)

| Piece | Sent? | Why |
|---|---|---|
| PR description | Never | Most sensitive: how it works, bugs, links, data |
| PR title | No (default) | A full sentence about the change; not needed |
| Branch name | Yes, trimmed | Short topic words are enough to match. Repo / org names, `feat/` / `fix/` prefixes and ticket numbers are removed first. Meaningless names (`patch-1`, `wip`) are not sent |
| Open ClickUp task names | Yes | They are the list Jev picks from |

Encryption does not remove this question: HTTPS already protects the trip, and
the AI has to read the words to match them. Whether PR and task words may leave
the PC is a company-policy decision.

About Jev (checked 2026-12-01): hosted only, US servers, no self-hosting; zero
data retention only for enterprise customers on request; says it does not train
on requests; about $0.042 per million input tokens; early access since
2026-09-15. Re-check TypeSafe's terms before building v2.

## Lenses

- **Privacy:** v1 sends nothing. v2 sends only trimmed branch words and task names.
- **Correctness:** an ID match is exact. The AI only suggests; it never links on
  its own below 0.9, and every link can be undone.
- **Cost:** v1 free; v2 cents a month, and only for PRs with no ID.

## Open questions

1. Are the ClickUp task names OK to send in v2, or should Jev only see tasks from
   certain lists (e.g. the current sprint)?
2. Should branch / PR creation habits add the task ID automatically? That is a
   change to the Agento workspace skills, outside this app.
3. Default GitHub view: keep "Who acts next" (recommended) or "By task"?

## Where it lives

| Part | Folder |
|---|---|
| Matcher, link store, AI call | `src/main` |
| "By task" view, task PRs, suggestions | `src/renderer` |
