(async () => {
  const dialog = document.querySelector('[role="dialog"]');
  const input = dialog.querySelector('input');
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Luminos website demo');
  input.dispatchEvent(new Event('input', { bubbles: true }));
  dialog.querySelector('button[type="submit"]').click();
  for (let i = 0; i < 180; i++) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    const text = document.querySelector('[role="dialog"]')?.innerText || '';
    if (/HTML snapshot|saved|could not/i.test(text) && /Done|Close|saved|could not/i.test(text)) return text;
  }
  return document.querySelector('[role="dialog"]')?.innerText || 'Dialog closed';
})()
