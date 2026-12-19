// Keyboard and mouse state. Keys are tracked by KeyboardEvent.code (layout independent),
// edge presses are queued so the game loop can consume them once, and the pointer
// position is normalised to -1..1 around the canvas centre for analog bank/pitch.

export function createInput(canvas) {
  const keys = new Set();
  const pressed = new Set();
  const mouse = { nx: 0, ny: 0, px: 0, py: 0, inside: false, down: false, moved: false };
  let gesture = null;
  let clicks = 0;

  const wake = () => {
    if (gesture) gesture();
  };

  function isTypingTarget(target) {
    if (!target || !target.tagName) return false;
    const tag = target.tagName.toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select';
  }

  function onKeyDown(event) {
    if (isTypingTarget(event.target)) return;
    const code = event.code;
    if (
      code === 'ArrowUp' || code === 'ArrowDown' || code === 'ArrowLeft' || code === 'ArrowRight' ||
      code === 'Space' || code === 'Tab'
    ) {
      event.preventDefault();
    }
    if (!event.repeat) {
      keys.add(code);
      pressed.add(code);
    }
    wake();
  }

  function onKeyUp(event) {
    keys.delete(event.code);
  }

  function setMouseFromEvent(event) {
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    mouse.px = event.clientX;
    mouse.py = event.clientY;
    mouse.nx = ((event.clientX - rect.left) / rect.width - 0.5) * 2;
    mouse.ny = ((event.clientY - rect.top) / rect.height - 0.5) * 2;
    mouse.inside = mouse.nx >= -1 && mouse.nx <= 1 && mouse.ny >= -1 && mouse.ny <= 1;
    mouse.moved = true;
  }

  function onPointerMove(event) {
    setMouseFromEvent(event);
  }

  function onPointerDown(event) {
    setMouseFromEvent(event);
    mouse.down = true;
    clicks += 1;
    wake();
    canvas.focus({ preventScroll: true });
    event.preventDefault();
  }

  function onPointerUp() {
    mouse.down = false;
  }

  function onPointerLeave() {
    mouse.inside = false;
  }

  function onBlur() {
    keys.clear();
    mouse.down = false;
  }

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointerleave', onPointerLeave);
  canvas.addEventListener('contextmenu', (event) => event.preventDefault());

  return {
    keys,
    mouse,
    /** True while the key is held. */
    down(code) {
      return keys.has(code);
    },
    /** True once per physical press; consumes the edge. */
    take(code) {
      if (!pressed.has(code)) return false;
      pressed.delete(code);
      return true;
    },
    /** Consume and report the number of pointer clicks since the last call. */
    takeClicks() {
      const n = clicks;
      clicks = 0;
      return n;
    },
    /** Called once per event that can unlock audio (first key or mouse press). */
    onFirstGesture(fn) {
      gesture = fn;
    },
    /** Forget held keys and pending edges (used when changing state). */
    reset() {
      keys.clear();
      pressed.clear();
      mouse.down = false;
    },
    endFrame() {
      pressed.clear();
    },
  };
}
