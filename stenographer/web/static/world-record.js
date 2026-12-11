"use strict";

function recordDropdown(placeholder, records) {
  const select = worldNode("select");
  select.add(new Option(placeholder, ""));
  for (const entry of records) select.add(new Option(entry.name || entry.title, entry.id));
  return select;
}

function manualForm(container, title, submitLabel, perform) {
  const details = worldNode("details");
  details.append(worldNode("summary", title));
  const form = worldNode("form", "", "card");
  const button = worldNode("button", submitLabel, "primary");
  const message = worldNode("p", "", "muted");
  message.setAttribute("role", "alert");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    button.disabled = true;
    message.textContent = "";
    try {
      await perform();
    } catch (error) {
      message.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });
  details.append(form);
  container.append(details);
  return { form, finish: () => form.append(button, message) };
}

function manualField(parent, label, control, id) {
  const field = worldNode("div");
  const name = worldNode("label", label);
  control.id = id;
  name.htmlFor = id;
  field.append(name, control);
  parent.append(field);
  return field;
}

function manualWorldEntity(container, roster) {
  const kind = worldNode("select");
  for (const [value, label] of [["character", "Character"], ["item", "Item"], ["location", "Location"],
    ["faction", "Faction"], ["quest", "Quest"], ["mystery", "Mystery"], ["plot", "Story plot"]]) {
    kind.add(new Option(label, value));
  }
  const name = worldNode("input");
  name.required = true;
  name.maxLength = 160;
  const role = worldNode("select");
  role.add(new Option("Non-player character", "npc"));
  role.add(new Option("Player character", "pc"));
  const note = worldNode("textarea");
  note.maxLength = 4000;
  const debut = recordDropdown("Unspecified", roster.sessions);
  const { form, finish } = manualForm(container, "Add a World record", "Save record", async () => {
    const payload = { kind: kind.value, name: name.value, description: note.value.trim(), session_id: debut.value || null };
    if (kind.value === "character") payload.character_role = role.value;
    const saved = await post("/api/world/entities", payload);
    if (form.isConnected) location.hash = worldEntityRoute(saved.id);
  });
  manualField(form, "Record type", kind, "world-record-type");
  manualField(form, "Name", name, "world-record-name");
  const character = manualField(form, "Character role", role, "world-record-role");
  kind.addEventListener("change", () => { character.hidden = kind.value !== "character"; });
  manualField(form, "Description (optional)", note, "world-record-description");
  manualField(form, "First appearance (optional)", debut, "world-record-debut");
  finish();
}

