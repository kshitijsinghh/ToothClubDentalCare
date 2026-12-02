// The Consents tab: where a clinic writes the forms its patients sign.
//
// Two things make this different from the other three tabs.
//
// There is no autosave. Everywhere else a change is a preference and saving it
// immediately is a kindness; here a change is a legal document, and half a
// sentence must not become live because someone was called away. Nothing
// leaves this tab until Save as draft or Publish is pressed.
//
// And a published form is only ever a template for FUTURE consents. Every
// consent already sent carries its own frozen copy of the wording, so editing
// or deleting here cannot reach back into something a patient has signed.

import { useState, useRef, useEffect, useMemo } from 'react';
import { renderTemplate } from '../consents/consentModel';
import {
  VARS, toDraft, toWire, starterDraft, newTemplateId, unknownTokens,
  riskyVars, isDirty, validateDraft, listRows, sortTemplates, insertToken,
} from './consentEditor';
import {
  cardStyle, headingStyle, inputStyle, labelStyle, primaryBtn, ghostBtn,
  INK, TEAL, MUTED, FAINT, LINE, HAIR, useIsMobile,
} from './ui';

const SAMPLE = {
  patient_name: 'Ritika Sharma',
  doctor: 'Dr. Surmayee Jain',
  clinic: 'Surmayee Dental Studio',
  procedure: 'Root canal treatment on tooth 36',
  date: '12 November 2026',
  age: '31',
  gender: 'Female',
};

function StatusBadge({ active }) {
  const tone = active
    ? { border: '#a9ddc6', bg: '#e3f5ec', ink: '#116b4c', text: 'Active' }
    : { border: '#edd4ae', bg: '#fdf1e3', ink: '#8a5b2a', text: 'Draft' };
  return (
    <span style={{
      flexShrink: 0, padding: '6px 11px', borderRadius: 100, fontWeight: 700,
      fontSize: 11.5, border: '1px solid ' + tone.border, background: tone.bg, color: tone.ink,
    }}>{tone.text}</span>
  );
}

function Segmented({ mode, onMode }) {
  const btn = (on) => ({
    padding: '7px 14px', borderRadius: 8, border: 0, fontWeight: 700, fontSize: 13,
    cursor: 'pointer', minHeight: 36,
    background: on ? '#fff' : 'transparent',
    color: on ? INK : MUTED,
    boxShadow: on ? '0 1px 2px rgba(14,59,57,.2)' : 'none',
  });
  return (
    <span style={{ display: 'flex', background: '#eef4f3', borderRadius: 10, padding: 3, gap: 3, flexShrink: 0 }}>
      <button type="button" aria-pressed={mode === 'edit'} style={btn(mode === 'edit')}
        onClick={() => onMode('edit')}>Edit</button>
      <button type="button" aria-pressed={mode === 'preview'} style={btn(mode === 'preview')}
        onClick={() => onMode('preview')}>Preview</button>
    </span>
  );
}

