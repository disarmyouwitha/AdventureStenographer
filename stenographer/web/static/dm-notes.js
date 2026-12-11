"use strict";

function renderDMNote(container, record) {
  const form = worldNode("form", "", "card");
  form.append(worldNode("h2", record.session_title));
  const editor = worldNode("textarea");
  editor.id = "dm-note-body";
  editor.maxLength = 10000;
  editor.value = record.latest.body;
  const label = worldNode("label", "Private session note");
  label.htmlFor = editor.id;
  const save = worldNode("button", "Save note", "primary");
  const message = worldNode("p", "", "muted");
  message.setAttribute("role", "alert");
  form.append(label, editor, save, message);
  if (record.latest.revision) {
    form.append(worldNode("p", `Revision ${record.latest.revision} · ${record.latest.actor}`, "muted"));
  }
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    save.disabled = true;
    try {
      await post("/api/dm-notes", { session_id: record.session_id, revision: record.latest.revision, body: editor.value });
      if (form.isConnected) {
        await openDMNotes(record.session_id);
        notice("Private note saved.");
      }
    } catch (error) {
      message.textContent = error.message;
    } finally {
      save.disabled = false;
    }
  });
  container.append(form);
  if (record.history.length) {
    const history = worldNode("div", "", "card");
    history.append(worldNode("h2", "Revision history"));
    for (const revision of record.history) {
      const detail = worldNode("details");
      detail.append(worldNode("summary", `Revision ${revision.revision} · ${revision.actor}`),
                    worldNode("p", revision.body, "private-note-revision"));
      history.append(detail);
    }
    container.append(history);
  }
}

async function openDMNotes(id) {
  showView("notes");
  notice();
  const sequence = sessionSequence;
  const container = byId("notes-content");
  container.replaceChildren();
  if (!state.sessions.length) {
    container.append(worldNode("p", "Save a session before adding private notes.", "muted"));
    return;
  }
  const select = worldNode("select");
  select.id = "dm-note-session";
  select.add(new Option("Choose a saved session", ""));
  for (const session of state.sessions) select.add(new Option(session.title, session.id));
  select.value = id || "";
  select.addEventListener("change", () => { location.hash = `#${new URLSearchParams({ notes: select.value })}`; });
  const label = worldNode("label", "Session");
  label.htmlFor = select.id;
  container.append(label, select);
  byId("notes-title").focus();
  if (!id) return;
  try {
    const note = await api(`/api/dm-notes/${encodeURIComponent(id)}`);
    if (sequence === sessionSequence) renderDMNote(container, note);
  } catch (error) {
    if (sequence === sessionSequence) notice(error.message, true);
  }
}