function manualSource(form, roster, prefix, { position = false, fixedSession = null } = {}) {
  const session = recordDropdown("Select a session", roster.sessions);
  session.required = true;
  if (fixedSession) {
    session.value = fixedSession;
    session.disabled = true;
  }
  const fields = worldNode("div", "", "records");
  const sessionField = manualField(fields, "Narrative session", session, `${prefix}-session`);
  const lineNumber = worldNode("input");
  lineNumber.type = "number";
  lineNumber.min = 1;
  const lineField = manualField(fields, "Transcript line number", lineNumber, `${prefix}-line`);
  const excerpt = worldNode("p", "", "muted");
  fields.append(excerpt);
  const seconds = worldNode("input");
  seconds.type = "number";
  seconds.min = 0;
  seconds.step = ".001";
  seconds.value = "0";
  const timeField = position ? manualField(fields, "Session position in seconds", seconds, `${prefix}-time`) : null;
  const note = worldNode("textarea");
  note.maxLength = 1000;
  const manualNote = manualField(fields, "Source note", note, `${prefix}-note`);
  form.append(fields);
  let transcript = null;

  function refreshEvidence() {
    lineField.hidden = !transcript;
    lineNumber.disabled = !transcript || fields.hidden;
    const selected = Boolean(lineNumber.value);
    const line = transcript?.segments[Number(lineNumber.value) - 1];
    excerpt.textContent = line && selected ? `${timestamp(line.start_ms)} · ${line.text}` : "";
    if (timeField) timeField.hidden = selected;
    manualNote.hidden = selected;
    seconds.disabled = note.disabled = selected || fields.hidden;
    seconds.required = position && !selected;
    session.disabled = Boolean(fixedSession) || fields.hidden;
  }
  async function loadTranscript() {
    const chosen = session.value;
    transcript = null;
    lineNumber.value = "";
    refreshEvidence();
    if (!chosen || !roster.sessions.find((entry) => entry.id === chosen)?.source_available) return;
    try {
      const source = await api(`/api/sessions/${encodeURIComponent(chosen)}`);
      if (session.value !== chosen || !form.isConnected) return;
      transcript = source;
      lineNumber.max = source.segments.length;
      refreshEvidence();
    } catch (error) {
      if (session.value === chosen && form.isConnected) notice(error.message, true);
    }
  }
  session.addEventListener("change", loadTranscript);
  lineNumber.addEventListener("input", refreshEvidence);
  sessionField.hidden = Boolean(fixedSession);
  refreshEvidence();
  return {
    setVisible(visible) {
      fields.hidden = !visible;
      if (visible && fixedSession && !transcript) loadTranscript();
      else refreshEvidence();
    },
    value() {
      if (lineNumber.value) {
        const line = transcript?.segments[Number(lineNumber.value) - 1];
        if (!line || transcript.id !== session.value) throw new Error("Select a valid line from this saved transcript.");
        return {session_id: session.value, ...(position ? { at_ms: line.start_ms } : {}),
                evidence: [{ run_id: transcript.run_id, segment_id: line.id, segment_revision: line.revision || 0 }]};
      }
      if (!note.value.trim()) throw new Error("Cite a saved transcript line or write a source note.");
      return {session_id: session.value, ...(position ? { at_ms: Math.round(Number(seconds.value) * 1000) } : {}),
              evidence: [{ note: note.value }]};
    },
  };
}

function manualWorldEvent(container, roster) {
  const kind = worldNode("select");
  for (const value of ["occurrence", "acquisition", "transfer", "loss", "destruction"]) {
    kind.add(new Option(timelineKinds[value], value));
  }
  const title = worldNode("input");
  title.required = true;
  title.maxLength = 160;
  const item = recordDropdown("Select an item", roster.items);
  const giver = recordDropdown("None", roster.characters);
  const recipient = recordDropdown("None", roster.characters);
  const { form, finish } = manualForm(container, "Record an event", "Save event", async () => {
    const data = { ...source.value(), title: title.value, kind: kind.value };
    if (!item.disabled) data.item_id = item.value;
    if (!giver.disabled && giver.value) data.giver_id = giver.value;
    if (!recipient.disabled && recipient.value) data.recipient_id = recipient.value;
    await post("/api/world/events", data);
    if (form.isConnected) {
      const next = timelineRoute({ through: data.session_id });
      if (location.hash === next) {
        await openTimeline(new URLSearchParams(next.slice(1)));
        notice("Event recorded.");
      } else {
        location.hash = next;
      }
    }
  });
  manualField(form, "Event type", kind, "manual-event-kind");
  manualField(form, "Title", title, "manual-event-title");
  const ownership = [
    [item, manualField(form, "Item", item, "manual-event-item")],
    [giver, manualField(form, "Previous holder", giver, "manual-event-giver")],
    [recipient, manualField(form, "Recipient", recipient, "manual-event-recipient")],
  ];
  function ownershipInputs() {
    const needs = [
      kind.value !== "occurrence",
      ["transfer", "loss", "destruction"].includes(kind.value),
      ["acquisition", "transfer"].includes(kind.value),
    ];
    for (const [index, [select, field]] of ownership.entries()) {
      field.hidden = !needs[index];
      select.disabled = !needs[index];
    }
    item.required = needs[0];
    giver.required = needs[1] && kind.value !== "destruction";
    recipient.required = needs[2];
  }
  kind.addEventListener("change", ownershipInputs);
  ownershipInputs();
  const source = manualSource(form, roster, "manual-event", { position: true });
  finish();
}

