# CLAUDE.md

Guidance for Claude Code (and humans) working in this repo. Several people work on this from GitHub, so keep changes small and focused, and keep this file up to date when you change how things work.

## What this is

BatlHoot: a multiplayer, turn-based, top-down game for classrooms. A teacher creates a game on `/teacher.html` (code, mode, questions) and starts it; students join with the code. Many games run at once. Each turn: **answer** forced curriculum questions (AP and score) → **plan** 5 beats of moves, shots and rolls in secret → **shoot**: all plans play out at once on the server. Blobs die in one hit; a kill gives +2 AP and +200 score, a correct answer +10 score. The round ends when one team is left, and the higher team score wins. Eliminated players enter a **support layer**: they keep answering for half AP into a shared team pool and spend it on blessings and curses. Design, economy numbers and the exploit list are in `docs/DESIGN.md`. Read it before touching gameplay.

## Commands

```bash
npm install
npm run dev        # server :3001 (tsx watch) + Vite client :5173; /teacher.html, /admin.html, /tutorial.html
npm run check      # typecheck + tests. Must pass before every push/PR
npm test           # vitest run (tests/**/*.test.ts)
npm run build      # client into dist/client; `npm start` serves it on :3001
```

The admin token is printed in the server console on start, or set `ADMIN_TOKEN`.

## Stack

TypeScript everywhere, ESM, strict mode. Node + `ws` on the server, Vite + plain DOM + Canvas 2D on the client. **No framework, no game engine, no database.** Ask the team before adding a dependency.

## Layout

```
src/shared/       used by BOTH client and server; no Node or DOM APIs here
  constants.ts    every gameplay number (tick rate, speeds, rewards, caps, scoring)
  catalog.ts      shop items and abilities (costs, cooldowns, durations)
  protocol.ts     every client↔server message type
  movement.ts     stepMove(): the one movement function
  plan.ts         Plan/Beat types, planInput() (plan → per-tick input, used by the server),
                  simulatePlan() (the client's preview) and budgetPlan() (action costs: what a plan
                  costs and what gets dropped). Same code on both sides, so previews are exact
  physics.ts      circle/wall collision, segment tests
  map.ts          walls (cover) and spawns; the arena is point-symmetric
src/server/
  index.ts        HTTP + WebSocket + 30 Hz loop; rate limit; routes each connection as student or teacher
  rooms/          GameRegistry (games by code), Game (one Room + its teacher + teacher messages),
                  RoomQuestions (the teacher's subjects and own questions on top of the bank)
  net/validate.ts parses every client message (shape only); unknown/malformed → dropped
  net/http.ts     admin API (token) + static files in production
  game/Room.ts    wiring: routes messages, runs the turn stages (quiz → plan → exec), builds snapshots. Keep rules OUT of here
  game/types.ts   PlayerState
  questions/      verify.ts (schema + answer checks), QuestionBank, QuestionService (issue/answer/lockout/no-repeat), sources/ (adapters)
  admin/          QuestionAdmin: loads config/sources.json, admin's designated source/curriculum/subjects (data/admin.json)
  economy/        rewards, living AP, request-id dedupe
  dead/           TeamPool (ledger + reservations), VoteManager
  abilities/      AbilityManager: cast validation, effects, cooldowns, anti-spam
  combat/         one input per tick → movement, firing, bullets, hits
  match/          team assignment
  round/          RoundManager (phases, turns, stage clock), decideOutcome, scoring (200/kill, 10/answer)
src/client/       main.ts (student: join by code, stages, HUD, leaderboard), teacher.ts (teacher page), planner.ts (plan editing), world.ts (interpolation),
                  importQuestions.ts (pasted/file quizzes → questions, checkQuestion), questionSets.ts (the teacher's saved sets, in localStorage),
                  setEditor.ts (the set editor panel), richText.ts (question text with code → safe HTML),
                  render.ts (arena, plans, shots), quiz.ts, admin.ts,
                  celebrate.ts (reward animations), sound.ts (Web Audio effects + mute),
                  tutorial.ts (the How to play page: numbers filled in from constants/catalog)
  public/tutorial/  the guide's videos: answer, move, roll, shoot, ammo, support (.mp4). A missing one is hidden
questions/        verified question banks (JSON, committed)
config/sources.json   which question sources load
data/             runtime files (imports, admin settings). Git-ignored
tests/            vitest; helpers.ts has makeRoom()/liveRoom()/kill()
```

