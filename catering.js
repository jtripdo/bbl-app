import { EMAIL } from "./config.js";
import { dozens, addOns, feeds } from "./catering-config.js";
import { addressAuto } from "./addr.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => (
  { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
));
const money = (n) => "$" + Number(n).toLocaleString("en-US");

// ---------- by the dozen ----------

$("packages").innerHTML = dozens.map((p) => {
  const save = p.counter && p.counter > p.price ? `<span class="save">Save ${money(p.counter - p.price)}</span>` : "";
  return `<div class="pkg${p.featured ? " featured butter-card" : " small"}">
    ${p.featured ? `<div class="num">OUR PICK</div>` : ""}
    <div class="name">${esc(p.name)}</div>
    <p class="blurb">${esc(p.blurb)}</p>
    <div class="price"><b>${money(p.price)}</b><span>/ ${esc(p.unit)}</span>${save}</div>
    ${p.items ? `<ul>${p.items.map((it) => `<li>${esc(it)}</li>`).join("")}</ul>` : ""}
    <a class="btn" href="cater.html">Order${p.featured ? " the BBL Dozen" : ""}</a>
  </div>`;
}).join("");
$("feeds").textContent = feeds;

for (const p of dozens) {
  const o = document.createElement("option");
  o.textContent = p.name;
  $("pkgSelect").appendChild(o);
}
{ const o = document.createElement("option"); o.textContent = "Bigger event / on-site cooking"; $("pkgSelect").appendChild(o); }

if (addOns.length) {
  $("addOnsWrap").classList.remove("hide");
  $("addOns").innerHTML = addOns.map((a) =>
    `<div class="addon"><span>${esc(a.name)}</span><span>${esc(a.price)}</span></div>`).join("");
}

// ---------- inquiry form ----------
const form = $("inqForm");

form.addEventListener("input", (e) => {
  e.target.classList.remove("invalid");
  $("formError").textContent = "";
});

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(form).entries());
  if (data.hp_leave_blank_url) return showSent(); // spam bot filled the hidden field (named so browsers never autofill it)

  const bad = [];
  for (const el of form.querySelectorAll("[required]")) {
    if (!el.value.trim() || !el.checkValidity()) { el.classList.add("invalid"); bad.push(el); }
  }
  if (bad.length) {
    $("formError").textContent = "Please fill in the highlighted fields.";
    bad[0].focus();
    return;
  }

  const btn = $("sendBtn");
  btn.disabled = true;
  btn.textContent = "Sending…";
  const when = data.date ? new Date(data.date + "T12:00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" }) : "";
  const subject = `Catering inquiry: ${data.name} · ${when} · ${data.guests} guests`;
  const message = [
    "NEW CATERING INQUIRY (website)",
    "",
    `Name: ${data.name}`,
    `Email: ${data.email}`,
    `Phone: ${data.phone || "-"}`,
    "",
    `Event date: ${when}`,
    `Guests: ${data.guests}`,
    `Event type: ${data.type}`,
    `Location: ${data.location || "-"}`,
    `Package: ${data.package}`,
    "",
    "Details:",
    data.message || "-",
  ].join("\n");

  // Save it in the team app (and alert the team), and email it. Either one working counts as sent.
  const saved = fetch("https://us-central1-{{brand.firebase.projectId}}.cloudfunctions.net/growth", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "inquiry", ...data }),
  }).then((r) => r.ok).catch(() => false);
  try {
    const r = await fetch("https://api.emailjs.com/api/v1.0/email/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        service_id: EMAIL.serviceId,
        template_id: EMAIL.templateId,
        user_id: EMAIL.publicKey,
        template_params: { subject, message, reply_to: data.email },
      }),
    });
    if (!r.ok && !(await saved)) throw new Error(await r.text());
    showSent();
  } catch (err) {
    if (await saved) { showSent(); return; }
    $("formError").innerHTML = `Sorry, that didn't send. Please call <a href="tel:{{brand.phoneDigits}}">{{brand.phone}}</a> or email <a href="mailto:{{brand.email}}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(message)}">{{brand.email}}</a>.`;
  } finally {
    btn.disabled = false;
    btn.textContent = "Send inquiry";
  }
});

function showSent() {
  form.classList.add("hide");
  $("sent").classList.remove("hide");
}

$("again").addEventListener("click", () => {
  form.reset();
  $("sent").classList.add("hide");
  form.classList.remove("hide");
});

// Suggest real places/addresses as people type the event location.
addressAuto(document.querySelector('input[name="location"]'));
