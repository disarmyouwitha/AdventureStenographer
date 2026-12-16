"use strict";

const form = document.getElementById("signin-form");
const errorMessage = document.getElementById("signin-error");
const submit = form.querySelector("button");
const joining = location.pathname === "/join";
const password = document.getElementById("password");
const confirmation = document.getElementById("password-confirmation");
if (joining) {
  document.querySelector("h1").textContent = "Create your account";
  document.title = "Join · Adventure Stenographer";
  submit.textContent = "Create account";
  password.autocomplete = "new-password";
  confirmation.disabled = false;
  confirmation.required = true;
  document.getElementById("password-confirmation-field").hidden = false;
  const invitation = document.createElement("input");
  invitation.type = "hidden";
  invitation.name = "invite";
  invitation.value = new URLSearchParams(location.hash.slice(1)).get("invite") || "";
  form.append(invitation);
  if (!invitation.value) {
    submit.disabled = true;
    errorMessage.textContent = "Open the complete invitation link.";
    errorMessage.hidden = false;
  }
}
form.addEventListener("submit", async event => {
  event.preventDefault();
  submit.disabled = true;
  errorMessage.hidden = true;
  try {
    if (joining && password.value !== confirmation.value) throw new Error("Passwords do not match.");
    const reply = await fetch(form.action, {
      method: "POST",
      body: new URLSearchParams(new FormData(form)),
    });
    if (!reply.ok) {
      if (joining && reply.headers.get("Content-Type")?.includes("application/json")) {
        const problem = await reply.json();
        throw new Error(problem.error || "Could not create your account.");
      }
      throw new Error(reply.status === 429 ? "Too many attempts. Try again in a minute." :
        reply.status === 401 ? "Check your username and password and try again." :
        "Could not sign in. Try again.");
    }
    try {
      localStorage.setItem("stenographer-auth-change", String(Date.now()));
    } catch {}
    location.replace("/");
  } catch (error) {
    errorMessage.textContent = error.message;
    errorMessage.hidden = false;
  } finally {
    submit.disabled = false;
  }
});
