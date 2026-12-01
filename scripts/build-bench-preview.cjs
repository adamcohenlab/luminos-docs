/* Turn a Luminos session HTML snapshot into the public, offline demo.
 * Usage: node scripts/build-bench-preview.cjs <snapshot.html> <menu.json>
 * The capture comes from the isolated Bench_Emulator, not a real rig. */
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const privateFrontend = path.resolve(__dirname, '../../luminos-private/src/User_Interface/frontend/package.json');
const { JSDOM } = createRequire(privateFrontend)('jsdom');
const [snapshot, menuFile] = process.argv.slice(2);
if (!snapshot || !menuFile) throw new Error('Provide the captured snapshot and menu JSON.');
const dom = new JSDOM(fs.readFileSync(snapshot, 'utf8'));
const doc = dom.window.document;
const metadata = doc.querySelector('#luminos-session');
const owner = String(JSON.parse(metadata.textContent).owner ?? '').trim();
const ownerNames = [owner, owner.replaceAll(' ', '_')].filter(Boolean);
const containsOwner = (value) => ownerNames.some((name) => value.toLowerCase().includes(name.toLowerCase()));
const containsLocalPath = (value) => /[A-Za-z]:\\|\bfile:\/\//i.test(value);
doc.title = 'Luminos interface demo';
metadata.remove();
doc.querySelector('meta[name="generator"]')?.remove();
const settings = doc.querySelector('#ls-settings-view .ls-settings');
const devices = settings.querySelector('.ls-devices');
for (const section of devices.querySelectorAll('section')) {
  if (/brain.?slice|behav|optopatch/i.test(section.querySelector('h3').textContent)) section.remove();
  for (const row of section.querySelectorAll('tr')) {
    const value = row.textContent;
    if (containsOwner(value) || containsLocalPath(value) || /\b(?:ntfy|notify|notification|analysis script)\b|https?:\/\//i.test(value)) row.remove();
  }
}
const settingsHeading = doc.createElement('h1');
settingsHeading.textContent = 'Example rig device settings';
settings.replaceChildren(settingsHeading, devices);
doc.querySelectorAll('[role="listbox"], [role="option"]').forEach((node) => node.remove());
doc.querySelectorAll('[data-snapshot-scroll]').forEach((node) => node.removeAttribute('data-snapshot-scroll'));

// Experiments and local analysis scripts in the bench checkout may include
// unpublished work. Keep only the general examples intended for this demo.
const experimentAllow = new Set(['', 'multiple_acquisition_scan', 'multiple_snap_scan', 'multiple_waveform_scan', 'scan_only', 'processing_only']);
for (const select of doc.querySelectorAll('select')) {
  const options = Array.from(select.options);
  if (options.some((option) => option.value === 'multiple_snap_scan')) {
    for (const option of options) if (!experimentAllow.has(option.value)) option.remove();
  }
  for (const option of Array.from(select.options)) {
    const value = option.value + ' ' + option.textContent;
    if (containsOwner(value) || containsLocalPath(value) || /brain.?slice|behav|optopatch/i.test(value)) {
      if (/temp\.png/i.test(option.value)) option.value = 'demo/reference.png'; else option.remove();
    }
  }
}
for (const button of doc.querySelectorAll('[data-demo-options]')) {
  let options = JSON.parse(button.getAttribute('data-demo-options'));
  if (options.includes('Imaging-1') && options.includes('Analysis-PC')) options = ['Imaging-1', 'Analysis-PC', 'Compute-2', 'Archive-PC', 'Workstation-B'];
  if (options.some((item) => /\.py$|\.m$/i.test(item))) options = ['fluorescence_traces.py', 'miniALI.py', 'MatlabALI_PMD_analysis.py', 'analysis_template.m'];
  options = options.filter((item) => !/brain.?slice|behav|optopatch|^DI_/i.test(item));
  button.setAttribute('data-demo-options', JSON.stringify(options));
  button.setAttribute('aria-expanded', 'false');
  button.removeAttribute('aria-controls');
}
for (const input of doc.querySelectorAll('input, textarea')) {
  for (const attribute of ['value', 'placeholder', 'title']) {
    const value = input.getAttribute(attribute);
    if (value && (containsOwner(value) || containsLocalPath(value))) input.setAttribute(attribute, '');
  }
}
for (const node of doc.querySelectorAll('*')) {
  if (node.children.length) continue;
  for (const text of Array.from(node.childNodes).filter((x) => x.nodeType === 3)) {
    text.nodeValue = text.nodeValue.replace(/Luminos_Notifier_[^\s]+/g, 'Luminos_Demo').replace(/[a-z][\w-]+@[0-9a-f]{7,40}\b/g, 'Luminos node');
    for (const name of ownerNames) text.nodeValue = text.nodeValue.replaceAll(name, 'Demo user');
  }
}

// Restore the menu omitted by the standard read-only snapshot. Its markup is
// captured from the same running interface; behavior below is local only.
const sourceMenu = JSON.parse(fs.readFileSync(menuFile, 'utf8'));
const wrapper = doc.createElement('div'); wrapper.innerHTML = sourceMenu.parent;
const menu = wrapper.firstElementChild;
menu.setAttribute('data-demo-menu', '');
const menuButton = menu.querySelector('button[aria-haspopup="menu"]');
menuButton.setAttribute('aria-expanded', 'false'); menuButton.removeAttribute('aria-controls');
menu.querySelector('[role="menu"]').setAttribute('hidden', '');
const firstTab = doc.querySelector('[data-luminos-tab-label]');
firstTab.parentElement.parentElement.classList.add('demo-tabs');
const navbar = firstTab.parentElement.parentElement.parentElement.parentElement;
navbar.classList.add('demo-navbar'); navbar.appendChild(menu);

const dmd = doc.querySelector('[data-luminos-tab="Bench DMD"] image[href^="blob:"]');
if (dmd) {
  const surface = dmd.closest('svg');
  surface.setAttribute('data-demo-dmd', '');
  surface.setAttribute('aria-label', 'DMD drawing surface');
  surface.setAttribute('viewBox', '0 0 ' + surface.getAttribute('width') + ' ' + surface.getAttribute('height'));
  dmd.setAttribute('href', '/demo/dmd-reference.png');
  dmd.setAttribute('preserveAspectRatio', 'none');
  for (const node of Array.from(dmd.parentNode.childNodes)) {
    if (node.nodeType === 3 && node.textContent === 'NaN') node.remove();
  }
}

// The five-node network is illustrative, not a view of this computer.
const processing = doc.querySelector('[data-luminos-tab="Processing"]');
if (processing) {
  const header = Array.from(processing.querySelectorAll('*')).find((node) => node.children.length === 0 && /2 of 3 online/.test(node.textContent));
  if (header) header.textContent = header.textContent.replace('2 of 3 online', '4 of 5 online');
  const nodes = doc.createElement('div'); nodes.className = 'demo-nodes';
  nodes.innerHTML = '<span>Imaging-1 <b>online</b></span><span>Analysis-PC <b>online</b></span><span>Compute-2 <b>online</b></span><span>Archive-PC <b>online</b></span><span>Workstation-B <i>offline</i></span>';
  processing.prepend(nodes);
}
doc.querySelector('#ls-bar').innerHTML = '<span><b>Example microscope</b></span><span class="ls-spacer"></span><button type="button" data-ls-view="interface">Interface</button><button type="button" data-ls-view="settings">Device settings</button><button type="button" id="demo-open-stream">Open camera stream</button><button type="button" id="ls-original" hidden>Original</button>';
const style = doc.createElement('link'); style.rel = 'stylesheet'; style.href = '/demo/snapshot-demo.css'; doc.head.appendChild(style);
const script = doc.createElement('script'); script.src = '/demo/snapshot-demo.js'; doc.body.appendChild(script);
fs.mkdirSync(path.resolve(__dirname, '../public/demo'), { recursive: true });
const output = path.resolve(__dirname, '../public/demo/rig-snapshot.html');
const html = dom.serialize();
if (containsOwner(html) || /brain.?slice|adaptive.?optopatch|behavioral.?optimization|(?:href|src)="blob:/i.test(html)) {
  throw new Error('The captured snapshot still contains private content or a temporary asset.');
}
fs.writeFileSync(output, html, 'utf8');
console.log(`Wrote ${output}`);
