# 0007 — Frontend architecture

**Status:** accepted · 2026-12-23

**Decision.**
- **Locale without routing.** Locale comes from the `ss_locale` cookie, which is set from the user's
  preference, with Accept-Language as the fallback. URLs carry no locale, because language belongs
  to the person. The public school website (M5) will use host-based routing.
- **Client shell.** Signed-in screens are client components that use TanStack Query. The session
  refreshes on load, and menus are built from `GET /context` (permissions and modules).
- **Source-consumed design system.** `packages/ui` is consumed as source through `transpilePackages`.
  Components never contain user-facing text; callers pass it in as props.
- **Lint rule for strings.** ESLint `react/jsx-no-literals` blocks hard-coded strings in JSX
  (FR-I18N-01). The key-parity check covers en and hi.
- **Deviation from the PRD M0 list.** Storybook and visual regression tests move to M5, alongside
  usability testing. Until then, screens are checked with Playwright screenshots at 360, 768 and
  1280 px.