export default function ConsentsTab({ templates, onSave, onDelete, onToast, onDirty }) {
  const sorted = useMemo(() => sortTemplates(templates), [templates]);

  const [selectedId, setSelectedId] = useState('');
  const [draft, setDraft] = useState(null);
  const [saved, setSaved] = useState(null);     // the template as the server last returned it
  const [mode, setMode] = useState('edit');
  const [sample, setSample] = useState(SAMPLE);
  const [highlight, setHighlight] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [confirmDel, setConfirmDel] = useState(false);

  const bodyRef = useRef(null);
  const caretRef = useRef(null);
  const isMobile = useIsMobile(860);

  // Templates arrive after the first render, so the opening selection has to
  // wait for them. This runs once: as soon as anything is selected the guard
  // closes, and every later selection goes through open() instead.
  useEffect(() => {
    if (selectedId || !sorted.length) return;
    open(sorted[0]);
  }, [sorted, selectedId]);

  // Put the caret back where it was after inserting a variable. Without this
  // the cursor lands at the end of the body on every chip press, which is the
  // behaviour the spec calls out by name.
  const bodyText = draft && draft.body;
  useEffect(() => {
    if (caretRef.current == null || !bodyRef.current) return;
    const pos = caretRef.current;
    caretRef.current = null;
    bodyRef.current.focus();
    try { bodyRef.current.setSelectionRange(pos, pos); } catch { /* not focusable yet */ }
  }, [bodyText]);

  const dirty = !!draft && isDirty(draft, saved);
  useEffect(() => { if (onDirty) onDirty(dirty); }, [dirty, onDirty]);

  const rows = useMemo(
    () => listRows(sorted, { dirtyId: dirty ? selectedId : '' }),
    [sorted, dirty, selectedId],
  );

  function patch(p) { setDraft((d) => ({ ...d, ...p })); setErr(''); }

  // Everything needed to show one template in the editor, in one place, so
  // the draft and the saved copy it is compared against can never be set
  // from different templates.
  function open(t) {
    setSelectedId(t.templateId);
    setDraft(toDraft(t));
    setSaved(t);
    setErr('');
    setConfirmDel(false);
    setMode('edit');
  }

  function select(id) {
    if (id === selectedId) return;
    if (dirty && !window.confirm('This form has unsaved changes. Leave them behind?')) return;
    const t = sorted.find((x) => x.templateId === id);
    if (t) open(t);
  }

  function create() {
    if (dirty && !window.confirm('This form has unsaved changes. Leave them behind?')) return;
    const d = starterDraft(newTemplateId());
    setDraft(d);
    setSaved(null);            // nothing on the server yet, so everything is unsaved
    setSelectedId(d.templateId);
    setMode('edit');
    setErr('');
    onToast('New form started — publish it when the wording is ready');
  }

  function insertVar(token) {
    const el = bodyRef.current;
    const at = el ? el.selectionStart : (draft.body || '').length;
    const to = el ? el.selectionEnd : at;
    const r = insertToken(draft.body, at, to, token);
    caretRef.current = r.caret;
    patch({ body: r.text });
  }

  async function save(active) {
    const message = validateDraft(draft, { publishing: active });
    if (message) { setErr(message); return; }
    setBusy(true);
    try {
      const wasActive = saved && saved.active !== false;
      const row = await onSave(toWire(draft, { active }));
      const next = row || { ...toWire(draft, { active }), updatedAt: new Date().toISOString() };
      setSaved(next);
      setDraft(toDraft(next));
      setErr('');
      onToast(active
        ? (wasActive ? 'Changes published' : `“${draft.title.trim()}” published — staff can send it from any visit`)
        : (wasActive ? 'Saved as a draft — taken out of the send sheet' : 'Saved as a draft'));
    } catch (e) {
      setErr(String((e && e.message) || 'Could not save that form.'));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    try {
      const title = draft.title.trim() || 'form';
      // A template that was never saved exists only in this browser.
      if (saved) await onDelete(draft.templateId);
      setConfirmDel(false);
      setSelectedId('');
      setDraft(null);
      setSaved(null);
      onToast(`Deleted “${title}”`);
    } catch (e) {
      setErr(String((e && e.message) || 'Could not delete that form.'));
    } finally {
      setBusy(false);
    }
  }

  /* ── left: the list ────────────────────────────────────────────────── */
  const list = (
    <aside style={cardStyle}>
      <div style={{
        padding: '12px 16px', borderBottom: '1px solid ' + HAIR,
        display: 'flex', alignItems: 'center', gap: 8,
      }}>
        <h3 style={{ ...headingStyle, flex: 1, minWidth: 0 }}>Consent forms</h3>
        <button type="button" onClick={create}
          style={{ ...primaryBtn, padding: '7px 12px', fontSize: 12.5, minHeight: 36 }}>
          ＋ New
        </button>
      </div>

      <div>
        {rows.map((r) => {
          const on = r.id === selectedId;
          return (
            <button key={r.id} type="button" onClick={() => select(r.id)} aria-current={on}
              style={{
                width: '100%', border: 0, borderTop: '1px solid ' + HAIR, padding: '11px 16px',
                display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', textAlign: 'left',
                background: on ? '#e6f4f2' : '#fff',
                borderLeft: '3px solid ' + (on ? TEAL : 'transparent'), minHeight: 44,
              }}>
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{
                  display: 'block', fontWeight: 700, fontSize: 14, color: INK,
                  whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                }}>{r.title}</span>
                <span style={{
                  display: 'block', fontSize: 12, color: MUTED,
                  whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                }}>{r.sub}</span>
              </span>
              <span style={{
                flexShrink: 0, padding: '3px 9px', borderRadius: 100, fontSize: 11, fontWeight: 700,
                background: r.active ? '#e3f5ec' : '#fdf1e3',
                color: r.active ? '#116b4c' : '#8a5b2a',
              }}>{r.chip}</span>
            </button>
          );
        })}
      </div>

      <p style={{
        padding: '11px 16px', fontSize: 12, color: MUTED, borderTop: '1px solid ' + HAIR,
        background: '#fbfdfd', textWrap: 'pretty',
      }}>
        Draft forms stay out of the send sheet until you publish them. Editing a form never
        changes consents patients have already signed.
      </p>
    </aside>
  );

  /* ── right: nothing selected ───────────────────────────────────────── */
  if (!draft) {
    return (
      <div style={{ display: 'grid', gap: 16, alignItems: 'start', gridTemplateColumns: isMobile ? '1fr' : 'minmax(240px,280px) minmax(0,1fr)' }}>
        {list}
        <div style={{
          background: '#fff', border: '1px dashed #cfe3df', borderRadius: 16,
          padding: '46px 24px', textAlign: 'center',
        }}>
          <h3 style={headingStyle}>No consent form selected</h3>
          <p style={{ fontSize: 14, color: MUTED, marginTop: 4, textWrap: 'pretty' }}>
            Write one here and it becomes available in the send sheet on every visit.
          </p>
          <button type="button" onClick={create} style={{ ...primaryBtn, marginTop: 14 }}>
            ＋ New consent form
          </button>
        </div>
      </div>
    );
  }

  const unknown = unknownTokens(draft);
  const risky = riskyVars(draft);
  const rendered = renderTemplate(toWire(draft, { active: draft.active }), sample);

  const ctas = (
    <div style={{
      padding: '13px 18px', borderTop: '1px solid ' + HAIR, background: '#fbfdfd',
      display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap',
    }}>
      {confirmDel ? (
        <span style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={{ fontSize: 12.5, color: '#8a2c1b', fontWeight: 600 }}>
            Delete this form? Consents already sent keep their wording.
          </span>
          <button type="button" onClick={remove} disabled={busy}
            style={{ ...ghostBtn, borderColor: '#e6b9b1', color: '#b3261e', minHeight: 36 }}>
            {busy ? 'Deleting…' : 'Yes, delete'}
          </button>
          <button type="button" onClick={() => setConfirmDel(false)}
            style={{ border: 0, background: 'none', color: MUTED, fontWeight: 700, fontSize: 12.5, cursor: 'pointer' }}>
            Keep it
          </button>
        </span>
      ) : (
        <button type="button" onClick={() => setConfirmDel(true)}
          style={{ border: 0, background: 'none', color: '#b3261e', fontWeight: 700, fontSize: 12.5, cursor: 'pointer', padding: 0, minHeight: 36 }}>
          Delete form
        </button>
      )}

      <span style={{ marginLeft: 'auto', display: 'flex', gap: 9, alignItems: 'center', flexWrap: 'wrap' }}>
        {dirty && (
          <span style={{
            padding: '4px 10px', borderRadius: 100, background: '#fdf1e3',
            color: '#8a5b2a', fontSize: 11.5, fontWeight: 700,
          }}>Unsaved changes</span>
        )}
        <button type="button" onClick={() => save(false)} disabled={busy}
          title="Keeps it out of the send sheet until you publish" style={ghostBtn}>
          Save as draft
        </button>
        <button type="button" onClick={() => save(true)} disabled={busy}
          title="Makes this wording live for new visits" style={primaryBtn}>
          {busy ? 'Saving…' : (saved && saved.active !== false ? 'Publish changes' : 'Publish')}
        </button>
      </span>
    </div>
  );

  /* ── right: the editor ─────────────────────────────────────────────── */
  const editor = (
    <section style={{ ...cardStyle, minWidth: 0 }}>
      <div style={{
        padding: '12px 18px', borderBottom: '1px solid ' + HAIR,
        display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap',
      }}>
        <input
          value={draft.title}
          onChange={(e) => patch({ title: e.target.value })}
          aria-label="Form name"
          placeholder="Name this form…"
          maxLength={120}
          style={{
            ...inputStyle, flex: '1 1 200px', minWidth: 0, fontSize: 15.5,
            fontWeight: 700, fontFamily: "'Bricolage Grotesque'",
          }}
        />
        <StatusBadge active={draft.active} />
        <Segmented mode={mode} onMode={setMode} />
      </div>

      {mode === 'edit' ? (
        <>
          <div style={{
            padding: '10px 14px', borderBottom: '1px solid ' + HAIR,
            display: 'flex', gap: 7, alignItems: 'center', flexWrap: 'wrap',
          }}>
            <span style={{
              fontSize: 11, fontWeight: 700, letterSpacing: '.06em',
              textTransform: 'uppercase', color: TEAL,
            }}>Insert variable</span>
            {VARS.map((v) => (
              <button key={v.key} type="button" onClick={() => insertVar(v.token)}
                title={`Insert ${v.token} where the cursor is`}
                style={{
                  padding: '6px 11px', borderRadius: 100, border: '1px dashed #94cfc4',
                  background: '#edf8f6', color: '#0a5f58', fontWeight: 600, fontSize: 12,
                  cursor: 'pointer', whiteSpace: 'nowrap', minHeight: 32,
                }}>{v.label}</button>
            ))}
          </div>

          <div style={{ padding: '14px 18px 0' }}>
            <label style={labelStyle} htmlFor="consentBody">The wording</label>
            <textarea
              id="consentBody"
              ref={bodyRef}
              value={draft.body}
              onChange={(e) => patch({ body: e.target.value })}
              placeholder="Start writing the consent wording…"
              style={{
                ...inputStyle, height: isMobile ? 260 : 340, resize: 'vertical',
                lineHeight: 1.7, fontSize: 14.5, background: '#fff',
              }}
            />
            <p style={{ fontSize: 12, color: MUTED, marginTop: 8, textWrap: 'pretty' }}>
              Leave a blank line between paragraphs. Variables fill in from the visit when the
              form is sent — press a chip above to drop one in at the cursor.
            </p>
          </div>

          <div style={{ padding: '14px 18px 0' }}>
            <label style={labelStyle}>Risks shown in their own box</label>
            {draft.risks.map((r, i) => (
              <div key={i} style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
                <input
                  value={r}
                  onChange={(e) => patch({
                    risks: draft.risks.map((x, j) => (j === i ? e.target.value : x)),
                  })}
                  placeholder="e.g. Swelling for a few days"
                  style={{ ...inputStyle, background: '#fff' }}
                />
                <button type="button" aria-label="Remove this risk"
                  onClick={() => patch({ risks: draft.risks.filter((_, j) => j !== i) })}
                  style={{ ...ghostBtn, flexShrink: 0, padding: '0 12px', color: '#b3261e' }}>✕</button>
              </div>
            ))}
            <button type="button" onClick={() => patch({ risks: draft.risks.concat('') })}
              style={{ ...ghostBtn, minHeight: 36 }}>＋ Add a risk</button>
          </div>

          <div style={{ padding: '14px 18px 0' }}>
            <label style={labelStyle} htmlFor="consentNote">Short note for staff</label>
            <input
              id="consentNote"
              value={draft.note}
              onChange={(e) => patch({ note: e.target.value })}
              placeholder="e.g. Extractions and wisdom teeth"
              maxLength={240}
              style={{ ...inputStyle, background: '#fff' }}
            />
            <p style={{ fontSize: 12, color: MUTED, marginTop: 6 }}>
              Shown under the form name in the send sheet. Patients never see it.
            </p>
          </div>

          <div style={{ padding: '14px 18px 4px' }}>
            <label style={labelStyle} htmlFor="consentLinked">Suggest for these treatments</label>
            <input
              id="consentLinked"
              value={draft.linkedTreatments.join(', ')}
              onChange={(e) => patch({ linkedTreatments: e.target.value.split(',').map((x) => x.trim()) })}
              placeholder="Extraction, Wisdom Tooth Removal"
              style={{ ...inputStyle, background: '#fff' }}
            />
            <p style={{ fontSize: 12, color: MUTED, marginTop: 6, textWrap: 'pretty' }}>
              Separate with commas. When one of these is recorded on a visit, the doctor is
              offered this form.
            </p>
          </div>

          {(unknown.length > 0 || risky.length > 0 || err) && (
            <div style={{ padding: '12px 18px 0' }}>
              {!!err && (
                <p style={{ fontSize: 13, color: '#b3261e', fontWeight: 600, textWrap: 'pretty' }}>{err}</p>
              )}
              {unknown.length > 0 && (
                <p style={{ fontSize: 12.5, color: '#8a5b2a', marginTop: err ? 8 : 0, textWrap: 'pretty' }}>
                  <strong>{unknown.map((u) => `{{${u}}}`).join(', ')}</strong> is not a variable.
                  It will print exactly like that on the signed form.
                </p>
              )}
              {risky.length > 0 && (
                <p style={{ fontSize: 12.5, color: '#8a5b2a', marginTop: 8, textWrap: 'pretty' }}>
                  This form uses <strong>{risky.join(' and ')}</strong>. Those are blank on most
                  patient records, and the send sheet will not let staff send a form with a blank
                  in it.
                </p>
              )}
            </div>
          )}

          {ctas}
        </>
      ) : (
        <>
          <div style={{
            padding: '11px 18px', borderBottom: '1px solid ' + HAIR, background: '#fbfdfd',
            display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end',
          }}>
            {VARS.map((v) => (
              <span key={v.key} style={{ flex: '1 1 140px', minWidth: 0 }}>
                <label htmlFor={'s_' + v.key} style={{ ...labelStyle, fontSize: 11, color: MUTED }}>
                  {v.label}
                </label>
                <input id={'s_' + v.key} value={sample[v.key] || ''}
                  onChange={(e) => setSample({ ...sample, [v.key]: e.target.value })}
                  style={{ ...inputStyle, padding: '7px 10px', fontSize: 13, background: '#fff' }} />
              </span>
            ))}
            <button type="button" aria-pressed={highlight} onClick={() => setHighlight((h) => !h)}
              style={{
                flexShrink: 0, padding: '8px 13px', borderRadius: 9, fontWeight: 700,
                fontSize: 12.5, cursor: 'pointer', minHeight: 38,
                border: '1px solid ' + (highlight ? '#94cfc4' : '#d6e7e3'),
                background: highlight ? '#edf8f6' : '#fff',
                color: highlight ? '#0a5f58' : '#4a6864',
              }}>
              {highlight ? 'Highlights on' : 'Highlights off'}
            </button>
          </div>

          <div style={{ padding: '22px 18px 26px', background: '#e8f0ef' }}>
            <div style={{
              maxWidth: 560, margin: '0 auto', background: '#fff', border: '1px solid ' + LINE,
              borderRadius: 16, boxShadow: '0 20px 48px -30px rgba(14,59,57,.65)', overflow: 'hidden',
            }}>
              <div style={{ padding: '13px 20px', background: INK, color: '#fff' }}>
                <span style={{
                  display: 'block', fontWeight: 700, fontSize: 14, whiteSpace: 'nowrap',
                  overflow: 'hidden', textOverflow: 'ellipsis',
                }}>{sample.clinic || 'Your clinic'}</span>
                <span style={{ display: 'block', fontSize: 11.5, color: '#a9cdc7' }}>
                  Consent form · please read and sign
                </span>
              </div>

              <div style={{ padding: '16px 20px 4px', fontSize: 14.5, lineHeight: 1.7, color: '#33534f' }}>
                <p style={{ ...headingStyle, fontSize: 17, marginBottom: 2 }}>
                  {rendered.title || 'Untitled form'}
                </p>
                {rendered.paras.map((p, i) => (
                  <p key={i} style={{ margin: '9px 0 0', textWrap: 'pretty' }}>
                    {p.segs.map((s, j) => (s.filled && highlight
                      ? <span key={j} style={{
                        borderRadius: 4, background: '#dff0ec', boxShadow: '0 0 0 2px #dff0ec',
                        color: '#0a5f58', fontWeight: 600,
                      }}>{s.text}</span>
                      : <span key={j}>{s.text}</span>))}
                  </p>
                ))}
                {rendered.risks.length > 0 && (
                  <div style={{
                    marginTop: 12, border: '1px solid #f1dca6', background: '#fff8e6',
                    borderRadius: 10, padding: '10px 13px',
                  }}>
                    <p style={{ fontWeight: 700, fontSize: 13, color: '#6b4b06' }}>Possible risks</p>
                    {rendered.risks.map((r, i) => (
                      <p key={i} style={{ margin: '4px 0 0', fontSize: 13.5, color: '#6b4b06' }}>• {r}</p>
                    ))}
                  </div>
                )}
              </div>

              <div style={{ margin: '16px 20px 0', padding: '14px 0 16px', borderTop: '1px solid ' + HAIR }}>
                <span style={{ display: 'flex', gap: 9, alignItems: 'flex-start' }}>
                  <span style={{
                    width: 20, height: 20, borderRadius: 5, border: '1.5px solid #b5c8c4',
                    background: '#fff', flexShrink: 0, marginTop: 1,
                  }} />
                  <span style={{ fontSize: 13.5 }}>
                    I have read this form, my questions were answered, and I agree to the
                    treatment described above.
                  </span>
                </span>
                <span style={{
                  display: 'block', marginTop: 13, fontSize: 11, fontWeight: 700,
                  letterSpacing: '.06em', textTransform: 'uppercase', color: MUTED,
                }}>Signature</span>
                <span style={{
                  display: 'flex', alignItems: 'flex-end', justifyContent: 'center', height: 74,
                  marginTop: 6, border: '1.5px dashed #cfe3df', borderRadius: 12,
                  background: '#fff', color: FAINT, fontSize: 12.5, paddingBottom: 10,
                }}>Sign here with your finger</span>
              </div>
            </div>

            <p style={{ textAlign: 'center', fontSize: 12.5, color: MUTED, marginTop: 13, textWrap: 'pretty' }}>
              This is what {sample.patient_name || 'the patient'} sees after tapping the WhatsApp
              link. Variables are filled from the visit — here they use the sample values above.
            </p>
          </div>

          {!!err && (
            <p style={{ padding: '12px 18px 0', fontSize: 13, color: '#b3261e', fontWeight: 600 }}>{err}</p>
          )}
          {ctas}
        </>
      )}
    </section>
  );

  return (
    <div style={{
      display: 'grid', gap: 16, alignItems: 'start',
      gridTemplateColumns: isMobile ? 'minmax(0,1fr)' : 'minmax(240px,280px) minmax(0,1fr)',
    }}>
      {list}
      {editor}
    </div>
  );
}

