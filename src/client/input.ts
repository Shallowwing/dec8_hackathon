// Keyboard and mouse state. Keys are ignored while a text box has focus.

export interface Pointer {
  /** Screen position in CSS pixels. */
  sx: number;
  sy: number;
  down: boolean;
}

export class Input {
  readonly keys = new Set<string>();
  readonly pointer: Pointer = { sx: 0, sy: 0, down: false };
  /** Keys pressed since the last call to takePressed(). */
  private pressed: string[] = [];

  constructor(canvas: HTMLCanvasElement) {
    const typing = () => {
      const a = document.activeElement;
      return a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement || a instanceof HTMLSelectElement;
    };
    addEventListener('keydown', (e) => {
      if (typing()) return;
      const k = e.code;
      // Space, Tab and Enter are game keys; stop them also pressing a focused button.
      if (k === 'Space' || k === 'Tab' || k === 'Enter' || k === 'Backspace') e.preventDefault();
      if (!this.keys.has(k)) this.pressed.push(k);
      this.keys.add(k);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => {
      this.keys.clear();
      this.pointer.down = false;
    });
    canvas.addEventListener('pointermove', (e) => {
      this.pointer.sx = e.offsetX;
      this.pointer.sy = e.offsetY;
    });
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button === 0) this.pointer.down = true;
      this.pointer.sx = e.offsetX;
      this.pointer.sy = e.offsetY;
    });
    addEventListener('pointerup', (e) => {
      if (e.button === 0) this.pointer.down = false;
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  takePressed(): string[] {
    return this.pressed.splice(0);
  }
}
