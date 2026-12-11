"use strict";

const timelineKinds = {
  acquisition: "Acquisition", transfer: "Transfer", loss: "Loss", destruction: "Destruction", occurrence: "Other event",
};

function timelineRoute(filters, page = 0) {
  const params = new URLSearchParams({ timeline: "", page: String(page) });
  for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value);
  return `#${params}`;
}

function timelineControls(container, roster, filters) {
  const through = throughSelect(roster.sessions, filters.through);
  const related = worldNode("select");
  related.add(new Option("All characters and items", ""));
  for (const entity of [...roster.characters, ...roster.items]) {
    related.add(new Option(entity.name, entity.id));
  }
  related.value = filters.related || "";
  const kind = worldNode("select");
  kind.add(new Option("All event types", ""));
  for (const [value, label] of Object.entries(timelineKinds)) kind.add(new Option(label, value));
  kind.value = filters.kind || "";
  const form = worldNode("div", "", "card");
  for (const [name, label, input] of [["through", "View through session", through], ["related", "Related record", related],
    ["kind", "Event type", kind]]) {
    const field = worldNode("div");
    const caption = worldNode("label", label);
    input.id = `timeline-${name}`;
    caption.htmlFor = input.id;
    input.addEventListener("change", () => { location.hash = timelineRoute({ ...filters, [name]: input.value }); });
    field.append(caption, input);
    form.append(field);
  }
  container.append(form);
}

function renderTimeline(container, roster, timeline, filters, page) {
  if (!roster.campaign) {
    container.append(worldNode("p", "Set up a World campaign to record its timeline.", "muted"));
    return;
  }
  timelineControls(container, roster, filters);
  if (roster.sessions.length) manualWorldEvent(container, roster);
  const records = new Map([...roster.characters, ...roster.items].map(entity => [entity.id, entity]));
  if (!timeline.entries.length) container.append(worldNode("p", "No events match this view.", "muted"));
  for (const event of timeline.entries) {
    const card = worldNode("article", "", "card");
    card.append(worldNode("h2", event.title), worldNode("p",
      `${event.sequence}. ${event.session_title} · ${timestamp(event.at_ms)} · ${timelineKinds[event.kind]}`, "muted"));
    if (event.needs_review) card.append(worldNode("p", "Needs review", "notice"));
    const links = worldNode("div", "", "toolbar");
    const involved = new Set([event.item_id, event.giver_id, event.recipient_id]);
    for (const id of involved) {
      const record = records.get(id);
      if (record) links.append(worldHistoricalLink(record, event.session_id));
    }
    if (links.children.length) card.append(links);
    card.append(...event.evidence.map(worldEvidence));
    container.append(card);
  }
  if (page > 0 || timeline.has_more) {
    const pages = worldNode("nav", "", "toolbar");
    pages.setAttribute("aria-label", "Timeline pages");
    for (const [enabled, label, target] of [
      [page > 0, "Previous page", page - 1], [timeline.has_more, "Next page", page + 1],
    ]) {
      if (!enabled) continue;
      const link = worldNode("a", label);
      link.href = timelineRoute(filters, target);
      pages.append(link);
    }
    container.append(pages);
  }
}

async function openTimeline(params) {
  showView("timeline");
  notice();
  const sequence = sessionSequence;
  const container = byId("timeline-content");
  container.replaceChildren();
  const filters = {};
  const query = new URLSearchParams();
  for (const name of ["through", "related", "kind"]) {
    const value = params.get(name);
    if (value) {
      filters[name] = value;
      query.set(name, value);
    }
  }
  const raw = params.get("page") || "0";
  const page = /^[0-9]{1,5}$/.test(raw) ? Number(raw) : 0;
  query.set("page", String(page));
  try {
    const [roster, timeline] = await Promise.all([api("/api/world"), api(`/api/world/timeline?${query}`)]);
    if (sequence !== sessionSequence) return;
    renderTimeline(container, roster, timeline, filters, page);
    byId("timeline-title").focus();
  } catch (error) {
    if (sequence === sessionSequence) notice(error.message, true);
  }
}
