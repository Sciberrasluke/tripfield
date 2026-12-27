/**
 * Edge arrows for stepping through the six artworks without opening the interface. Presentation
 * only; actions.ts checks availability and switches the preset.
 */
import { COPY } from './copy';

export interface ArtNavHandlers {
  onPrev(): void;
  onNext(): void;
}

export interface ArtNavView {
  root: HTMLElement;
  show(): void;
  hide(): void;
  update(canGo: boolean): void;
}

export function createArtNav(app: HTMLElement, h: ArtNavHandlers): ArtNavView {
  const root = document.createElement('nav');
  root.id = 'art-nav';
  root.setAttribute('aria-label', COPY.controls.artNav);
  root.hidden = true;
  root.innerHTML = `<button id="art-prev" type="button" class="art-arrow" aria-label="${COPY.controls.prevArt}"><span class="arrow-ico arrow-prev" aria-hidden="true"></span></button>
    <button id="art-next" type="button" class="art-arrow" aria-label="${COPY.controls.nextArt}"><span class="arrow-ico" aria-hidden="true"></span></button>`;
  app.append(root);
  const prev = root.querySelector<HTMLButtonElement>('#art-prev')!;
  const next = root.querySelector<HTMLButtonElement>('#art-next')!;
  let can = true;
  const sync = (): void => {
    prev.disabled = !can;
    next.disabled = !can;
  };
  prev.addEventListener('click', () => { if (!prev.disabled) h.onPrev(); });
  next.addEventListener('click', () => { if (!next.disabled) h.onNext(); });
  return {
    root,
    show() { root.hidden = false; sync(); },
    hide() { root.hidden = true; },
    update(canGo: boolean) { can = canGo; sync(); },
  };
}
