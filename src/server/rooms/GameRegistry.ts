// Every game on this server, by code. Codes are short and easy to read aloud;
// teacher keys are long random secrets that let a teacher rejoin after a refresh.
import { randomBytes, randomInt } from 'node:crypto';
import { CODE_ALPHABET, CODE_LENGTH } from '../net/validate';
import { Game, IDLE_GAME_MS, type GameDeps } from './Game';

/** Most games one server runs at once. */
export const MAX_GAMES = 100;

export class GameRegistry {
  readonly games = new Map<string, Game>();

  constructor(private readonly deps: GameDeps, private readonly newCode = randomCode) {}

  /** Creates a game, or returns null when the server is full. */
  create(): Game | null {
    if (this.games.size >= MAX_GAMES) return null;
    let code = this.newCode();
    for (let i = 0; this.games.has(code); i++) {
      if (i > 50) return null;
      code = this.newCode();
    }
    const game = new Game(code, randomBytes(18).toString('base64url'), this.deps);
    this.games.set(code, game);
    return game;
  }

  get(code: string): Game | undefined {
    return this.games.get(code);
  }

  /** Ticks every game and removes ones that have been empty for a while. */
  update(): void {
    const now = (this.deps.nowMs ?? Date.now)();
    for (const [code, g] of this.games) {
      g.update();
      if (now - g.lastActiveMs > IDLE_GAME_MS) this.games.delete(code);
    }
  }
}

export function randomCode(): string {
  let s = '';
  for (let i = 0; i < CODE_LENGTH; i++) s += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return s;
}
