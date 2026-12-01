(async () => {
  const menu = Array.from(document.querySelectorAll('button')).find((button) => button.title === 'More functions');
  menu.click();
  await new Promise((resolve) => setTimeout(resolve, 150));
  const items = Array.from(document.querySelectorAll('[role="menuitem"]')).map((item) => item.innerText.trim());
  const result = { button: menu.outerHTML, parent: menu.parentElement.outerHTML.slice(0, 12000), items };
  menu.click();
  return result;
})()
