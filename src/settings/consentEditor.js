// Consent form editing: everything decidable without a network call or a DOM.
//
// Split out for the same reason formConfig.js and consentModel.js are. The
// rules about what may be published, what counts as an unsaved change and how
// the editor's text maps onto the stored template are worth testing directly,
// and they are the part that would be expensive to get wrong: a template is a
// legal document, and the thing a patient signs is generated from it.

import { PLACEHOLDERS } from '../consents/consentModel';

const str = (v) => String(v == null ? '' : v).trim();

// The server's own ceilings, mirrored so the editor can refuse before the
// request rather than after it. Title is held at 120 rather than the server's
// 160 because the send sheet and the consent bar both show it on one line.
export const MAX_TITLE = 120;
export const MAX_NOTE = 240;
export const MAX_PARAS = 40;
export const MAX_PARA_LEN = 4000;
export const MAX_RISKS = 40;
export const MAX_RISK_LEN = 400;

// The variables a clinic may drop into the wording.
//
// The token is the contract with the server — it is what the send path
// substitutes — and the label is what staff read on the chip. Keeping the two
// apart is what lets the chip say "Patient Name" while the stored template
// keeps the {{patient_name}} the renderer already understands.
//
// `risky` marks the two that are usually blank on a patient record. A template
// that uses one cannot be sent for most patients, because the send sheet
// blocks on an unfilled placeholder rather than printing a gap into a consent
// form. The editor warns rather than forbids: a clinic that does record age
// on every patient is entitled to use it.
export const VARS = [
  { token: '{{patient_name}}', key: 'patient_name', label: 'Patient Name' },
  { token: '{{doctor}}', key: 'doctor', label: "Doctor's Name" },
  { token: '{{clinic}}', key: 'clinic', label: 'Clinic Name' },
  { token: '{{procedure}}', key: 'procedure', label: 'Treatment Name' },
  { token: '{{date}}', key: 'date', label: 'Date' },
  { token: '{{age}}', key: 'age', label: 'Patient Age', risky: true },
  { token: '{{gender}}', key: 'gender', label: 'Gender', risky: true },
];

export const varByKey = (key) => VARS.find((v) => v.key === key) || null;

/* ── the stored template ⇄ the editor's draft ─────────────────────────── */
//
// Paragraphs are stored as an array and edited as one block of text, with a
// blank line between them. Doing it the other way — a textarea per paragraph —
// makes reordering and splitting awkward, and staff write these by pasting
// from an existing Word document where paragraphs are already blank-line
// separated.

export function parasToBody(paras) {
  return (Array.isArray(paras) ? paras : []).map(str).filter(Boolean).join('\n\n');
}

export function bodyToParas(body) {
  return String(body == null ? '' : body)
    .split(/\n{2,}/)
    .map((p) => p.replace(/[ \t]+$/gm, '').trim())
    .filter(Boolean)
    .slice(0, MAX_PARAS);
}

export function toDraft(template) {
  const t = template || {};
  return {
    templateId: t.templateId || '',
    title: String(t.title || ''),
    note: String(t.note || ''),
    body: parasToBody(t.paras),
    risks: (Array.isArray(t.risks) ? t.risks : []).map((r) => String(r || '')),
    linkedTreatments: (Array.isArray(t.linkedTreatments) ? t.linkedTreatments : [])
      .map((x) => String(x || '')),
    active: t.active !== false,
    version: Number(t.version) || 1,
    updatedAt: t.updatedAt || null,
  };
}

// What goes on the wire. `active` is sent explicitly, never left out: the
// server treats a missing `active` as TRUE, so an omitted flag would publish
// a half-written form the moment it was created.
export function toWire(draft, { active }) {
  return {
    templateId: draft.templateId,
    title: str(draft.title).slice(0, MAX_TITLE),
    note: str(draft.note).slice(0, MAX_NOTE),
    paras: bodyToParas(draft.body).map((p) => p.slice(0, MAX_PARA_LEN)),
    risks: draft.risks.map(str).filter(Boolean).slice(0, MAX_RISKS)
      .map((r) => r.slice(0, MAX_RISK_LEN)),
    linkedTreatments: draft.linkedTreatments.map(str).filter(Boolean),
    active: !!active,
  };
}

/* ── ids ──────────────────────────────────────────────────────────────── */
//
// Generated in the browser so creating a template is the same PUT as updating
// one. The alternative is a POST route on the API, which would need a new
// gateway route and a new Lambda invoke permission for one call that the
// existing route already performs.

export function newTemplateId(now = Date.now(), rand = Math.random) {
  return 'ct' + now.toString(36) + Math.floor(rand() * 1e6).toString(36).padStart(4, '0');
}

export function starterDraft(id) {
  return {
    templateId: id,
    title: '',
    note: '',
    body: 'I, {{patient_name}}, agree to {{procedure}} with {{doctor}} at {{clinic}} on {{date}}.',
    risks: [],
    linkedTreatments: [],
    active: false,
    version: 1,
    updatedAt: null,
  };
}

/* ── what the editor shows ────────────────────────────────────────────── */

