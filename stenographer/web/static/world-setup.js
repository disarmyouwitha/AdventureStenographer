"use strict";

function setupInput(name) {
  const field = worldNode("input");
  field.name = name;
  field.required = true;
  return field;
}

function setupSelect(name, options) {
  const select = worldNode("select");
  select.name = name;
  for (const [label, value] of options) select.add(new Option(label, value));
  return select;
}

function setupForm(title, action, fields, toData) {
  const form = worldNode("form", "", "card");
  form.append(worldNode("h2", title));
  for (const [label, field] of fields) {
    const wrapper = worldNode("div");
    const caption = worldNode("label", label);
    field.id = `world-setup-${field.name}`;
    caption.htmlFor = field.id;
    wrapper.append(caption, field);
    form.append(wrapper);
  }
  const button = worldNode("button", action, "primary");
  const message = worldNode("p", "", "muted");
  message.setAttribute("role", "alert");
  form.append(button, message);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    button.disabled = true;
    try {
      await post("/api/world/setup", toData(new FormData(form)));
      if (state.view === "world-setup") {
        await openWorldSetup();
        notice("World setup saved.");
      }
    } catch (error) {
      message.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });
  return form;
}

function renderWorldSetup(container, setup) {
  const back = worldNode("a", "Back to World");
  back.href = "#world";
  container.append(back);
  if (!setup.campaign) {
    const name = setupInput("campaign-title");
    name.maxLength = 160;
    container.append(setupForm("Start a world campaign", "Create campaign", [["Campaign name", name]], (data) => ({
      operation: "campaign", title: data.get(name.name),
    })));
    return;
  }

  const sessions = worldNode("div", "", "card");
  const registered = setup.registered.map((session) => {
    const title = `${session.sequence}. ${session.title}`;
    if (!session.source_available) return worldNode("span", `${title} (transcript unavailable)`);
    const link = worldNode("a", title);
    link.href = `#session=${encodeURIComponent(session.id)}`;
    return link;
  });
  worldList(sessions, "Narrative session order", registered, "No saved transcripts are registered in World yet.");
  container.append(sessions);
  if (setup.unregistered.length) {
    const select = setupSelect("session", setup.unregistered.map(({ id, title }) => [title, id]));
    const sequence = setupInput("sequence");
    sequence.type = "number";
    sequence.min = 0;
    sequence.max = 2147483647;
    const next = (setup.registered.at(-1)?.sequence ?? 0) + 1;
    if (next <= Number(sequence.max)) sequence.value = next;
    container.append(setupForm("Register a saved transcript", "Register session", [
      ["Saved transcript", select], ["Narrative position", sequence],
    ], (data) => ({ operation: "session", session_id: data.get(select.name), sequence: Number(data.get(sequence.name)) })));
  }

  const player = setupInput("player-name");
  player.maxLength = 160;
  container.append(setupForm("Create a player identity", "Add player", [["Player name", player]], (data) => ({
    operation: "player", name: data.get(player.name),
  })));
  if (!setup.characters.length) return;

  const character = setupSelect("workshop-character", setup.characters.map(({ id, name }) => [name, id]));
  const role = setupSelect("character-role", [["Player character", "pc"], ["Non-player character", "npc"]]);
  const portrayedBy = setupSelect("portrayed-by", [["Unassigned", ""], ...setup.players.map(({ id, name }) => [name, id])]);
  role.addEventListener("change", () => { portrayedBy.disabled = role.value !== "pc"; });
  container.append(setupForm("Bring a Workshop character into World", "Register character", [
    ["Workshop character", character], ["Character role", role], ["Player (optional)", portrayedBy],
  ], (data) => ({
    operation: "character", character_id: data.get(character.name), character_role: data.get(role.name),
    player_id: data.get(portrayedBy.name) || null,
  })));
}

async function openWorldSetup() {
  showView("world-setup");
  notice();
  const sequence = sessionSequence;
  const container = byId("world-setup-content");
  container.replaceChildren();
  try {
    const setup = await api("/api/world/setup");
    if (sequence !== sessionSequence) return;
    renderWorldSetup(container, setup);
    byId("world-setup-title").focus();
  } catch (error) {
    if (sequence === sessionSequence) notice(error.message, true);
  }
}
