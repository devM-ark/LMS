// What's new. Add the newest version at the TOP; the app shows the first 3.
const PATCH_NOTES = [
  { version: '26.40', items: [
    'Admins can now view the Logs.',
  ]},
  { version: '26.39', items: [
    'Amortized and Add-On Diminishing: interest is 2.5% per cutoff or 5% monthly of the principal balance.',
    'Paying principal: Amortized recalculates after 3 months. Add-On recalculates at the next cutoff.',
    'Adding principal: counts from the next due date.',
  ]},
  { version: '26.38', items: [
    'Add-On Diminishing Loan is back.',
    '“Add to Principal” added for Amortized and Add-On loans.'
  ]}
];

(function(){
  const bell = document.getElementById('notesBtn'), panel = document.getElementById('notesPanel'), dot = document.getElementById('notesDot');
  if(!bell || !panel) return;
  const latest = PATCH_NOTES[0].version;
  panel.innerHTML = '<strong>What’s new</strong>' + PATCH_NOTES.slice(0, 3).map(n =>
    `<div class="note-version">v. ${n.version}</div><ul>${n.items.map(i => `<li>${i}</li>`).join('')}</ul>`).join('');
  let seen = '';
  try { seen = localStorage.getItem('lm_notes_seen') || ''; } catch(e){}
  dot.hidden = seen === latest;
  bell.addEventListener('click', e => {
    e.stopPropagation();
    panel.hidden = !panel.hidden;
    dot.hidden = true;
    try { localStorage.setItem('lm_notes_seen', latest); } catch(e){}
  });
  document.addEventListener('click', e => { if(!panel.contains(e.target)) panel.hidden = true; });
})();

// Phones: hide or show the bottom menu.
(function(){
  const btn = document.getElementById('navToggle');
  if(!btn) return;
  document.querySelectorAll('#tabbar button').forEach(b => { b.setAttribute('aria-label', b.textContent.trim()); b.title = b.textContent.trim(); });
  const apply = hidden => {
    document.body.classList.toggle('nav-hidden', hidden);
    btn.textContent = hidden ? '▲' : '▼';
    btn.setAttribute('aria-label', hidden ? 'Show menu' : 'Hide menu');
  };
  let hidden = false;
  try { hidden = localStorage.getItem('lm_nav_hidden') === '1'; } catch(e){}
  apply(hidden);
  btn.addEventListener('click', () => {
    hidden = !hidden; apply(hidden);
    try { localStorage.setItem('lm_nav_hidden', hidden ? '1' : '0'); } catch(e){}
  });
})();
