# Academic Arena: design

> Knowledge earns power. Survival determines how you use it. Elimination does not mean irrelevance.

All numbers below live in `src/shared/constants.ts` and `src/shared/catalog.ts`. If you change one there, change it here too.

## A round

Teams of blobs spawn on opposite sides of a symmetric arena. **Every blob dies in one hit.** The round is a series of turns, and every turn has three stages:

| Stage | Length | What happens |
|---|---|---|
| **Answer** | 20 s | Questions arrive one after another, **forced**: no asking, no skipping. Right answers give AP and score. A wrong or late answer costs 3 s before the next question. Pick Easy / Medium / Hard for the next question (R). |
| **Plan** | 25 s, or until every living player is Ready | Spend AP in the shop. Plan **5 beats** (0.8 s each). Each beat can move to a point, shoot at a point, and/or roll. Teammates see each other's plans; **enemy plans are never sent**. Dead players cast blessings and curses. |
| **Shoot** | 4.5 s | Every plan plays out at the same time on the server: real bullets, walls and dodges. Everyone watches. |

A question still open when the answer stage ends is cancelled without penalty.

**The round ends when only one team has blobs left** (or when the optional turn limit runs out; the default is no limit). **The team with the higher score wins**, even if it isn't the team left standing. Equal scores are a draw.

## Score (the leaderboard)

| Event | Score |
|---|---|
| Eliminating an enemy blob | **+200** |
| A correct answer (alive or dead) | **+10** |

A team's score is the sum of its players' scores. The live leaderboard shows every player's score.

Note: there is no cap on answer points, so a long, careful game can be won by answering (20 right answers equal one kill). This is a deliberate choice; to change it, edit `SCORE` and the scoring tests.

## Planning a beat

- **Left-click:** walk (or roll) toward that point, then select the next beat. The point is kept inside the reach circle.
- **Right-click:** shoot at that point halfway through the beat (tick 12 of 24). Right-click the same spot again to remove it.
- **Space:** roll toward the beat's destination at the start of the beat. Rolling is invulnerable to bullets for 0.3 s, and you can't roll in two beats in a row.
- Blobs are big targets (radius 28 px in a 1600 × 1000 arena; it was 16), so shots land more often and rounds end sooner.
- A beat with a shot moves at walking speed. A beat without one sprints (1.45×), so **shooting slows you down**.
- The preview runs the same movement code as the server (`shared/plan.ts`), so your path is exactly what will happen, unless a curse lands after you plan. A shot that will hit a wall is marked ✕. Shots beyond your ammo are marked "no ammo".

## AP economy

AP is stored as integers in **tenths** (`AP_SCALE = 10`), so half rewards stay exact. Show AP with `fmtAp()`; write costs with `ap()`.

| AP source | |
|---|---|
| Correct answer, living (Easy / Medium / Hard) | 2 / 3 / 4 |
| Correct answer, eliminated: half, into the team pool | 1 / 1.5 / 2 |
| Eliminating an enemy | +2 (into the pool if the killer died at the same moment) |
| Dying | half your unspent AP goes to your team pool |

- **Living cap: 20 AP.** Pool cap: 40 AP per team.
- A good answer stage (about 4 right answers) earns about 12 AP, roughly one ammo buy per beat you plan to shoot in.

### Shop (living players, answer and plan stages)

| Item | Cost | Effect |
|---|---|---|
| Ammo | 3 | +3 bullets (max 15; you start with 4) |
| Resupply | 3 | +3 bullets to the nearest living teammate |

### Support layer (eliminated players, team pool)

Casting is allowed during the answer and plan stages. Every effect lasts until the end of that turn's shooting.

| Ability | Kind | Cost | Cooldown | Effect |
|---|---|---|---|---|
| Tailwind | blessing | 3 | 1 turn | moves 25% further |
| Shield | blessing | 5 | 1 turn | blocks the first 2 bullets |
| Double Shot | blessing | 6 | 2 turns | next 3 shots fire two bullets |
| Curved Trajectory | blessing | 7 | 2 turns | bullets home in on enemies |
| AP Drain | curse | 8 | 2 turns | removes up to 2 AP before they shop |
| Anchor | curse | 8 | 2 turns | can't roll (planned rolls become walks) |
| Fog | curse | 12 | 3 turns | only sees 220 px during planning and shooting; **team vote** if 2+ are dead |

**Anti-spam rules:** each team can cast at most 2 times per turn. A player can hold one blessing and one curse at a time. A player cursed this turn is immune to curses next turn. Fog's AP is **reserved** while its vote is open; the vote is refunded if it fails, times out (10 s), or the shooting starts.

## Exploits and how each is closed

| Exploit | Defence | Where |
|---|---|---|
| Client says "I answered right" | Answers never leave the server before the reply; MCQ order is shuffled per player | `QuestionService` |
| Answering the same question twice | The issued question is removed before checking | `QuestionService.answer` |
| Skipping hard questions | Questions are pushed by the server; there is no request or skip message | `Room.issueQuestions` |
| Scripted instant answers | Answers under 400 ms count as wrong | `QUESTIONS.minAnswerMs` |
| Guess-spamming | Each wrong answer costs 3 s of a fixed 20 s stage | `QUESTIONS.wrongLockoutMs` |
| Seeing the enemy's plan | Plans are only sent to teammates | `Room.sendSnapshots` |
| Changing your plan after seeing the shooting start | Plans are only accepted in the plan stage | `Room.handle('plan')` |
| Impossible moves in a plan (teleporting) | The plan is only a list of target points; the server walks there at normal speed and stops when the beat ends | `shared/plan.ts` `planInput` |
| Malformed plans | Shape-checked, at most 5 beats, points clamped into the arena | `net/validate.ts` |
| Double-click or replayed buy or cast | Every buy and cast carries a request id; repeats are ignored | `Economy.claimRequest` |
| Two dead teammates spending the same AP | Check and spend happen in one synchronous call; votes reserve AP | `TeamPool` |
| AP created from nowhere | Every pool change is logged; tests check balance = ledger | `TeamPool.log` |
| Dead players acting | Dead players can't plan or buy | `Room` |
| Living players casting | `only_eliminated_players_can_cast` | `AbilityManager.validate` |
| Seeing through Fog | Hidden enemies are never sent to a fogged player | `Room.sendSnapshots` |
| Leaving to deny a kill | A leaver counts as eliminated until the round ends | `Room.removePlayer` |
| Message flooding | Size-capped and rate-limited (60 msg/s) | `index.ts` |
| Wrong answers in the bank | Every question needs `source` and `verified`; invalid ones are rejected with reasons | `questions/verify.ts` |

## Networking

- Server tick: 30 Hz. Snapshots: 15 Hz, one per player (only you get your AP and ammo; only the dead get the pool; only teammates get your plan).
- No real-time input is sent. The client sends its plan, Ready, purchases, casts and answers.
- Players and bullets are drawn 100 ms in the past, blended between snapshots.

## Not built yet (ideas, not promises)

- Free-for-all mode (every blob on its own team).
- Objectives (capture zones).
- Reconnecting after a refresh, and more than one room per server.
