"use strict";

const form = document.getElementById("signin-form");
const errorMessage = document.getElementById("signin-error");
const submit = form.querySelector("button");
form.addEventListener("submit", async event => {
  event.preventDefault();
  submit.disabled = true;
  errorMessage.hidden = true;
  try {
    const reply = await fetch(form.action, {
      method: "POST",
      body: new URLSearchParams(new FormData(form)),
    });
    if (!reply.ok) {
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
