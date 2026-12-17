"use strict";

let archivistStream;
let archivistChat;
let archivistSubmitting = false;
let archivistUploading = false;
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

function closeArchivistStream() {
  archivistStream?.close();
  archivistStream = null;
}

function clearArchivistView() {
  closeArchivistStream();
  archivistChat = undefined;
  archivistSubmitting = false;
  archivistUploading = false;
  byId("archivist-files").value = "";
  byId("archivist-history").replaceChildren();
  byId("archivist-question").value = "";
  renderArchivist(null);
}

function archivistUrl(id) {
  return "#archivist&" + new URLSearchParams({chat: id});
}

function archivistInline(target, text) {
  const inline = /\[([^\]\n]+)\]\((#session=[a-f0-9-]{36}&run=[a-f0-9-]{36}&line=[a-f0-9-]{36}&seek=1|#campaign-explorer&map=[a-z0-9-]{1,80})\)|`([^`\n]+)`|\*\*([^*\n]+)\*\*|__([^_\n]+)__|\*([^*\n]+)\*|(?<!\w)_([^_\n]+)_(?!\w)/g;
  let end = 0;
  for (const token of text.matchAll(inline)) {
    target.append(text.slice(end, token.index));
    const [, label, destination, code, bold, boldAlt, italic, italicAlt] = token;
    const node = document.createElement(destination ? "a" : code ? "code" : bold || boldAlt ? "strong" : "em");
    node.textContent = label ?? code ?? bold ?? boldAlt ?? italic ?? italicAlt;
    if (destination) {
      node.href = destination;
      openInNewTab(node);
    }
    target.append(node);
    end = token.index + token[0].length;
  }
  target.append(text.slice(end));
}

function archivistTableCells(line = "") {
  const cells = [];
  const row = line.trim();
  let cell = "";
  for (let i = 0; i < row.length; i++) {
    const character = row[i];
    if (character === "\\" && (row[i + 1] === "|" || row[i + 1] === "\\")) {
      cell += row[++i];
    } else if (character === "|") {
      cells.push(cell.trim());
      cell = "";
    } else {
      cell += character;
    }
  }
  if (!cells.length) return null;
  if (row.startsWith("|")) cells.shift();
  if (!row.endsWith("|") || cell) cells.push(cell.trim());
  return cells;
}

function archivistTable(lines, start) {
  const rules = archivistTableCells(lines[start + 1]);
  if (!rules?.length || !rules.every(rule => /^:?-+:?$/.test(rule))) return null;
  const labels = archivistTableCells(lines[start]);
  if (labels?.length !== rules.length) return null;

  const wrapper = document.createElement("div");
  wrapper.className = "archivist-table-scroll";
  const table = document.createElement("table");
  const header = table.createTHead().insertRow();
  const body = table.createTBody();
  function addRow(row, cells, isHeader = false) {
    rules.forEach((rule, column) => {
      const cell = document.createElement(isHeader ? "th" : "td");
      if (isHeader) cell.scope = "col";
      if (rule.endsWith(":")) cell.dataset.align = rule.startsWith(":") ? "center" : "right";
      archivistInline(cell, cells[column] ?? "");
      row.append(cell);
    });
  }
  addRow(header, labels, true);
  let next = start + 2;
  for (; next < lines.length; next++) {
    const line = lines[next];
    if (/^\s*(?:[>#]|```|[-+*]\s|\d+[.)]\s)/.test(line)) break;
    const cells = archivistTableCells(line);
    if (!cells) break;
    addRow(body.insertRow(), cells);
  }
  wrapper.append(table);
  return {wrapper, next};
}

function archivistMarkdown(target, text, allowQuotes = true) {
  const heading = /^(#{1,6})[ \t]+(.+)$/;
  const bullet = /^\s*(?:([-+*])|(\d+)[.)])[ \t]+(.+)$/;
  const quote = /^>[ \t]?/;
  const divider = /^(?:-{3,}|\*{3,}|_{3,})\s*$/;
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const append = (tag, value, parent = target) => {
    const node = document.createElement(tag);
    archivistInline(node, value);
    parent.append(node);
    return node;
  };
  let paragraph = [];
  function flush() {
    if (paragraph.length) append("p", paragraph.join("\n"));
    paragraph = [];
  }
  for (let i = 0; i < lines.length;) {
    const line = lines[i++];
    const title = line.match(heading);
    const item = line.match(bullet);
    if (!line.trim()) {
      flush();
    } else if (line.startsWith("```")) {
      flush();
      const body = [];
      while (i < lines.length && !/^```\s*$/.test(lines[i])) body.push(lines[i++]);
      if (i < lines.length) i++;
      const pre = document.createElement("pre");
      const code = document.createElement("code");
      code.textContent = body.join("\n");
      pre.append(code);
      target.append(pre);
    } else if (title) {
      flush();
      append("h" + Math.min(6, title[1].length + 2), title[2]);
    } else if (allowQuotes && quote.test(line)) {
      flush();
      const block = document.createElement("blockquote");
      const quoted = [line.replace(quote, "")];
      while (i < lines.length && quote.test(lines[i])) quoted.push(lines[i++].replace(quote, ""));
      archivistMarkdown(block, quoted.join("\n"), false);
      target.append(block);
    } else if (divider.test(line)) {
      flush();
      target.append(document.createElement("hr"));
    } else if (item) {
      flush();
      const ordered = Boolean(item[2]);
      const list = document.createElement(ordered ? "ol" : "ul");
      if (ordered) list.start = Number(item[2]);
      append("li", item[3], list);
      while (i < lines.length) {
        const next = lines[i].match(bullet);
        if (!next || Boolean(next[2]) !== ordered) break;
        append("li", next[3], list);
        i++;
      }
      target.append(list);
    } else {
      const table = line.includes("|") ? archivistTable(lines, i - 1) : null;
      if (table) {
        flush();
        target.append(table.wrapper);
        i = table.next;
      } else {
        paragraph.push(line);
      }
    }
  }
  flush();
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
    if (message.text && message.role === "assistant") {
      const content = document.createElement("div");
      content.className = "archivist-answer";
      archivistMarkdown(content, message.text);
      row.append(content);
    } else if (message.text) {
      const content = document.createElement("p");
      content.textContent = message.text;
      row.append(content);
    }
    for (const image of message.images || []) {
      const link = document.createElement("a");
      link.className = "archivist-image";
      link.href = `/api/archivist/${encodeURIComponent(chat.id)}/images/${encodeURIComponent(image.id)}`;
      openInNewTab(link);
      const preview = document.createElement("img");
      preview.src = link.href;
      preview.alt = "Generated image · open full size";
      preview.loading = "lazy";
      link.append(preview);
      row.append(link);
    }
    if (state.dmSanctum && message.draft && message.status === "completed") {
      const draftStatus = document.createElement("p");
      draftStatus.setAttribute("role", "status");
      const save = action(`Save ${message.draft.name} to DM Sanctum`, async () => {
        const draft = await post("/api/sanctum/drafts", {chat: chat.id, turn: index});
        draftStatus.textContent = `Saved ${draft.name} to DM Sanctum.`;
      });
      row.append(save, draftStatus);
    }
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
        if (message.status === "running" || message.status === "stopping") row.append(empty(activity.text));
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
  byId("archivist-delete").hidden = !chat || active;
  byId("archivist-stop").disabled = status === "stopping";
  const attachments = byId("archivist-attachments");
  attachments.replaceChildren(...(chat?.attachments || []).map(file => {
    const item = document.createElement("li");
    const link = document.createElement("a");
    link.href = `/api/archivist/${encodeURIComponent(chat.id)}/attachments/${encodeURIComponent(file.id)}`;
    link.textContent = file.name;
    link.download = file.name;
    item.append(link);
    return item;
  }));
  attachments.hidden = !attachments.children.length;
  byId("archivist-attach").disabled = active || archivistSubmitting || archivistUploading;
  byId("archivist-send").disabled = active || archivistSubmitting || archivistUploading;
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
  source.onerror = async () => {
    if (archivistStream !== source || source.readyState !== EventSource.CLOSED) return;
    try {
      const latest = await api(`/api/archivist/${encodeURIComponent(chat.id)}`);
      if (archivistStream !== source) return;
      renderArchivist(latest);
      if (!["running", "stopping"].includes(latest.messages.at(-1)?.status)) {
        closeArchivistStream();
        return;
      }
    } catch (error) {
      if (archivistStream !== source) return;
    }
    byId("archivist-status").textContent = "Live updates disconnected. Reopen this conversation to check its progress.";
  };
}

async function showArchivist(id) {
  closeArchivistStream();
  showView("archivist");
  const sequence = sessionSequence;
  archivistChat = id;
  archivistUploading = false;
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
const archivistFiles = byId("archivist-files");
byId("archivist-attach").addEventListener("click", () => archivistFiles.click());
archivistFiles.addEventListener("change", async () => {
  const files = [...archivistFiles.files];
  archivistFiles.value = "";
  if (!files.length || archivistUploading || archivistSubmitting) return;

  const sequence = sessionSequence;
  const send = byId("archivist-send");
  const attach = byId("archivist-attach");
  const status = byId("archivist-status");
  let id = archivistChat;
  let uploaded = 0;
  let problem;
  archivistUploading = true;
  send.disabled = attach.disabled = true;
  try {
    for (const file of files) {
      if (sequence !== sessionSequence) break;
      if (file.size === 0 || file.size > 10 * 1024 * 1024) {
        throw new Error(`${file.name} must be nonempty and at most 10 MB.`);
      }
      status.textContent = `Uploading ${file.name}…`;
      const headers = {"X-Archivist-Filename": encodeURIComponent(file.name)};
      if (id) headers["X-Archivist-Chat"] = id;
      const saved = await api("/api/archivist/attachments", {method: "POST", headers, body: file});
      id = saved.id;
      uploaded++;
    }
  } catch (error) {
    problem = error.message;
  } finally {
    if (sequence === sessionSequence) {
      archivistUploading = false;
      if (uploaded) {
        window.history.replaceState(null, "", archivistUrl(id));
        await showArchivist(id);
      } else {
        send.disabled = attach.disabled = false;
      }
      if (state.view === "archivist" && archivistChat === id && problem) status.textContent = problem;
    }
  }
});

byId("archivist-form").addEventListener("submit", async event => {
  event.preventDefault();
  if (archivistSubmitting || archivistUploading) return;
  const sequence = sessionSequence;
  const input = byId("archivist-question");
  archivistSubmitting = true;
  byId("archivist-send").disabled = true;
  try {
    const chat = await post("/api/archivist", {id: archivistChat, message: input.value});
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

byId("archivist-delete").addEventListener("click", async () => {
  if (!archivistChat || !window.confirm("Delete this conversation, its uploads, and its research workbench?")) return;
  const sequence = sessionSequence;
  const button = byId("archivist-delete");
  button.disabled = true;
  try {
    await post("/api/archivist/delete", {id: archivistChat});
    if (sequence === sessionSequence) {
      clearArchivistView();
      location.hash = "archivist";
    }
  } catch (error) {
    if (sequence === sessionSequence) byId("archivist-status").textContent = error.message;
  } finally {
    button.disabled = false;
  }
});
