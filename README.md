# Academic Arena

Hackathon project (dec8_hackathon) by will, js and zz.

A turn-based team arena game. Each turn you **answer** curriculum questions to earn AP, **plan** your moves and shots, then everyone's plans play out at once. Every blob dies in one hit. A kill is worth 200 points and a right answer 10. When only one team is left, the higher score wins. Eliminated players keep helping their team from a support layer.

## Run it

Needs Node 20+.

```bash
npm install
npm run dev
```

- **Teacher:** http://localhost:5173/teacher.html: create a game, get a 5-letter code, pick the mode (teams or solo), the subjects and your own questions, then start it.
- **Students:** http://localhost:5173: type the code and a name (or open the teacher's join link, `/?code=ABCDE`).
- Admin: http://localhost:5173/admin.html, using the **admin token printed in the server console**. It controls the question sources for the whole server.
- Many games can run at once, one per code. Set `TEACHER_PASSWORD` if only people with the password should be able to create games.
- Teammates on the same Wi-Fi can join at `http://<your-ip>:5173`

Production: `npm run build && npm start`, then open http://localhost:3001.

## How a turn plays

| Stage | Controls |
|---|---|
| **Answer** (20 s) | `1`–`4` or click to answer, or type for short answers · `R` or the buttons change difficulty |
| **Plan** (25 s, moving costs 1 AP a beat, a shot 3 AP, staying is free) | **Left-click** move there and go to the next beat · **Right-click** shoot at a spot · **Space** roll · **Tab** stay and go to the next beat · `1`–`5` pick a beat · **Backspace** clear it · **Enter** Ready · shop buttons for ammo |
| **Shoot** | watch your plans play out |

**On a phone or tablet:** tap the arena to move. Tap **Shoot**, then tap a target to shoot (it switches back to Move afterwards). The **Roll**, **Stay → next** and **Clear beat** buttons replace the keys, and you tap a beat to select it. Landscape gives you a bigger arena.

When you're eliminated, keep answering (half AP into your team's pool). During the answer and plan stages, click a blessing or curse in the side panel, then a player on the map.

## Scripts

| | |
|---|---|
| `npm run dev` | game server (port 3001) + Vite client (port 5173), both reload on change |
| `npm test` | unit and integration tests |
| `npm run typecheck` | TypeScript |
| `npm run check` | both. Run this before you push |

More: [docs/DESIGN.md](docs/DESIGN.md) (economy, scoring, exploits) · [docs/question-schema.md](docs/question-schema.md) (adding questions) · [CLAUDE.md](CLAUDE.md) (how the code is laid out, and team rules).
