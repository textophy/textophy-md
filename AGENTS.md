# textophy-md: notes for agents

The only public repo in the Textophy org. Never copy private Textophy code,
data, URLs other than https://textophy.me, or anyone's personal details here.

- `npm test` (vitest), `npm run typecheck`, `npm run ai-check`, `npm run build`.
  CI runs all four.
- `npm run e2e` drives the editor with `playwright-core` and the system
  Chromium (`CHROMIUM=/path` to override). Start `npx vite editor --port 5188`
  first. Set `SHOTS=dir` for screenshots.
- `src/` must stay DOM-free: it renders in Node for tests and `scripts/render.ts`.
  The browser-only bits (canvas measuring) take the DOM as an option.
- Every editor change to the file goes through `src/edit.ts` as minimal
  `{from, to, insert}` changes. Add an edit there (with a test) rather than
  rewriting lines in the editor.
- When you change the syntax, change SPEC.md, `schema/ast.schema.json`, the
  editor's help dialog and README's cheat sheet together.
- Layout changes: re-run `npm run ai-check` and look at a render
  (`npm run render -- test/ai/*.md --out out --html`, open `out/index.html`).
  The checker misses things a look catches.
