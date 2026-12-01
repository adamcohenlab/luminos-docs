(async () => {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const opened = [];
  // These are the interface's accordion headers; no device control is clicked.
  for (let pass = 0; pass < 8; pass++) {
    const buttons = Array.from(document.querySelectorAll('button[aria-expanded="false"]:not([aria-haspopup])'))
      .filter((button) => button.className.includes('justify-between') || button.innerText.includes('Build from scale'));
    if (!buttons.length) break;
    for (const button of buttons) { opened.push(button.innerText); button.click(); await sleep(35); }
  }
  const choices = {};
  for (const label of Array.from(document.querySelectorAll('[data-luminos-tab-label]'))) {
    label.click(); await sleep(100);
    const name = label.getAttribute('data-luminos-tab-label');
    const pane = Array.from(document.querySelectorAll('[data-luminos-tab]')).find((p) => p.getAttribute('data-luminos-tab') === name);
    if (!pane) continue;
    for (const button of Array.from(pane.querySelectorAll('button[aria-haspopup="listbox"]'))) {
      button.click(); await sleep(80);
      const list = document.getElementById(button.getAttribute('aria-controls'));
      const options = list ? Array.from(list.querySelectorAll('[role="option"]')).map((item) => item.innerText.trim()).filter(Boolean) : [];
      if (options.length) choices[button.id] = options;
      button.click(); await sleep(40);
    }
  }
  for (const [id, options] of Object.entries(choices)) {
    const button = document.getElementById(id);
    if (button) button.setAttribute('data-demo-options', JSON.stringify(options));
  }
  document.querySelector('[data-luminos-tab-label="Main"]')?.click();
  return { opened, dropdowns: Object.entries(choices).map(([id, options]) => ({ id, options })) };
})()
