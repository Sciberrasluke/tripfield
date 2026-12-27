import { COPY } from './copy';

// All strings here come from the static COPY table; no visitor input is interpolated.

type ExportProvider = 'uber' | 'bolt';

function providerData(provider: ExportProvider) {
  return provider === 'bolt' ? COPY.onboarding.bolt : COPY.onboarding.uber;
}

function stepsHtml(provider: ExportProvider): string {
  const data = providerData(provider);
  return data.steps.map((s, i) => {
    let html: string = s;
    if (provider === 'uber' && i === 0) {
      html = html.replace(COPY.onboarding.uber.url.replace(/\/$/, '').replace(/^https?:\/\//, ''), `<a class="step-link" href="${COPY.onboarding.uber.url}" target="_blank" rel="noopener noreferrer">privacy.uber.com</a>`);
    }
    if (provider === 'bolt') {
      if (i === 1) {
        html = html.replace("Bolt's privacy request form", `<a class="step-link" href="${COPY.onboarding.bolt.formUrl}" target="_blank" rel="noopener noreferrer">Bolt's privacy request form</a>`);
        html = html.replace(COPY.onboarding.bolt.supportEmail, `<a class="step-link" href="mailto:${COPY.onboarding.bolt.supportEmail}">${COPY.onboarding.bolt.supportEmail}</a>`);
      }
    }
    return `<li><span class="step-no" aria-hidden="true">${String(i + 1).padStart(2, '0')}</span><span>${html}</span></li>`;
  }).join('');
}

function panelHtml(provider: ExportProvider): string {
  const data = providerData(provider);
  return `<ol class="steps" role="list">${stepsHtml(provider)}</ol><p class="sheet-foot">${data.footnote}</p>`;
}

/** 4.11: four onboarding steps + footnote (F.3), with equal Uber and Bolt instructions. */
export function onboardingHtml(): string {
  return `<div class="sheet-grip" data-grip aria-hidden="true"><span></span></div>
    <div class="sheet-head"><h2 id="sheet-title" tabindex="-1">${COPY.onboarding.title}</h2><button type="button" class="sheet-x" data-sheet-close aria-label="${COPY.sheet.close}">×</button></div>
    <p class="sheet-note export-accepted">${COPY.onboarding.onlyNote}</p>
    <div class="export-tabs" role="tablist" aria-label="${COPY.onboarding.tabsLabel}">
      <button type="button" class="export-tab" role="tab" id="export-tab-uber" aria-controls="export-panel" aria-selected="true" tabindex="0" data-export-tab="uber">${COPY.onboarding.tabs.uber}</button>
      <button type="button" class="export-tab" role="tab" id="export-tab-bolt" aria-controls="export-panel" aria-selected="false" tabindex="-1" data-export-tab="bolt">${COPY.onboarding.tabs.bolt}</button>
    </div>
    <div id="export-panel" role="tabpanel" aria-labelledby="export-tab-uber" tabindex="0">${panelHtml('uber')}</div>
    <div class="sheet-actions"><a id="export-open" class="btn" href="${COPY.onboarding.uber.url}" target="_blank" rel="noopener noreferrer">${COPY.onboarding.uber.open}</a><button type="button" class="btn ghost" data-sheet-close>${COPY.sheet.close}</button></div>`;
}

/** Switch the onboarding sheet between Uber and Bolt without re-rendering the whole sheet. */
export function setOnboardingTab(plate: HTMLElement, provider: ExportProvider): void {
  const data = providerData(provider);
  for (const btn of plate.querySelectorAll<HTMLButtonElement>('[data-export-tab]')) {
    const on = btn.dataset.exportTab === provider;
    btn.setAttribute('aria-selected', on ? 'true' : 'false');
    btn.tabIndex = on ? 0 : -1;
  }
  const panel = plate.querySelector<HTMLElement>('#export-panel');
  if (panel) {
    panel.setAttribute('aria-labelledby', `export-tab-${provider}`);
    panel.innerHTML = panelHtml(provider);
  }
  const open = plate.querySelector<HTMLAnchorElement>('#export-open');
  if (open) {
    open.href = data.url;
    open.textContent = data.open;
  }
}
