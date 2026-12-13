const MIN_MS = 1300; // long enough to read the logo, short enough not to annoy
let done = false;

/** Lets the loading bar run to the end from wherever it is, then fades the splash out. */
export function hideSplash() {
  if (done) return;
  done = true;
  const el = document.getElementById('splash');
  if (!el) return;
  setTimeout(() => {
    const bar = el.querySelector<HTMLElement>('.bar i');
    let fill = 0;
    if (bar) {
      // freeze the CSS animation at its current position, then transition from there to 100%
      const now = getComputedStyle(bar).transform;
      bar.style.animation = 'none';
      bar.style.transform = now === 'none' ? 'translateX(-100%)' : now;
      void bar.offsetWidth;
      fill = 450;
      bar.style.transition = `transform ${fill}ms cubic-bezier(.4,0,.2,1)`;
      bar.style.transform = 'translateX(0)';
    }
    setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 600); }, fill + 120);
  }, Math.max(0, MIN_MS - performance.now()));
}
