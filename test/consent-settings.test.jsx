// The Consents settings tab: the editing rules, and what the tab actually
// sends when someone presses Publish.
//
// The payload assertions at the bottom exist because testing the pure helpers
// alone has already proved insufficient on this feature twice: a field can be
// correct in consentEditor.js and still never leave the browser.

import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
  url: 'https://clinic.test/', pretendToBeVisual: true,
});
global.window = dom.window;
global.document = dom.window.document;
try { Object.defineProperty(global, 'navigator', { value: dom.window.navigator, configurable: true }); } catch { /* provided */ }
global.localStorage = dom.window.localStorage;
global.HTMLElement = dom.window.HTMLElement;
global.Element = dom.window.Element;
global.Node = dom.window.Node;
global.getComputedStyle = dom.window.getComputedStyle;
global.requestAnimationFrame = (cb) => setTimeout(cb, 0);
global.cancelAnimationFrame = clearTimeout;
global.IS_REACT_ACT_ENVIRONMENT = true;
global.fetch = async () => { throw new Error('no network in this test'); };

const { createRoot } = await import('react-dom/client');
const { act, createElement: h } = await import('react');
const E = await import('../src/settings/consentEditor.js');
const ConsentsTab = (await import('../src/settings/ConsentsTab.jsx')).default;

let pass = 0, fail = 0;
const check = (n, ok, got) => {
  if (ok) { pass++; console.log('  ✓', n); }
  else { fail++; console.log('  ✗', n, got === undefined ? '' : String(JSON.stringify(got)).slice(0, 220)); }
};

const TPL = {
  templateId: 't_ext',
  title: 'Tooth extraction consent',
  note: 'Extractions and wisdom teeth',
  paras: [
    'I, {{patient_name}}, agree to {{procedure}} with {{doctor}} at {{clinic}}.',
    'I understand the risks.',
  ],
  risks: ['Swelling for a few days', 'Bleeding'],
  linkedTreatments: ['Extraction'],
  active: true,
  version: 3,
  updatedAt: '2026-11-29T06:00:00.000Z',
};

/* ══ body ⇄ paragraphs ══════════════════════════════════════════════════ */
check('paragraphs join with a blank line',
  E.parasToBody(['One.', 'Two.']) === 'One.\n\nTwo.', E.parasToBody(['One.', 'Two.']));
check('...and split back out again',
  JSON.stringify(E.bodyToParas('One.\n\nTwo.')) === JSON.stringify(['One.', 'Two.']));
check('a round trip is lossless',
  E.parasToBody(E.bodyToParas(E.parasToBody(TPL.paras))) === E.parasToBody(TPL.paras));
check('three blank lines still make two paragraphs',
  E.bodyToParas('One.\n\n\n\nTwo.').length === 2);
check('a single newline stays inside one paragraph',
  E.bodyToParas('One.\nStill one.').length === 1);
check('trailing blank lines do not make empty paragraphs',
  E.bodyToParas('One.\n\n\n').length === 1);

/* ══ what goes on the wire ══════════════════════════════════════════════ */
const wire = E.toWire(E.toDraft(TPL), { active: true });
check('the wire shape keeps the id', wire.templateId === 't_ext');
check('...the paragraphs', wire.paras.length === 2, wire.paras);
check('...the risks', wire.risks.length === 2, wire.risks);
check('...and the linked treatments', wire.linkedTreatments[0] === 'Extraction');
// The server reads a missing `active` as TRUE, so leaving it out publishes.
check('active is always present, never omitted', 'active' in wire && wire.active === true);
check('...and false survives as false', E.toWire(E.toDraft(TPL), { active: false }).active === false);
check('blank risks are dropped rather than sent',
  E.toWire({ ...E.toDraft(TPL), risks: ['Real', '', '  '] }, { active: true }).risks.length === 1);

/* ══ variables ══════════════════════════════════════════════════════════ */
const d = E.toDraft(TPL);
check('variables in the wording are counted', E.countVars(d) === 4, E.usedVars(d));
check('...once each, however often they appear',
  E.countVars({ ...d, body: '{{clinic}} and {{clinic}} again' }) === 1);
check('variables inside a risk count too',
  E.countVars({ ...d, body: 'none', risks: ['Ask {{doctor}}'] }) === 1);
