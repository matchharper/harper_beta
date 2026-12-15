# harper-headhunter

Harper as an AI headhunter. A desk of markdown files (`desk/`) tells Harper how to work; a thin runner on the Claude Agent SDK (`src/`) wakes it, gives it a handful of tools, sends what it writes and enforces the few hard boundaries. The web app (`src/lib/headhunter/`, `/hire`, `/ops/headhunter`) only puts what arrives from outside into the same Postgres tables.

Design, reasons, how to attach it to production: [docs/headhunter-harness-ko.md](../docs/headhunter-harness-ko.md).

```bash
npm install
npm run check                            # types, file wall, tool boundaries (no model)
npm run hh -- sim tidepool --fresh       # one search end to end in an invented world; nothing is sent
npm run hh -- show tidepool              # what each wake saw, did and concluded (`live` for real work)
npm run hh -- serve                      # the production runner: wakes due desks, sends their mail
```

The store is `HEADHUNTER_DATABASE_URL` when set, otherwise an embedded Postgres under `workspace/<name>/db`. Mail to companies and candidates is held for the team until `HEADHUNTER_DELIVERY=send`. `deploy/harper-headhunter.service` runs `serve` under systemd.

To change how Harper behaves, edit `desk/`. To test a new situation, add a world under `sim/worlds/`.
