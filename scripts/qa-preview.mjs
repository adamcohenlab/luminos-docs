import fs from "node:fs";
const url = "http://127.0.0.1:3001/try-it";
const mobile = process.argv.includes("--mobile");
const target = await (await fetch("http://127.0.0.1:9333/json/new?" + encodeURIComponent(url), { method: "PUT" })).json();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { ws.addEventListener("open", resolve, { once: true }); ws.addEventListener("error", reject, { once: true }); });
let next = 0; const pending = new Map();
ws.addEventListener("message", (event) => { const message = JSON.parse(String(event.data)); const call = pending.get(message.id); if (!call) return; pending.delete(message.id); message.error ? call.reject(new Error(JSON.stringify(message.error))) : call.resolve(message.result); });
const send = (method, params = {}) => new Promise((resolve, reject) => { const id = ++next; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
const evaluate = async (expression) => {
  const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
  return result.result.value;
};
const drag = async ({ x, y, dx, dy }) => {
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x + dx, y: y + dy, button: "left", buttons: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: x + dx, y: y + dy, button: "left", buttons: 0, clickCount: 1 });
};
const verifyStream = async () => {
  await drag(await evaluate(`(async () => {
    const view = document.querySelector('[aria-label="Draw regions on the stream"]');
    const menu = document.querySelector('[aria-label="Camera stream settings"]');
    Array.from(menu.querySelectorAll('button')).find((b) => b.textContent === 'Close menu').click();
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const box = view.getBoundingClientRect();
    return { x: box.x + box.width * .23, y: box.y + box.height * .25, dx: box.width * .22, dy: box.height * .3 };
  })()`));
  await evaluate(`(() => {
    const view = document.querySelector('[aria-label="Draw regions on the stream"]');
    if (!view.querySelector('g[data-region="0"]')) throw new Error('Camera ROI was not drawn');
    document.querySelector('[aria-label="Interactive camera stream"]').focus();
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', bubbles: true }));
  })()`);
  await evaluate(`(async () => {
    const view = document.querySelector('[aria-label="Draw regions on the stream"]');
    if (view.getAttribute('viewBox') === '0 0 100 100') throw new Error('Camera ROI zoom did not respond');
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 's', bubbles: true }));
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  })()`);
  const upper = () => evaluate(`document.querySelector('[aria-label="Camera color limits"] span').textContent`);
  const before = await upper();
  await evaluate(`(async () => {
    const bar = document.querySelector('[aria-label="Camera color limits"]');
    bar.dispatchEvent(new WheelEvent('wheel', { deltaY: 60, clientY: bar.getBoundingClientRect().top + 4, cancelable: true }));
    await new Promise((resolve) => requestAnimationFrame(resolve));
  })()`);
  if (await upper() === before) throw new Error("The upper color limit did not change with the wheel");
};
const verifyDmd = async () => {
  await drag(await evaluate(`(() => {
    const frame = document.querySelector('iframe');
    const doc = frame.contentDocument;
    doc.querySelector('[data-luminos-tab-label="Bench DMD"]').click();
    const svg = doc.querySelector('[data-demo-dmd]');
    svg.scrollIntoView({ block: 'center', inline: 'start' });
    const frameBox = frame.getBoundingClientRect();
    const box = svg.getBoundingClientRect();
    return { x: frameBox.x + Math.max(0, box.x) + 55, y: frameBox.y + Math.max(0, box.y) + 80, dx: 40, dy: 40 };
  })()`));
  await evaluate(`(() => {
    const doc = document.querySelector('iframe').contentDocument;
    if (!doc.querySelector('[data-demo-dmd] polyline')) throw new Error('DMD drawing did not appear');
    doc.querySelector('[title="Clear all shapes"]').click();
    if (doc.querySelector('[data-demo-dmd] polyline')) throw new Error('DMD clear did not work');
    doc.querySelector('[data-luminos-tab-label="Main"]').click();
  })()`);
};
try {
  await send("Emulation.setDeviceMetricsOverride", { width: mobile ? 390 : 1500, height: mobile ? 844 : 1000, deviceScaleFactor: 1, mobile });
  await new Promise((resolve) => setTimeout(resolve, 1800));
  const result = await evaluate(fs.readFileSync(new URL("./qa-preview-browser.js", import.meta.url), "utf8"));
  const screenshot = await send("Page.captureScreenshot", { format: "png" });
  const file = process.env.TEMP + (mobile ? "\\luminos-website-mobile-stream.png" : "\\luminos-website-stream.png");
  fs.writeFileSync(file, Buffer.from(screenshot.data, "base64"));
  await verifyStream();
  await evaluate(`document.querySelector('[aria-label="Close camera stream"]').click(); document.querySelector('iframe').contentDocument.querySelector('[data-demo-close]').click();`);
  await verifyDmd();
  await new Promise((resolve) => setTimeout(resolve, 300));
  const interfaceShot = await send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(process.env.TEMP + (mobile ? "\\luminos-website-mobile-interface.png" : "\\luminos-website-interface.png"), Buffer.from(interfaceShot.data, "base64"));
  console.log(JSON.stringify({ result: { ...result, streamRoiAndWheel: true, dmdDrawing: true }, screenshot: file }, null, 2));
} finally {
  if (ws.readyState === WebSocket.OPEN) {
    const closed = new Promise((resolve) => ws.addEventListener("close", resolve, { once: true }));
    ws.close();
    await closed;
  }
  await fetch(`http://127.0.0.1:9333/json/close/${target.id}`).catch(() => undefined);
}