// A typo is not a variable: it would print literally on a signed document.
check('a token that is not a placeholder is not counted',
  E.countVars({ ...d, body: 'Hello {{patientname}}' }) === 0);
check('...and is reported as unknown',
  E.unknownTokens({ ...d, body: 'Hello {{patientname}}' })[0] === 'patientname');
check('a real placeholder is never reported as unknown',
  E.unknownTokens(d).length === 0, E.unknownTokens(d));
check('age and gender are flagged as risky',
  E.riskyVars({ ...d, body: '{{age}} {{gender}}' }).length === 2);
check('...and ordinary ones are not', E.riskyVars(d).length === 0, E.riskyVars(d));

/* ══ validation ═════════════════════════════════════════════════════════ */
check('a form with no name cannot be saved',
  /name/i.test(E.validateDraft({ ...d, title: '  ' })));
check('a draft may have no wording yet',
  E.validateDraft({ ...d, body: '' }, { publishing: false }) === '');
// Publishing is the point at which a patient can receive it.
check('...but publishing empty wording is refused',
  /Write the wording/.test(E.validateDraft({ ...d, body: '' }, { publishing: true })));
check('publishing an unknown token is refused',
  /not a variable/.test(E.validateDraft({ ...d, body: 'Hi {{nope}}' }, { publishing: true })));
check('...while saving it as a draft is allowed',
  E.validateDraft({ ...d, body: 'Hi {{nope}}' }, { publishing: false }) === '');
check('a valid form passes', E.validateDraft(d, { publishing: true }) === '', E.validateDraft(d, { publishing: true }));
check('an over-long name is refused',
  /at most/.test(E.validateDraft({ ...d, title: 'x'.repeat(E.MAX_TITLE + 1) })));

/* ══ dirty tracking ═════════════════════════════════════════════════════ */
check('an untouched form is clean', !E.isDirty(E.toDraft(TPL), TPL));
check('changing the wording makes it dirty',
  E.isDirty({ ...E.toDraft(TPL), body: 'Something else' }, TPL));
check('changing the name makes it dirty',
  E.isDirty({ ...E.toDraft(TPL), title: 'New name' }, TPL));
// Whitespace the server would strip anyway is not a change.
check('a trailing space is not an unsaved change',
  !E.isDirty({ ...E.toDraft(TPL), body: E.parasToBody(TPL.paras) + '   ' }, TPL));
check('a form that has never been saved is dirty',
  E.isDirty(E.starterDraft('ct1'), null));

/* ══ the starter form ═══════════════════════════════════════════════════ */
const starter = E.starterDraft('ct_new');
check('a new form starts as a draft, not live', starter.active === false);
check('...with a sentence that already uses the variables', E.countVars(starter) >= 4, E.usedVars(starter));
check('...and nothing unknown in it', E.unknownTokens(starter).length === 0);
check('two generated ids differ', E.newTemplateId() !== E.newTemplateId(Date.now() + 1));

/* ══ inserting at the cursor ════════════════════════════════════════════ */
let r = E.insertToken('Hello world', 5, 5, '{{clinic}}');
check('a token lands at the cursor', r.text === 'Hello{{clinic}} world', r.text);
check('...and the caret follows it', r.caret === 5 + '{{clinic}}'.length, r.caret);
r = E.insertToken('Hello world', 0, 5, '{{clinic}}');
check('a selection is replaced', r.text === '{{clinic}} world', r.text);
r = E.insertToken('abc', undefined, undefined, 'X');
check('no cursor appends rather than prepends', r.text === 'abcX', r.text);
r = E.insertToken('abc', 99, 99, 'X');
check('a cursor past the end is clamped', r.text === 'abcX', r.text);

/* ══ the list ═══════════════════════════════════════════════════════════ */
const rows = E.listRows([TPL, { ...TPL, templateId: 't_a', title: 'Anaesthesia', active: false }]);
check('a published form reads Active', rows[0].chip === 'Active');
check('an unpublished one reads Draft', rows[1].chip === 'Draft');
check('the sub-line counts variables', /^4 variables · /.test(rows[0].sub), rows[0].sub);
check('a form with one variable is singular',
  /^1 variable · /.test(E.listRows([{ ...TPL, paras: ['{{clinic}}'] }])[0].sub));
