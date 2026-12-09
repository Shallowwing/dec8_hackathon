# BatlHoot: design

> Knowledge earns power. Survival determines how you use it. Elimination does not mean irrelevance.

All numbers below live in `src/shared/constants.ts` and `src/shared/catalog.ts`. If you change one there, change it here too.

## How to play page

`/tutorial.html` explains the game in seven short sections (earn AP, move, roll, shoot, ammo, when you're out, winning), with a video or picture for most of them. It's linked from the join screen and from the lobby's i box, where it opens in a new tab so students keep their place (they can't rejoin after leaving yet). Every number on it is filled in from `constants.ts` and `catalog.ts`, so it never drifts from the game. Media goes in `src/client/public/tutorial/`: `answer.mp4`, `move.mp4` (which also shows a roll), `shoot.mp4`, `support.mp4` (H.264 MP4, played muted) and the picture `ammo.png`. A missing file is hidden. The production server answers Range requests so the videos can seek (Safari needs this).

## Games, codes and the teacher

- A **teacher** opens `/teacher.html` and creates a game. The server gives it a **5-character code** (no 0/O/1/I/L, so it's easy to read off a board) and the teacher a secret key, kept in their browser so a refresh rejoins the same game.
- **Students** join with the code and a name. Up to 30 students per game; up to 100 games per server at once. A game with nobody in it (no teacher, no students) is removed after 30 minutes.
- **Only the teacher** chooses the settings and starts or stops a round. There is no student host.
- **Modes:** *Teams* (2-4 teams; students pick a team, or the teacher moves or shuffles them) or *Solo* (everyone for themselves: each student is their own team, spread evenly around the arena's edge; the highest score wins when one student is left).
- **Questions come in sets.** Each game ticks any mix of:
  - the **Fun quiz**: the server's bank (filtered first by the admin page), with optional subjects. A new game uses it.
  - the teacher's own **question sets**: named lists kept in the teacher's browser (`localStorage`, no database), so they are reused in every game. Sets are made and changed in the **set editor** (`client/setEditor.ts`): one card per question with a tick for the right choice (or typed answers), subject, difficulty and a live check against the server's rules; a **Paste text** tab (a document or ChatGPT; "Copy a ChatGPT prompt" gives the format; files open there too) and a **JSON** tab that edits the whole set. Sets can be exported as `.json` to share, and imported again.
  - **Code in questions:** a prompt keeps its line breaks (up to 1000 characters). Code goes between ``` lines (the editor's Code button adds them; Tab indents), and `inline code` works too. `client/richText.ts` shows it as code on the student's card, escaping everything first. The parser (`client/importQuestions.ts`) reads numbered questions with lettered choices and an `Answer:` line, marks such as `✓`, `[x]` or bold, short answers, `Subject:`/`Difficulty:` lines and `#` headings as subjects, and common JSON shapes. It names every question it can't use and why, and never guesses an answer.
  - The page sends the ticked sets' questions to the game as teacher questions (`teach_add_q`, paced under the rate limit) and sets `questionSet` (`bank`, `custom` or `both`). The server keeps no sets: every question still goes through the same `verifyQuestion()`, is marked as verified by the teacher, and exists only in that game (up to 200 per game).
- **Arena screen:** during a round the teacher page shows the arena live (made for a projector, with a Full screen button) and a leaderboard on the right: each team's score, how many are still standing, kills and points from answers, plus every student ranked by score. The teacher is a **spectator**: the server sends them every player's position and the hit/elimination events, but **never plans, AP, ammo or the team pool**, and they can't act in the round. (Players already see each other's positions, so the projector gives nothing away; plans stay secret.)
- **Dashboard:** under the arena, every student's score, kills, answers and accuracy, and a Stop button. The last round's results stay on the page.
- **Balancing teams:** the lobby warns when team sizes differ by more than one. *Shuffle* deals even teams at random; *Balance by score* snake-drafts students by last round's score (1st, 2nd, then back) so the strongest are spread across teams.
- Optional `TEACHER_PASSWORD` (env var): when set, creating a game needs it.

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
- **Every action costs AP** (see below). The plan bar shows what your plan costs and what you'll have left, and refuses an action you can't afford.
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

### Action costs (living players, paid when shooting starts)

| Action | Cost |
|---|---|
| Moving in a beat (a roll is part of the move) | 1 AP |
| Firing a shot | 3 AP (a planned shot with no bullet left is free, because it won't fire) |
| Staying still | free |

`budgetPlan()` in `shared/plan.ts` prices the plan beat by beat, in order, and drops what you can't pay for. The server charges for it when the shooting stage starts, and prices it again at that moment because AP can change after planning (a purchase or AP Drain). The planner uses the same function, so the preview is what will run.

### Balance

A medium answer (3 AP) pays for one shot. A good answer stage (about 4 right answers on Medium) earns about 12 AP: enough to move every beat (5) and fire twice (6). Answering on Easy (about 8 AP) pays for moving every beat and one shot. Every shot also needs a bullet, and bullets cost 1.5 AP each in the shop, so one fired shot costs 4.5 AP in total. A kill gives back 2 AP. The 20 AP cap means saving up gets you at most about 4 turns of moving, or 6 shots, so it pays to spend every turn. A player who answers nothing can still stand still, but can't move, so knowledge decides who gets to dodge.

### Shop (living players, answer and plan stages)

| Item | Cost | Effect |
|---|---|---|
| Ammo | 3 | +2 bullets (max 10; you start with 3) |
| Resupply | 3 | +2 bullets to the nearest living teammate |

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
| Planning more than you can pay for | The plan is priced on the server when it arrives and again when shooting starts; unpaid actions are removed | `budgetPlan`, `Room.chargePlan` |
| Impossible moves in a plan (teleporting) | The plan is only a list of target points; the server walks there at normal speed and stops when the beat ends | `shared/plan.ts` `planInput` |
| Malformed plans | Shape-checked, at most 5 beats, points clamped into the arena | `net/validate.ts` |
| Double-click or replayed buy or cast | Every buy and cast carries a request id; repeats are ignored | `Economy.claimRequest` |
| Two dead teammates spending the same AP | Check and spend happen in one synchronous call; votes reserve AP | `TeamPool` |
| AP created from nowhere | Every pool change is logged; tests check balance = ledger | `TeamPool.log` |
| Dead players acting | Dead players can't plan or buy | `Room` |
| Living players casting | `only_eliminated_players_can_cast` | `AbilityManager.validate` |
| Seeing through Fog | Hidden enemies are never sent to a fogged player | `Room.sendSnapshots` |
| Students starting or changing a game | No student message can do it; only the teacher's connection (checked by key) can | `rooms/Game.ts`, `index.ts` |
| The projector leaking plans | The teacher's spectator snapshot has no plans, AP, ammo or pool (tested) | `Room.sendSnapshots` |
| Guessing a teacher's key to take over a game | 18 random bytes, compared in constant time | `Game.keyMatches` |
| Joining someone else's game by guessing codes | 31^5 ≈ 29 million codes, messages are rate-limited, and the teacher can remove anyone | `GameRegistry`, `Game` |
| Leaving to deny a kill | A leaver counts as eliminated until the round ends | `Room.removePlayer` |
| Message flooding | Size-capped and rate-limited (60 msg/s) | `index.ts` |
| Wrong answers in the bank | Every question needs `source` and `verified`; invalid ones are rejected with reasons | `questions/verify.ts` |

## Networking

- Server tick: 30 Hz. Snapshots, one per player: 15 Hz while shooting and in the countdown, 5 Hz while answering, planning and on the end screen (nothing moves then), 1 Hz in the lobby, and one at once on every stage change. Snapshots are most of the server's traffic, so this keeps a 30-player game light on a small server (only you get your AP and ammo; only the dead get the pool; only teammates get your plan).
- No real-time input is sent. The client sends its plan, Ready, purchases, casts and answers.
- Players and bullets are drawn 100 ms in the past, blended between snapshots.

## Not built yet (ideas, not promises)

- Objectives (capture zones).
- Students reconnecting to their game after a refresh (teachers already can).
- Saving games across server restarts (everything is in memory now; question sets live in the teacher's browser, so they survive).
