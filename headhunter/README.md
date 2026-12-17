# harper-headhunter

Harper as an AI headhunter. A desk of markdown files (`desk/`) tells Harper how to work. When something is due, a thin runner (`src/`) starts a Claude Code session, which takes the wake, acts through a handful of tools and hands it back; the runner sends what was written and the tools enforce the few hard boundaries. Nothing here calls a model by API; simulations are played by Claude Code sessions too. The web app (`src/lib/headhunter/`, `/hire`, `/ops/headhunter`) only puts what arrives from outside into the same Postgres tables.

Design, reasons, how to attach it to production: [docs/headhunter-harness-ko.md](../docs/headhunter-harness-ko.md).

```bash
npm install
npm run check                            # types, file wall, tool boundaries (no model)
npm run hh -- sim tidepool --fresh       # start an invented world over; sim/README.md says how to run it. Nothing is sent
npm run hh -- show tidepool              # what each wake saw, did and concluded (`live` for real work)
npm run hh -- next tidepool              # take one wake yourself, as a Claude Code session (then tools, do, done)
npm run hh -- serve                      # the production runner: starts a session when something is due, sends mail
```

The store is Harper's production database (`HEADHUNTER_DATABASE_URL`, else `DATABASE_URL`), the same tables the web reads. For a trial put `HEADHUNTER_WORKSPACE=<name>` before every command, `note`, `inbound` and `new` included: it uses an embedded Postgres under `workspace/<name>/db`. Mail to companies and candidates is held for the team until `HEADHUNTER_DELIVERY=send`. `HEADHUNTER_WAKE` is `local` (Claude Code on this machine, signed in to a claude.ai plan) or `routine` (a cloud routine). `deploy/harper-headhunter.service` runs `serve` under systemd.

To change how Harper behaves, edit `desk/`. To test a new situation, add a world under `sim/worlds/`.
