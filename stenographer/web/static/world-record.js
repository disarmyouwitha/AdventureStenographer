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

function manualWorldEvent(container, roster) {
  const session = recordDropdown("Select a session", roster.sessions);
  session.required = true;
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
  const lineNumber = worldNode("input");
  lineNumber.type = "number";
  lineNumber.min = 1;
  const seconds = worldNode("input");
  seconds.type = "number";
  seconds.min = 0;
  seconds.step = ".001";
  seconds.value = "0";
  const note = worldNode("textarea");
  note.maxLength = 1000;
  const excerpt = worldNode("p", "", "muted");
  let transcript = null;

  const { form, finish } = manualForm(container, "Record an event", "Save event", async () => {
    const data = { session_id: session.value, title: title.value, kind: kind.value };
    if (!item.disabled) data.item_id = item.value;
    if (!giver.disabled && giver.value) data.giver_id = giver.value;
    if (!recipient.disabled && recipient.value) data.recipient_id = recipient.value;
    if (lineNumber.value) {
      const line = transcript?.segments[Number(lineNumber.value) - 1];
      if (!line || transcript.id !== session.value) throw new Error("Select a valid line from this saved transcript.");
      data.at_ms = line.start_ms;
      data.evidence = [{ run_id: transcript.run_id, segment_id: line.id, segment_revision: line.revision || 0 }];
    } else {
      if (!note.value.trim()) throw new Error("Cite a saved transcript line or write a source note.");
      data.at_ms = Math.round(Number(seconds.value) * 1000);
      data.evidence = [{ note: note.value }];
    }
    await post("/api/world/events", data);
    if (form.isConnected) {
      const next = timelineRoute({ through: session.value });
      if (location.hash === next) {
        await openTimeline(new URLSearchParams(next.slice(1)));
        notice("Event recorded.");
      } else {
        location.hash = next;
      }
    }
  });
  manualField(form, "Narrative session", session, "manual-event-session");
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

  const lineField = manualField(form, "Transcript line number", lineNumber, "manual-event-line");
  form.append(excerpt);
  const timeField = manualField(form, "Session position in seconds", seconds, "manual-event-time");
  const manualNote = manualField(form, "Source note", note, "manual-event-note");
  function refreshEvidence() {
    lineField.hidden = !transcript;
    lineNumber.disabled = !transcript;
    const selected = Boolean(lineNumber.value);
    const line = transcript?.segments[Number(lineNumber.value) - 1];
    excerpt.textContent = line && selected ? `${timestamp(line.start_ms)} · ${line.text}` : "";
    timeField.hidden = manualNote.hidden = selected;
    seconds.disabled = note.disabled = selected;
    seconds.required = !selected;
  }
  session.addEventListener("change", async () => {
    const chosen = session.value;
    transcript = null;
    lineNumber.value = "";
    refreshEvidence();
    if (!chosen || !roster.sessions.find((entry) => entry.id === chosen)?.source_available) return;
    try {
      const source = await api(`/api/sessions/${encodeURIComponent(chosen)}`);
      if (session.value !== chosen) return;
      transcript = source;
      lineNumber.max = source.segments.length;
      refreshEvidence();
    } catch (error) {
      if (session.value === chosen) notice(error.message, true);
    }
  });
  lineNumber.addEventListener("input", refreshEvidence);
  refreshEvidence();
  finish();
}