function replacementEvidence(form, roster, key, existing) {
  const keep = worldNode("input");
  keep.type = "checkbox";
  keep.checked = existing.evidence.every(cite => !cite.needs_review);
  manualField(form, "Keep the current evidence", keep, key + "-existing-source");
  const source = manualSource(form, roster, key, { fixedSession: existing.session_id });
  source.setVisible(false);
  const update = () => source.setVisible(form.parentElement.open && !keep.checked);
  keep.addEventListener("change", update);
  form.parentElement.addEventListener("toggle", update);
  return () => keep.checked ? {
    evidence: existing.evidence.map(cite => cite.segment_id
      ? { run_id: cite.run_id, segment_id: cite.segment_id, segment_revision: cite.segment_revision }
      : { note: cite.excerpt }),
  } : source.value();
}

function manualWorldRelationship(container, roster, entity, existing = null) {
  const subject = existing ? roster.records.find(record => record.id === existing.subject_id) : entity;
  if (!subject) return;
  const types = Object.entries(roster.relationship_types).filter(([, rules]) => rules.subjects.includes(subject.kind));
  if (!types.length || (!existing && !roster.sessions.length)) return;
  const key = `world-relation-${existing?.id || "new"}`;
  const predicate = worldNode("select");
  for (const [name] of types) predicate.add(new Option(name.replaceAll("_", " "), name));
  if (existing) predicate.value = existing.predicate;
  const related = worldNode("select");
  related.required = true;
  function updateTargets() {
    const types = roster.relationship_types[predicate.value].objects;
    const chosen = related.value || existing?.object_id;
    related.replaceChildren(new Option("Select a record", ""));
    for (const record of roster.records) {
      if (record.id !== subject.id && types.includes(record.kind)) related.add(new Option(record.name, record.id));
    }
    if ([...related.options].some(option => option.value === chosen)) related.value = chosen;
  }
  predicate.addEventListener("change", updateTargets);
  updateTargets();
  const stateField = worldNode("select");
  for (const state of [...["confirmed", "rumor", "disputed"], ...(existing ? ["retracted"] : [])]) {
    stateField.add(new Option(state, state));
  }
  if (existing) stateField.value = existing.state;
  const reason = worldNode("textarea");
  reason.required = Boolean(existing);
  reason.maxLength = 1000;
  const { form, finish } = manualForm(container, existing ? "Correct relationship" : "Add a relationship",
    existing ? "Save correction" : "Save relationship", async () => {
      const shared = { subject_id: subject.id, object_id: related.value, predicate: predicate.value, state: stateField.value };
      if (reason.value.trim()) shared.reason = reason.value;
      const evidence = source();
      const endpoint = "/api/world/relationships" + (existing ? "/correct" : "");
      await post(endpoint, { ...shared, ...evidence, ...(existing ? { id: existing.id, revision: existing.revision } : {}) });
      if (form.isConnected) {
        await openWorld(entity.id);
        notice("Relationship saved.");
      }
    });
  form.append(worldNode("p", `From ${subject.name}`, "muted"));
  manualField(form, "Relationship", predicate, key + "-predicate");
  manualField(form, "Related record", related, key + "-target");
  manualField(form, "State", stateField, key + "-state");
  manualField(form, existing ? "Reason for correction" : "Reason (optional)", reason, key + "-reason");
  const source = existing ? replacementEvidence(form, roster, key, existing)
    : manualSource(form, roster, key).value;
  finish();
}

function manualWorldAlias(container, roster, entity) {
  const phrase = worldNode("input");
  phrase.required = true;
  phrase.maxLength = 160;
  const preferred = worldNode("input");
  preferred.required = true;
  preferred.maxLength = 160;
  preferred.value = entity.name;
  const session = recordDropdown("Campaign-wide", roster.sessions);
  const { form, finish } = manualForm(container, "Add a spelling or alias", "Save alias", async () => {
    await post("/api/world/aliases", {entity_id: entity.id, term: phrase.value, preferred: preferred.value,
                                     session_id: session.value || null});
    if (form.isConnected) {
      await openWorld(entity.id);
      notice("Alias saved.");
    }
  });
  manualField(form, "Observed phrase", phrase, "world-alias-observed");
  manualField(form, "Preferred spelling", preferred, "world-alias-preferred");
  manualField(form, "Source session (optional)", session, "world-alias-session");
  finish();
}
