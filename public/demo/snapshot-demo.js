/* Local-only behavior added to an otherwise read-only Luminos snapshot. */
(() => {
  const openStream = () => window.parent.postMessage({ type: 'luminos-demo-open-stream' }, window.location.origin);
  document.getElementById('demo-open-stream').addEventListener('click', openStream);
  const menu = document.querySelector('[data-demo-menu]');
  const menuButton = menu.querySelector('button[aria-haspopup="menu"]');
  const menuList = menu.querySelector('[role="menu"]');
  menuButton.addEventListener('click', () => {
    menuList.hidden = !menuList.hidden;
    menuButton.setAttribute('aria-expanded', String(!menuList.hidden));
  });

  const conversations = [
    { name: 'Acquisition quality', question: 'Inspect the last ten acquisitions. Which recordings have dropped frames or unusual intensity or timing?',
      source: 'Edited from a bench conversation', tools: ['Read recording reports', 'Compare mean-intensity traces'],
      answer: 'All ten recordings wrote the requested number of frames, with zero dropped. One 400-frame recording lost illumination at frame 241 and stayed at the camera’s dark level. I’d repeat it with the illumination waveform extended through the end of acquisition. These recordings contain no per-frame timestamps, so I could check the configured period but couldn’t measure timing jitter.' },
    { name: 'Explore the rig', question: 'What devices are on this rig, and what can I control?',
      answer: 'This example rig has an emulated camera and DMD, a stage, illumination, a filter wheel, and a processing network. I can read their state and prepare actions for review.' },
    { name: 'Plan a multi-round experiment', question: 'Help me set up a scan across positions with a small Z stack.',
      answer: 'I’ll check the available stage and autofocus settings, then prepare a multi-round setup with position and Z-stack parameters. Starting an acquisition remains an operator decision.' },
  ];
  const panel = document.createElement('aside');
  panel.className = 'demo-assistant'; panel.hidden = true; panel.setAttribute('aria-label', 'Example assistant');
  panel.innerHTML = `<header><strong>⚒ &nbsp; Assistant</strong><span class="demo-mode">diagnose</span><button type="button" data-demo-history title="Example conversations">◷</button><button type="button" data-demo-close aria-label="Close assistant">✕</button></header>
    <p class="demo-assistant-note">Diagnose mode: reads the rig, its errors and the code. Changes nothing.</p>
    <div class="demo-conversation"><div class="demo-history" hidden><strong>Example conversations</strong><div data-demo-history-list></div></div><div data-demo-messages></div></div>
    <footer><label for="demo-message">Message to the assistant</label><textarea id="demo-message" rows="3" placeholder="Ask about the rig..."></textarea><div><span>Example responses · no model connection</span><button type="button" data-demo-send>Send</button></div></footer>`;
  document.body.appendChild(panel);
  const messages = panel.querySelector('[data-demo-messages]');
  const history = panel.querySelector('.demo-history');
  const showConversation = (item) => {
    messages.replaceChildren();
    const user = document.createElement('div'); user.className = 'demo-user-message'; user.textContent = item.question;
    const agent = document.createElement('div'); agent.className = 'demo-agent-message'; agent.innerHTML = '<b>Luminos Assistant</b><span>Example conversation</span><p></p>';
    agent.querySelector('p').textContent = item.answer;
    if (item.source) agent.querySelector('span').textContent = item.source;
    messages.append(user);
    if (item.tools?.length) {
      const tools = document.createElement('div');
      tools.className = 'demo-tool-message';
      tools.textContent = item.tools.map((tool) => '✓ ' + tool).join(' · ');
      messages.appendChild(tools);
    }
    messages.append(agent); history.hidden = true;
  };
  for (const item of conversations) {
    const button = document.createElement('button'); button.type = 'button'; button.textContent = item.name;
    button.addEventListener('click', () => showConversation(item)); panel.querySelector('[data-demo-history-list]').appendChild(button);
  }
  showConversation(conversations[0]);
  panel.querySelector('[data-demo-close]').addEventListener('click', () => { panel.hidden = true; });
  panel.querySelector('[data-demo-history]').addEventListener('click', () => { history.hidden = !history.hidden; });
  panel.querySelector('[data-demo-send]').addEventListener('click', () => {
    const input = panel.querySelector('textarea'); const question = input.value.trim(); if (!question) return;
    showConversation({ question, answer: 'This is a self-contained demonstration. In Luminos, the assistant can inspect the configured rig, explain settings, and prepare actions for your review.' }); input.value = '';
  });
  for (const item of menuList.querySelectorAll('[role="menuitem"]')) {
    item.addEventListener('click', () => {
      const label = item.textContent.trim(); menuList.hidden = true; menuButton.setAttribute('aria-expanded', 'false');
      if (label.startsWith('Assistant')) panel.hidden = false;
      else if (label.startsWith('LabNode')) document.querySelector('[data-luminos-tab-label="Processing"]')?.click();
    });
  }

  const dmd = document.querySelector('[data-demo-dmd]');
  if (dmd) {
    const tab = dmd.closest('[data-luminos-tab]');
    const shapeLayer = document.createElementNS(dmd.namespaceURI, 'g');
    dmd.appendChild(shapeLayer);
    let mode = 'Freeform';
    let drawing;
    const tools = ['Circle', 'Freeform'].map((name) => tab.querySelector('button[title="' + name + '"]'));
    for (const tool of tools) {
      tool.dataset.demoDraw = '';
      tool.setAttribute('aria-pressed', String(tool.title === mode));
      tool.addEventListener('click', () => {
        mode = tool.title;
        for (const item of tools) item.setAttribute('aria-pressed', String(item === tool));
      });
    }
    const undo = tab.querySelector('button[title="Undo last shape"]');
    const clear = tab.querySelector('button[title="Clear all shapes"]');
    undo.dataset.demoDraw = '';
    clear.dataset.demoDraw = '';
    undo.addEventListener('click', () => shapeLayer.lastElementChild?.remove());
    clear.addEventListener('click', () => shapeLayer.replaceChildren());
    const point = (event) => new DOMPoint(event.clientX, event.clientY).matrixTransform(dmd.getScreenCTM().inverse());
    dmd.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      const start = point(event);
      const circle = mode === 'Circle';
      const shape = document.createElementNS(dmd.namespaceURI, circle ? 'circle' : 'polyline');
      if (circle) {
        shape.setAttribute('cx', start.x);
        shape.setAttribute('cy', start.y);
        shape.setAttribute('r', '0');
      } else {
        shape.setAttribute('points', start.x + ',' + start.y);
      }
      shapeLayer.appendChild(shape);
      drawing = { shape, start, circle, points: [start.x + ',' + start.y] };
      dmd.setPointerCapture(event.pointerId);
    });
    dmd.addEventListener('pointermove', (event) => {
      if (!drawing) return;
      const p = point(event);
      if (drawing.circle) {
        drawing.shape.setAttribute('r', Math.hypot(p.x - drawing.start.x, p.y - drawing.start.y));
      } else {
        drawing.points.push(p.x + ',' + p.y);
        drawing.shape.setAttribute('points', drawing.points.join(' '));
      }
    });
    dmd.addEventListener('pointerup', () => { drawing = undefined; });
    dmd.addEventListener('pointercancel', () => { drawing?.shape.remove(); drawing = undefined; });
  }

  let popover = null;
  let expandedButton = null;
  const closePopover = (restoreFocus = false) => {
    if (popover) popover.remove();
    if (expandedButton) {
      expandedButton.setAttribute('aria-expanded', 'false');
      if (restoreFocus) expandedButton.focus();
    }
    popover = expandedButton = null;
  };
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && popover) closePopover(true);
  });
  document.addEventListener('click', (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const listButton = target.closest('button[data-demo-options]');
    if (listButton) {
      event.preventDefault(); event.stopPropagation();
      const wasOpen = expandedButton === listButton;
      closePopover();
      if (wasOpen) return;
      let choices = []; try { choices = JSON.parse(listButton.getAttribute('data-demo-options')); } catch { return; }
      if (!choices.length) return;
      const box = listButton.getBoundingClientRect();
      popover = document.createElement('div'); popover.className = 'demo-dropdown'; popover.setAttribute('role', 'listbox');
      expandedButton = listButton;
      listButton.setAttribute('aria-expanded', 'true');
      popover.style.left = Math.max(4, Math.min(box.left, innerWidth - 230)) + 'px';
      popover.style.top = Math.min(box.bottom + 2, innerHeight - 180) + 'px';
      for (const option of choices) {
        const row = document.createElement('button'); row.type = 'button'; row.setAttribute('role', 'option'); row.textContent = option;
        row.addEventListener('click', () => { const label = listButton.querySelector('span'); if (label) label.textContent = option; closePopover(true); });
        popover.appendChild(row);
      }
      document.body.appendChild(popover);
      if (!event.detail) popover.firstElementChild.focus();
      return;
    }
    if (popover && !popover.contains(target)) closePopover();
    const accordion = target.closest('#ls-interface button[aria-expanded]:not([aria-haspopup])');
    if (accordion && accordion.nextElementSibling) {
      const expanded = accordion.getAttribute('aria-expanded') === 'true';
      accordion.setAttribute('aria-expanded', String(!expanded)); accordion.nextElementSibling.hidden = expanded;
    }
  });
})();