## Rules that must not be broken

0. **Only the teacher runs a game.** Settings, start, stop, kick and teams are `teach_*` messages, accepted only from the connection that holds the game's key. Never give students a message that changes the game for everyone.
1. **The server decides everything that matters.** AP, ammo, hits, score, answer correctness, cooldowns and pool balances change only on the server. The client sends *intent* (a plan, "buy X", "cast Y on Z", an answer) and draws what the server says. Never add a message that lets the client state an outcome.
2. **Plans stay secret from enemies.** Only teammates receive `allyPlans`. Never put another team's plan in a snapshot. The teacher's spectator snapshot (`opts.spectators`) carries positions and scores only: no plans, AP, ammo or pool.
3. **Answers never leave the server before the player answers.** `IssuedQuestion` must not contain `answerIndex`, `acceptedAnswers`, `numeric` or `verified`. There is a test for this.
4. **Every new client message** gets a type in `protocol.ts`, a parser case in `net/validate.ts`, a handler in `Room.handle`, and a test for bad input.
5. **Every AP change goes through `Economy` or `TeamPool`.** Never write `pool.balance` or `p.ap` directly outside those modules (the only exceptions are `AbilityManager.apply` for AP Drain, `Room.eliminate` zeroing AP after the death transfer, and `resetForRound`). Keep check-and-spend in one synchronous call: no `await` between checking a balance and spending it.
6. **Purchases and casts carry a `reqId`** and are deduped with `economy.claimRequest`.
7. **AP is integer tenths.** Use `ap(3)` for "3 AP" and `fmtAp()` to display. Never store fractions.
8. **Movement and plan execution live only in `shared/movement.ts` and `shared/plan.ts`,** so the planner preview matches the server exactly (a test checks this). Don't fork them.
9. **Questions must be verified.** Every question needs `source` and `verified` (see `docs/question-schema.md`). Do not add scrapers that guess answers. New sites get an adapter in `questions/sources/` that maps structured data, and still go through `verifyQuestion()`. Don't "fix" invalid questions automatically; reject them with reasons.
10. **Balance numbers live in `constants.ts` / `catalog.ts` only.** If you change one, update the tables in `docs/DESIGN.md` and run the tests.
11. **No fake features.** If something is half-built, don't wire it into the UI as if it works. Leave it out, or label it clearly.

## Conventions

- Small modules with one job. `Room.ts` is wiring only. If a rule grows there, move it to its module.
- Comments explain *why*, not what. Keep the short header comment at the top of each module current.
- Player-facing text: short and plain. No emoji in the UI. Ability icons are the plain glyphs in `catalog.ts`.
- Visual style: a top-down colosseum. Sand floor, stands with arches, sandstone cover, players drawn as gladiators with a team-coloured crest and shield rim (`render.ts`). Team colours come from `TEAMS` (palette `#E65747`, `#90DCCA`, `#F5C46B`, `#FAEB95`). The HUD uses parchment panels (`#FFF6D2`), dark ink text (`#3A2A22`) and serif headings. Gold and lemon are pale on sand, so give team-coloured lines a dark ink outline, and darken team-coloured text with `color-mix(... var(--ink))`. The support layer is a dark "underworld" (`--dead-*` in `styles.css`) with verdigris accents, so it looks clearly different from the living HUD. Reward moments (correct answer, your kill) use laurel green (`--laurel` `#5E9E4F`, `--leaf-light`, `--leaf-dark`): a blade cut that splits the card or arena, laurel leaves, and the reward in a wreath. Keep it clear of the Teal team colour, and no blood. Trigger them only from server messages (`q_result`, `elim`). Sounds are synthesised in `sound.ts` (no audio files); every sound respects the mute toggle.
- Tests: use `liveRoom()` from `tests/helpers.ts` to test rules through a real `Room`. Add a test for every exploit you close.

## Git workflow

- Branch from `main` (`feature/short-name`, `fix/short-name`), open a PR, and get one teammate to look at it.
- `npm run check` must pass. Don't commit `data/`, `.env` or `dist/`.
- Don't reformat files you aren't otherwise changing; it makes reviews and merges painful.

## Known gaps / next steps

See "Not built yet" in `docs/DESIGN.md`. Biggest ones: objectives (capture zones), students reconnecting after a refresh, saving games across restarts, and replacing the starter question bank with questions from the curriculum source your school designates.
