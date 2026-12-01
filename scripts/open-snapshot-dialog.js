(async () => {
  const menu = Array.from(document.querySelectorAll('button')).find((button) => button.title === 'More functions');
  menu.click(); await new Promise((resolve) => setTimeout(resolve, 80));
  const save = Array.from(document.querySelectorAll('[role="menuitem"]')).find((item) => item.innerText.includes('Save session snapshot'));
  save.click(); await new Promise((resolve) => setTimeout(resolve, 150));
  return { dialogs: Array.from(document.querySelectorAll('[role="dialog"]')).map((d) => ({ text: d.innerText, html: d.outerHTML.slice(0, 9000) })) };
})()