check('the selected form shows unsaved changes instead of a time',
  /unsaved changes$/.test(E.listRows([TPL], { dirtyId: 't_ext' })[0].sub));
check('an unnamed form is listed as Untitled form',
  E.listRows([{ ...TPL, title: '' }])[0].title === 'Untitled form');
check('forms are listed alphabetically',
  E.sortTemplates([TPL, { ...TPL, templateId: 't_a', title: 'Anaesthesia' }])[0].title === 'Anaesthesia');

const NOW = Date.parse('2026-11-29T12:00:00.000Z');
check('a recent save reads "just now"', E.relativeTime('2026-11-29T11:59:40.000Z', NOW) === 'just now');
check('...an hour ago reads in hours', E.relativeTime('2026-11-29T10:00:00.000Z', NOW) === '2 hours ago');
check('...and a never-saved form says so', E.relativeTime(null) === 'not saved yet');

/* ══ what the TAB sends ═════════════════════════════════════════════════
   The helpers above can all be right while the tab calls them wrongly, so
   this mounts the real component, presses the real buttons, and reads the
   object handed to onSave. */
let container = null, root = null, sent = null, deleted = null;

function mount(templates) {
  container = dom.window.document.createElement('div');
  dom.window.document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(h(ConsentsTab, {
      templates,
      onSave: async (wireIn) => { sent = wireIn; return { ...wireIn, updatedAt: new Date().toISOString() }; },
      onDelete: async (id) => { deleted = id; },
      onToast: () => {},
      onDirty: () => {},
    }));
  });
}
const unmount = () => act(() => root.unmount());
const button = (re) => Array.from(container.querySelectorAll('button')).find((b) => re.test(b.textContent));
const click = (el) => act(() => { el.dispatchEvent(new dom.window.Event('click', { bubbles: true })); });

mount([TPL]);
check('the tab lists the clinic forms', /Tooth extraction consent/.test(container.textContent));
check('...with the variable count', /4 variables/.test(container.textContent), container.textContent.slice(0, 160));
check('...and a Publish button', !!button(/^Publish/));

click(button(/^Publish/));
await act(async () => { await Promise.resolve(); });
check('publishing sends the template id', sent && sent.templateId === 't_ext', sent);
check('...sends active TRUE explicitly', sent && sent.active === true, sent && sent.active);
check('...sends the paragraphs, not one blob', sent && sent.paras.length === 2, sent && sent.paras);
check('...keeps the risks as their own field', sent && sent.risks.length === 2, sent && sent.risks);
check('...and the note and linked treatments',
  sent && sent.note === TPL.note && sent.linkedTreatments[0] === 'Extraction', sent);

sent = null;
click(button(/Save as draft/));
await act(async () => { await Promise.resolve(); });
// This is the whole point of the two buttons: one takes it out of the send sheet.
check('Save as draft sends active FALSE', sent && sent.active === false, sent && sent.active);

/* deleting — the one button on this tab that destroys something */
click(button(/^Delete form$/));
check('Delete asks before doing it', deleted === null && /Delete this form\?/.test(container.textContent));
// Staff need to know the old consents are safe before they press it.
check('...and says sent consents keep their wording',
  /Consents already sent keep their wording/.test(container.textContent));

click(button(/Keep it/));
check('Keep it cancels without deleting',
  deleted === null && !/Delete this form\?/.test(container.textContent));
check('...and the form is still there', /Tooth extraction consent/.test(container.textContent));

click(button(/^Delete form$/));
click(button(/Yes, delete/));
await act(async () => { await Promise.resolve(); });
check('confirming deletes that form and no other', deleted === 't_ext', deleted);

unmount();

/* a form that has never been saved */
mount([]);
check('an empty clinic is offered a new form', /No consent form selected/.test(container.textContent));
click(button(/New consent form/));
check('...and gets a starter with the variables in it',
  /\{\{patient_name\}\}/.test(container.querySelector('textarea').value),
  container.querySelector('textarea') && container.querySelector('textarea').value);
check('...which is marked Draft, not Active', /Draft/.test(container.textContent));

sent = null;
click(button(/^Publish/));
await act(async () => { await Promise.resolve(); });
// It has wording but no name, so it must not reach the server at all.
check('publishing an unnamed form is refused before any request', sent === null, sent);
check('...and says why', /name/i.test(container.textContent));

unmount();

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