// Only tokens the renderer actually substitutes are counted. A typo like
// {{patientname}} is not a variable — it would print literally on the signed
// form — so counting it would tell the clinic the opposite of the truth.
export function usedVars(draft) {
  const seen = [];
  const scan = (text) => {
    for (const m of String(text == null ? '' : text).matchAll(/\{\{(\w+)\}\}/g)) {
      if (PLACEHOLDERS.includes(m[1]) && !seen.includes(m[1])) seen.push(m[1]);
    }
  };
  scan(draft && draft.body);
  (draft && draft.risks ? draft.risks : []).forEach(scan);
  return seen;
}

export function countVars(draft) {
  return usedVars(draft).length;
}

// Tokens that look like variables but are not. Printed as a warning, because
// the consequence is a patient reading raw {{handlebars}} on a legal document.
export function unknownTokens(draft) {
  const bad = [];
  const scan = (text) => {
    for (const m of String(text == null ? '' : text).matchAll(/\{\{(\w+)\}\}/g)) {
      if (!PLACEHOLDERS.includes(m[1]) && !bad.includes(m[1])) bad.push(m[1]);
    }
  };
  scan(draft && draft.body);
  (draft && draft.risks ? draft.risks : []).forEach(scan);
  return bad;
}

export function riskyVars(draft) {
  return usedVars(draft)
    .map(varByKey)
    .filter((v) => v && v.risky)
    .map((v) => v.label);
}

/* ── dirty tracking ───────────────────────────────────────────────────── */
//
// Compared on the wire shape, not the draft, so that whitespace the server
// would strip anyway does not count as an unsaved change. Retyping a space
// and deleting it again should leave the form clean.

export function wireEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function isDirty(draft, saved) {
  if (!saved) return true;
  const active = draft.active;
  return !wireEqual(toWire(draft, { active }), toWire(toDraft(saved), { active }));
}

/* ── validation ───────────────────────────────────────────────────────── */

// `publishing` is the difference between the two buttons. A draft is allowed
// to be incomplete — that is what a draft is for — but anything a patient can
// be sent has to have words in it.
export function validateDraft(draft, { publishing = false } = {}) {
  const title = str(draft && draft.title);
  if (!title) return 'Give the form a name before saving it.';
  if (title.length > MAX_TITLE) return `A form name is at most ${MAX_TITLE} characters.`;

  const paras = bodyToParas(draft && draft.body);
  if (publishing && !paras.length) return 'Write the wording before publishing.';
  if (paras.some((p) => p.length > MAX_PARA_LEN)) {
    return 'One of the paragraphs is too long — split it in two.';
  }

  const risks = (draft && draft.risks ? draft.risks : []).map(str).filter(Boolean);
  if (risks.length > MAX_RISKS) return `A form can list at most ${MAX_RISKS} risks.`;
  if (risks.some((r) => r.length > MAX_RISK_LEN)) return 'One of the risks is too long.';

  if (publishing) {
    const bad = unknownTokens(draft);
    if (bad.length) {
      return `This form uses ${bad.map((b) => '{{' + b + '}}').join(', ')}, which is not a `
        + 'variable — it would print exactly like that on the signed form.';
    }
  }
  return '';
}

/* ── the list on the left ─────────────────────────────────────────────── */

export function relativeTime(iso, now = Date.now()) {
  if (!iso) return 'not saved yet';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return 'not saved yet';
  const mins = Math.round((now - t) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return mins + (mins === 1 ? ' minute ago' : ' minutes ago');
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return hrs + (hrs === 1 ? ' hour ago' : ' hours ago');
  const days = Math.round(hrs / 24);
  if (days < 7) return days + (days === 1 ? ' day ago' : ' days ago');
  const wks = Math.round(days / 7);
  return wks + (wks === 1 ? ' week ago' : ' weeks ago');
}

export function listRows(templates, { dirtyId = '', now = Date.now() } = {}) {
  return (Array.isArray(templates) ? templates : []).map((t) => {
    const d = toDraft(t);
    const n = countVars(d);
    const when = t.templateId === dirtyId ? 'unsaved changes' : relativeTime(t.updatedAt, now);
    return {
      id: t.templateId,
      title: str(t.title) || 'Untitled form',
      sub: n + (n === 1 ? ' variable · ' : ' variables · ') + when,
      active: t.active !== false,
      chip: t.active !== false ? 'Active' : 'Draft',
    };
  });
}

// Alphabetical, matching the order the server returns and the send sheet
// shows, so a form does not sit in a different place in each list.
export function sortTemplates(templates) {
  return [...(Array.isArray(templates) ? templates : [])]
    .sort((a, b) => str(a && a.title).localeCompare(str(b && b.title)));
}

/* ── inserting a variable at the cursor ───────────────────────────────── */
//
// Returns the new text AND where the caret should land, so the component can
// restore it. Without the caret position the cursor jumps to the end of the
// document on every insert, which §9.4 of the spec calls out specifically.

export function insertToken(text, selStart, selEnd, token) {
  const s = String(text == null ? '' : text);
  // No usable cursor means the textarea was never focused, so the only
  // sensible place is the end — prepending to someone's wording would be
  // worse than appending to it.
  const at = (n, fallback) => {
    const v = Number(n);
    return Number.isFinite(v) ? Math.max(0, Math.min(s.length, v)) : fallback;
  };
  const a = at(selStart, s.length);
  const b = Math.max(a, at(selEnd, a));
  return { text: s.slice(0, a) + token + s.slice(b), caret: a + token.length };
}
