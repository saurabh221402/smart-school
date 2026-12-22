# 0001 — Runtime and toolchain versions

**Status:** accepted · 2026-12-23

**Decision.**
- Node 24 LTS, because Node 20 reached end of life in April 2026 and Prisma 7 requires Node 22.18 or later.
- pnpm 12 with an explicit `allowBuilds` allowlist. The `@scarf/scarf` telemetry install script is denied.
- TypeScript 6.0, because typescript-eslint does not support TypeScript 7 yet.
- NestJS 12 in CommonJS. Its ESM-only packages load through Node 24's `require(esm)`.
- Prisma 7.10.1, the stable release. npm's `latest` tag points at 8.0 release candidates, so they are not used.
- Next.js 16 with the App Router, React 19, Tailwind 4 and next-intl 4.
- Zod 4 with native `toJSONSchema()`. This generates OpenAPI from the same schemas used for validation.

**Consequences.** Upgrade to Prisma 8 and TypeScript 7 once they are stable and tooling supports them.
