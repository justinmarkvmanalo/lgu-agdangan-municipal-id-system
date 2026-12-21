(() => {
  const sessionKey = "agdangan_municipal_id_session";
  const db = window.supabase && window.SUPABASE_CONFIG?.url?.startsWith("http")
    ? window.supabase.createClient(window.SUPABASE_CONFIG.url, window.SUPABASE_CONFIG.anonKey)
    : null;

  const roleLabels = {
    mayor: "Mayor's Office",
    mcr: "MCR",
    mswdo: "MSWDO",
    mho: "MHO",
    agriculture: "Agriculture",
    mdrrmo: "MDRRMO"
  };

  const roleHome = {
    mayor: "/mayor-dashboard",
    mcr: "/mcr-dashboard",
    mswdo: "/mswdo-dashboard",
    mho: "/mho-dashboard",
    agriculture: "/agriculture-dashboard",
    mdrrmo: "/mdrrmo-dashboard"
  };

  const page = document.body.dataset.page;
  const protectedPages = {
    mayor: "mayor",
    mcr: "mcr",
    mswdo: "mswdo",
    mho: "mho",
    agriculture: "agriculture",
    mdrrmo: "mdrrmo",
    settings: "mayor"
  };

  document.addEventListener("DOMContentLoaded", () => {
    bindBurger();
    bindLogin();
    bindSignOut();
    guardPage();
    renderPage();
  });

  function bindBurger() {
    const burger = document.querySelector("[data-burger]");
    if (!burger) return;
    burger.addEventListener("click", () => {
      const header = burger.closest(".site-header");
      header?.classList.toggle("is-open");
      burger.classList.toggle("is-open");
    });
  }

  function getSession() {
    try { return JSON.parse(localStorage.getItem(sessionKey) || "null"); } catch { return null; }
  }
  function saveSession(s) { localStorage.setItem(sessionKey, JSON.stringify(s)); }
  function clearSession() { localStorage.removeItem(sessionKey); }
  function escapeHtml(v) { return String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
  function setText(id, v) { const el = document.getElementById(id); if (el) el.textContent = v; }
  function showStatus(id, msg, type = "info") {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = msg;
    el.className = `status-banner ${type}`;
    el.style.display = msg ? "block" : "none";
  }

  async function rpc(name, args) {
    if (!db) throw new Error("Supabase not configured yet. Connect database first.");
    const { data, error } = await db.rpc(name, args);
    if (error) throw error;
    return data;
  }

  function guardPage() {
    const required = protectedPages[page];
    if (!required) return;
    const session = getSession();
    if (!session) { window.location.replace("/login"); return; }
    if (session.role !== required) { window.location.replace(roleHome[session.role] || "/login"); }
  }

  function bindSignOut() {
    const btn = document.getElementById("sign-out-button");
    if (!btn) return;
    btn.addEventListener("click", async () => {
      try { if (db) await db.auth.signOut(); } catch (e) { /* ignore */ }
      clearSession();
      window.location.href = "/login";
    });
  }

  function bindLogin() {
    const form = document.getElementById("login-form");
    if (!form) return;
    const roleInput = document.getElementById("selected-role");
    const roleButtons = Array.from(document.querySelectorAll("[data-role-switch]"));
    roleButtons.forEach((btn) => btn.addEventListener("click", () => {
      roleButtons.forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      roleInput.value = btn.dataset.roleSwitch;
      setText("auth-title", ${roleLabels[roleInput.value] || "Account"} Sign In);
      setText("auth-subtitle", Use your  account to continue.);
    }));

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const submit = form.querySelector('button[type="submit"]');
      submit.disabled = true;
      showStatus("config-status", "Signing in...", "info");
      try {
        const email = document.getElementById("email").value.trim();
        const password = document.getElementById("password").value;
        const role = roleInput.value;
        if (!db) {
          const demo = { role, user_id: 0, email, display_name: roleLabels[role] + " (Preview)" };
          saveSession(demo);
          window.location.href = roleHome[role];
          return;
        }
        const { error: authError } = await db.auth.signInWithPassword({ email, password });
        if (authError) throw authError;
        const profile = await rpc("get_my_profile");
        const user = Array.isArray(profile) ? profile[0] : profile;
        if (!user || !user.is_active) throw new Error("No active profile found. Contact Mayor/Admin.");
        if (user.role !== role) { await db.auth.signOut(); throw new Error("Role mismatch. Select the correct office account."); }
        saveSession({ role: user.role, user_id: user.id, email: user.email, display_name: user.full_name, office: user.office });
        window.location.href = roleHome[user.role] || "/";
      } catch (err) {
        showStatus("config-status", err.message || "Login failed.", "danger");
      } finally {
        submit.disabled = false;
      }
    });
  }

  function requireSession() {
    const session = getSession();
    if (!session) { window.location.replace("/login"); return null; }
    return session;
  }

  function renderPage() {
    const session = getSession();
    if (session) {
      setText("welcome-name", `Welcome, ${session.display_name || roleLabels[session.role] || "User"}`);
      setText("welcome-meta", `${roleLabels[session.role] || session.role}${session.office ? " | " + session.office : ""}`);
    }
    if (page === "mayor") initMayor(session);
    if (page === "mcr") initDeptDashboard(session, "mcr");
    if (["mswdo","mho","agriculture","mdrrmo"].includes(page)) initDeptDashboard(session, page);
    if (page === "settings") initSettings(session);
  }

  function sampleResidents() {
    return [
      { id: 1, name: "Dela Cruz, Juan Santos", barangay: "Poblacion", sex: "Male", age: 68, civil_status: "Married", verification: "Verified", registration: "Approved", last_service: "AICS - Medical (2026-03-10)", eligible: "Eligible" },
      { id: 2, name: "Reyes, Maria Clara", barangay: "Binagbag", sex: "Female", age: 34, civil_status: "Single", verification: "Pending Verification", registration: "Pending Verification", last_service: "Relief Goods (2026-01-15)", eligible: "Not Yet Eligible" },
      { id: 3, name: "Santos, Pedro Jr.", barangay: "Dayap", sex: "Male", age: 72, civil_status: "Widowed", verification: "Verified", registration: "Released", last_service: "Free Medicines (2026-05-20)", eligible: "Eligible" }
    ];
  }

  function renderResidentTable(targetId, rows, options = {}) {
    const el = document.getElementById(targetId);
    if (!el) return;
    const canMark = options.canMark;
    el.innerHTML = `<table class="data-table"><thead><tr>
      <th>Name</th><th>Barangay</th><th>Sex / Age</th><th>Verification</th><th>Last Service Received</th><th>Eligibility</th>${canMark ? "<th>Action</th>" : ""}
    </tr></thead><tbody>${rows.map(r => `<tr>
      <td><strong>${escapeHtml(r.name)}</strong><div class="muted">${escapeHtml(r.civil_status)}</div></td>
      <td>${escapeHtml(r.barangay)}</td>
      <td>${escapeHtml(r.sex)} / ${escapeHtml(String(r.age))}</td>
      <td><span class="badge ${r.verification === "Verified" ? "approved" : "pending"}">${escapeHtml(r.verification)}</span></td>
      <td>${escapeHtml(r.last_service || "-")}</td>
      <td><span class="badge ${r.eligible === "Eligible" ? "approved" : "rejected"}">${escapeHtml(r.eligible)}</span></td>
      ${canMark ? `<td><button type="button" class="button button-muted" data-mark-service="${r.id}">Mark Assistance</button></td>` : ""}
    </tr>`).join("")}</tbody></table>`;
  }

  async function initMayor(session) {
    const s = session || requireSession(); if (!s) return;
    bindResidentForm();
    let rows = sampleResidents();
    if (db) {
      try { rows = await rpc("get_residents_overview", { p_actor_role: s.role }); rows = normalizeResidents(rows); } catch (e) { showStatus("mayor-status", "Preview mode: " + e.message, "warning"); rows = sampleResidents(); }
    } else {
      showStatus("mayor-status", "Preview mode (no Supabase connected). Encoding will save once database is configured.", "warning");
    }
    setText("stat-total-residents", String(rows.length));
    setText("stat-verified", String(rows.filter(r => r.verification === "Verified").length));
    setText("stat-pending", String(rows.filter(r => r.verification !== "Verified").length));
    setText("stat-released", String(rows.filter(r => r.registration === "Released").length));
    renderResidentTable("mayor-residents-table", rows);
  }

  function normalizeResidents(data) {
    if (!Array.isArray(data)) return sampleResidents();
    return data.map(r => ({
      id: r.id,
      name: r.full_name || [r.last_name, r.first_name, r.middle_name].filter(Boolean).join(", "),
      barangay: r.barangay || "-",
      sex: r.sex || "-",
      age: r.age ?? "-",
      civil_status: r.civil_status || "-",
      verification: r.verification_status || "Pending Verification",
      registration: r.registration_status || "Pending",
      last_service: r.last_service || "-",
      eligible: r.eligible || "Eligible"
    }));
  }

  function bindResidentForm() {
    const form = document.getElementById("resident-form");
    if (!form) return;
    const sameAddress = document.getElementById("same-as-current");
    const current = document.getElementById("current-address");
    const permanent = document.getElementById("permanent-address");
    sameAddress?.addEventListener("change", () => { if (sameAddress.checked) permanent.value = current.value; permanent.disabled = sameAddress.checked; });
    current?.addEventListener("input", () => { if (sameAddress?.checked) permanent.value = current.value; });

    const pregAge = document.getElementById("pregnancy-age");
    const pregCat = document.getElementById("pregnancy-category");
    pregAge?.addEventListener("input", () => {
      const age = Number(pregAge.value);
      if (!age) return;
      pregCat.value = age < 20 ? "Teenage Pregnancy" : "Normal / Low-Risk Pregnancy";
    });

    const empStatus = document.getElementById("employment-status");
    const workLabel = document.getElementById("workplace-label");
    empStatus?.addEventListener("change", () => {
      workLabel.textContent = empStatus.value === "Self-employed" ? "Place of Work / Business" : "Employer / Place of Work";
    });

    const income = document.getElementById("monthly-income");
    const supportWrap = document.getElementById("financial-support-wrap");
    income?.addEventListener("change", () => { supportWrap.style.display = income.value === "No Income" ? "block" : "none"; });

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const btn = form.querySelector('button[type="submit"]');
      btn.disabled = true;
      try {
        const payload = collectResidentForm(form);
        if (!db) { showStatus("resident-form-status", "Preview only: connect Supabase to save resident records.", "warning"); console.log("Resident payload", payload); return; }
        await rpc("upsert_resident_record", { p_payload: payload });
        showStatus("resident-form-status", "Resident record saved.", "success");
        form.reset();
      } catch (err) {
        showStatus("resident-form-status", err.message || "Save failed.", "danger");
      } finally { btn.disabled = false; }
    });
  }

  function collectResidentForm(form) {
    const fd = new FormData(form);
    const get = (k) => (fd.get(k) || "").toString().trim();
    const getAll = (k) => fd.getAll(k).map(v => v.toString());
    return {
      last_name: get("last_name"), first_name: get("first_name"), middle_name: get("middle_name"), suffix: get("suffix"),
      sex: get("sex"), date_of_birth: get("date_of_birth") || null, age: get("age") ? Number(get("age")) : null,
      place_of_birth: get("place_of_birth"), citizenship: get("citizenship"), religion: get("religion"),
      civil_status: get("civil_status"), household_no: get("household_no"),
      household_members: collectHouseholdMembers(),
      sector_membership: get("sector_membership"), organization_name: get("organization_name"), organization_type: get("organization_type"),
      current_address: get("current_address"), permanent_address: get("permanent_address"),
      years_residing: get("years_residing") ? Number(get("years_residing")) : null, months_residing: get("months_residing") ? Number(get("months_residing")) : null,
      residency_status: get("residency_status"), registered_voter: get("registered_voter"), voter_precinct: get("voter_precinct"),
      contact_no: get("contact_no"), email: get("resident_email"),
      philhealth_no: get("philhealth_no"), philhealth_category: get("philhealth_category"),
      pwd: get("pwd"), pwd_id_no: get("pwd_id_no"), disability_types: getAll("disability_types"),
      senior_citizen: get("senior_citizen"), senior_id_no: get("senior_id_no"), senior_pension_source: getAll("senior_pension_source"),
      solo_parent: get("solo_parent"), solo_parent_id_no: get("solo_parent_id_no"),
      assistance_programs: getAll("assistance_programs"),
      educational_attainment: get("educational_attainment"), enrolled: get("enrolled"),
      occupation: get("occupation"), employment_status: get("employment_status"), workplace: get("workplace"),
      monthly_income: get("monthly_income"), financial_support_source: getAll("financial_support_source"),
      blood_type: get("blood_type"), health_conditions: getAll("health_conditions"),
      pregnancy_status: get("pregnancy_status"), pregnancy_age: get("pregnancy_age") ? Number(get("pregnancy_age")) : null,
      pregnancy_category: get("pregnancy_category"), lmp: get("lmp") || null, edc: get("edc") || null, prenatal_checkups: get("prenatal_checkups"),
      nutrition_status: get("nutrition_status"), height_cm: get("height_cm") || null, weight_kg: get("weight_kg") || null, bmi: get("bmi") || null,
      disaster_type: getAll("disaster_type"), disaster_assistance: getAll("disaster_assistance"),
      special_evacuation: getAll("special_evacuation"),
      emergency_contact_name: get("emergency_contact_name"), emergency_contact_no: get("emergency_contact_no"),
      verification_status: get("verification_status"), registration_status: get("registration_status"),
      municipal_id_no: get("municipal_id_no"), remarks: get("remarks")
    };
  }

  function collectHouseholdMembers() {
    const rows = Array.from(document.querySelectorAll("[data-household-row]"));
    return rows.map(row => ({
      full_name: row.querySelector('[name="hh_name"]')?.value.trim() || "",
      relation: row.querySelector('[name="hh_relation"]')?.value.trim() || "",
      age: row.querySelector('[name="hh_age"]')?.value || null,
      sex: row.querySelector('[name="hh_sex"]')?.value || ""
    })).filter(m => m.full_name);
  }
  window.addHouseholdRow = function () {
    const wrap = document.getElementById("household-members");
    if (!wrap) return;
    const div = document.createElement("div");
    div.className = "field-grid" ;
    div.setAttribute("data-household-row", "");
    div.style.marginTop = "8px";
    div.innerHTML = `
      <div class="field"><label>Full Name</label><input name="hh_name" type="text"></div>
      <div class="field"><label>Relationship</label><input name="hh_relation" type="text"></div>
      <div class="field"><label>Age</label><input name="hh_age" type="number" min="0"></div>
      <div class="field"><label>Sex</label><select name="hh_sex"><option value="">Select</option><option>Male</option><option>Female</option></select></div>`;
    wrap.appendChild(div);
  };

  async function initDeptDashboard(session, role) {
    const s = session || requireSession(); if (!s) return;
    let rows = sampleResidents();
    if (db) {
      try { rows = normalizeResidents(await rpc("get_residents_overview", { p_actor_role: s.role })); } catch (e) { /* preview */ }
    }
    setText("stat-total-residents", String(rows.length));
    setText("stat-eligible", String(rows.filter(r => r.eligible === "Eligible").length));
    setText("stat-not-eligible", String(rows.filter(r => r.eligible !== "Eligible").length));
    renderResidentTable("dept-residents-table", rows, { canMark: true });
    bindMarkButtons(role);
    bindReportFilters(rows, role);
  }

  function bindMarkButtons(role) {
    document.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-mark-service]");
      if (!btn) return;
      const id = btn.getAttribute("data-mark-service");
      openMarkModal(id, role);
    });
  }

  function openMarkModal(residentId, role) {
    const modal = document.getElementById("mark-modal");
    if (!modal) { alert("Mark assistance (preview): connect Supabase to save distribution status."); return; }
    modal.classList.remove("hidden");
    modal.dataset.residentId = residentId;
    setText("mark-modal-title", "Mark Assistance Distribution");
    document.getElementById("mark-resident-id").value = residentId;
  }
  window.closeMarkModal = function () { document.getElementById("mark-modal")?.classList.add("hidden"); };

  function bindReportFilters(rows, role) {
    const form = document.getElementById("report-filter-form");
    if (!form) return;
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const barangay = (fd.get("barangay") || "").toString().toLowerCase();
      const sex = (fd.get("sex") || "").toString();
      const status = (fd.get("verification_status") || "").toString();
      const filtered = rows.filter(r => (!barangay || r.barangay.toLowerCase().includes(barangay)) && (!sex || r.sex === sex) && (!status || r.verification === status));
      renderResidentTable("dept-residents-table", filtered, { canMark: role !== "mcr" });
      setText("report-count", String(filtered.length));
    });
  }

  async function initSettings(session) {
    const s = session || requireSession(); if (!s) return;
    const defaults = [
      { service: "AICS - Medical", interval: "Every 3 months" },
      { service: "AICS - Burial", interval: "Every 3 months" },
      { service: "AICS - Transportation", interval: "Every 3 months" },
      { service: "AICS - Food", interval: "Every 3 months" },
      { service: "AICS - Educational", interval: "Every 3 months" },
      { service: "Free Medicines (Lingap sa Masa)", interval: "Every 3 months (blocked if same medicine via AICS Medical)" },
      { service: "LGU Burial Assistance", interval: "Once per deceased relative" },
      { service: "Turok sa Alaga (Anti-Rabies)", interval: "Once every 12 months per animal" },
      { service: "Seeds/Fertilizer Assistance", interval: "Once per season" },
      { service: "Relief Goods", interval: "Once per disaster" }
    ];
    const el = document.getElementById("settings-table");
    if (el) {
      el.innerHTML = `<table class="data-table"><thead><tr><th>Service</th><th>Interval / Rule</th><th>Action</th></tr></thead><tbody>
        ${defaults.map(d => `<tr><td><strong>${escapeHtml(d.service)}</strong></td><td>${escapeHtml(d.interval)}</td><td><button class="button button-muted" type="button">Edit (DB)</button></td></tr>`).join("")}
      </tbody></table>`;
    }
    if (!db) showStatus("settings-status", "Preview mode: connect Supabase to edit intervals and save audit trail.", "warning");
  }
})();
