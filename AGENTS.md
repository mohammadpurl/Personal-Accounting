<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Product reviews

For user-facing changes use five independent review perspectives. Ask reviewers for concrete findings, address them, and recheck the affected flow.

- UI/UX designer checks the Persian typography, hierarchy, component states and RTL layout.
- Senior UI/UX designer walks through the complete user journey, including onboarding, recovery and mobile accessibility.
- Senior developer checks architecture, authorization boundaries, data integrity, migrations and secret handling.
- Senior product manager verifies the workflow against the user's goals and distinguishes a configured feature from a working integration.
- Senior QA checks success, error and retry paths, including real browser views on phones and desktops. Clearly separate simulated and live checks.

## Visual design

- Keep the interface minimal and refined across the project. Use the project's theme, restrained accents, clear Persian typography and consistent spacing.
- Size tabs and grouped filters to their labels. Align them to the right in RTL layouts, highlight the active choice clearly and allow wrapping on small screens. Keep touch targets at least 44px high and keyboard focus visible.
- For inboxes and activity lists, use compact desktop type (13–14px headings, 12–13px content, 11–12px metadata). Group related actions on one line when space allows. Use a single surface for each message, with playback and download together and the transcript immediately below. Verify short and long transcripts, both themes and narrow phones before shipping changes.

## Shared form controls

- Never use a native HTML select anywhere in this project, including modals, filters and mobile views. Use the shared Dropdown in src/components/ui.tsx or its FormDropdown wrapper. Extend the shared component for missing behavior.
- Always use the shared DatePicker or its FormDate wrapper for date selection. Support both Jalali (شمسی) and Gregorian (میلادی) calendars in the same control. Switching calendars must preserve the same day. Persist ISO dates and keep keyboard navigation, RTL, validation and form reset working.
- Keep received cheques separate from issued cheques. A received cheque must never consume a leaf in one of our cheque books. Distinguish the party handing it over, the payee, the issuing bank and our optional deposit account.
