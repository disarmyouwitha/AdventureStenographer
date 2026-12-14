"use strict";

let archivistStream;
let archivistChat;
let archivistSubmitting = false;
const archivistTools = byId("archivist-tools");
try {
  archivistTools.checked = localStorage.getItem("archivist-show-tools") === "true";
} catch {
  // Storage can be unavailable in private or restricted browser sessions.
}
archivistTools.addEventListener("change", () => {
  for (const call of byId("archivist-transcript").querySelectorAll(".archivist-tool-call")) {
    call.hidden = !archivistTools.checked;
  }
  try {
    localStorage.setItem("archivist-show-tools", String(archivistTools.checked));
  } catch {
    // The toggle still works for this visit.
  }
});

byId("archivist-mode").addEventListener("change", event => {
  byId("archivist-mode-help").textContent = event.target.value === "agentic"
    ? "Checks original transcripts and session analyses for deeper answers."
    : "Searches the approved World for a quick answer.";
});

function closeArchivistStream() {
  archivistStream?.close();
  archivistStream = null;
}

function archivistUrl(id) {
  return "#archivist&" + new URLSearchParams({chat: id});
}

function archivistText(target, text) {
  const citations = /\[([^\]\n]+)\]\((#session=[a-f0-9-]{36}&run=[a-f0-9-]{36}&line=[a-f0-9-]{36}&seek=1)\)/g;
  let end = 0;
  for (const cite of text.matchAll(citations)) {
    target.append(text.slice(end, cite.index));
    const link = document.createElement("a");
    link.href = cite[2];
    link.textContent = cite[1];
    openInNewTab(link);
    target.append(link);
    end = cite.index + cite[0].length;
  }
  target.append(text.slice(end));
}

function renderArchivist(chat) {
  const transcript = byId("archivist-transcript");
  const atBottom = transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight < 80;
  const open = new Set([...transcript.querySelectorAll("details[open]")].map(row => row.dataset.detail));
  const messages = chat?.messages || [];
  const shown = messages.map((message, index) => {
    const row = document.createElement("article");
    row.className = "archivist-message";
    const speaker = document.createElement("h2");
    speaker.textContent = message.role === "user" ? "You" : "The Archivist";
    row.append(speaker);
    const content = document.createElement("p");
    if (message.role === "assistant") archivistText(content, message.text);
    else content.textContent = message.text;
    if (message.text) row.append(content);
    if (message.error) row.append(empty(message.error));
    if (message.status === "stopped") row.append(empty("Stopped"));
    function detail(key, label, body) {
      const disclosure = document.createElement("details");
      disclosure.dataset.detail = index + "-" + key;
      disclosure.open = open.has(disclosure.dataset.detail);
      const heading = document.createElement("summary");
      heading.textContent = label;
      disclosure.append(heading, body);
      row.append(disclosure);
      return disclosure;
    }
    if (message.summary) {
      const summary = document.createElement("p");
      summary.textContent = message.summary;
      detail("summary", "Reasoning summary", summary);
    }
    for (const [activityIndex, activity] of (message.activity || []).entries()) {
      if (activity.kind === "update") {
        row.append(empty(activity.text));
      } else {
        const output = document.createElement("pre");
        output.textContent = activity.command + (activity.output ? "\n\n" + activity.output : "");
        const result = Number.isInteger(activity.exit_code) ? ` · exit ${activity.exit_code}` : "";
        const call = detail(activity.id || activityIndex,
          activity.status === "running" ? "Research tool running" : "Research tool finished" + result, output);
        call.className = "archivist-tool-call";
        call.hidden = !archivistTools.checked;
      }
    }
    return row;
  });
  transcript.replaceChildren(...shown);
  if (atBottom) transcript.scrollTop = transcript.scrollHeight;
  const status = messages.at(-1)?.status;
  const active = status === "running" || status === "stopping";
  byId("archivist-stop").hidden = !active;
  byId("archivist-stop").disabled = status === "stopping";
  byId("archivist-send").disabled = active || archivistSubmitting;
  byId("archivist-status").textContent = status === "stopping" ? "Stopping…" : active ? "Researching…" : "";
}

function watchArchivist(chat) {
  closeArchivistStream();
  const source = new EventSource(`/api/archivist/${encodeURIComponent(chat.id)}/events`);
  archivistStream = source;
  source.onmessage = event => {
    if (archivistStream !== source) return;
    const update = JSON.parse(event.data);
    renderArchivist(update);
    if (!["running", "stopping"].includes(update.messages.at(-1)?.status)) closeArchivistStream();
  };
  source.onerror = () => {
    if (archivistStream === source && source.readyState === EventSource.CLOSED) {
      byId("archivist-status").textContent = "Live connection closed. Reopen the conversation to refresh.";
    }
  };
}

async function showArchivist(id) {
  closeArchivistStream();
  showView("archivist");
  const sequence = sessionSequence;
  archivistChat = id;
  renderArchivist(null);
  const history = byId("archivist-history");
  history.replaceChildren();
  try {
    const { conversations } = await api("/api/archivist");
    if (sequence !== sessionSequence) return;
    for (const session of conversations) {
      const link = document.createElement("a");
      link.href = archivistUrl(session.id);
      link.textContent = session.title;
      if (session.id === id) link.setAttribute("aria-current", "page");
      history.append(link);
    }
    if (!id) return;
    const chat = await api(`/api/archivist/${encodeURIComponent(id)}`);
    if (sequence !== sessionSequence) return;
    renderArchivist(chat);
    if (["running", "stopping"].includes(chat.messages.at(-1)?.status)) watchArchivist(chat);
  } catch (error) {
    if (sequence === sessionSequence) byId("archivist-status").textContent = error.message;
  }
}

byId("archivist-new").addEventListener("click", () => {
  byId("archivist-question").value = "";
  location.hash = "archivist";
  byId("archivist-question").focus();
});
byId("archivist-form").addEventListener("submit", async event => {
  event.preventDefault();
  if (archivistSubmitting) return;
  const sequence = sessionSequence;
  const input = byId("archivist-question");
  archivistSubmitting = true;
  byId("archivist-send").disabled = true;
  try {
    const chat = await post("/api/archivist", {id: archivistChat, message: input.value, mode: byId("archivist-mode").value});
    archivistSubmitting = false;
    if (sequence !== sessionSequence) return;
    input.value = "";
    const route = archivistUrl(chat.id);
    if (location.hash === route) await showArchivist(chat.id);
    else location.hash = route;
  } catch (error) {
    if (sequence === sessionSequence) {
      byId("archivist-status").textContent = error.message;
      byId("archivist-send").disabled = false;
    }
  } finally {
    archivistSubmitting = false;
  }
});
byId("archivist-stop").addEventListener("click", async () => {
  const sequence = sessionSequence;
  try {
    await post("/api/archivist/stop", {id: archivistChat});
  } catch (error) {
    if (sequence === sessionSequence) byId("archivist-status").textContent = error.message;
  }
});
