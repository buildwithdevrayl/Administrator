/************************************************************
 * UNIVERSITY EVENT VENUE RESERVATION SYSTEM
 * ADMIN PORTAL JAVASCRIPT
 *
 * DATABASE: GOOGLE SHEETS
 * BACKEND: GOOGLE APPS SCRIPT
 *
 * ADMIN FUNCTIONS:
 * - Login / Logout
 * - Dashboard
 * - Manage Venues
 * - Manage Users
 * - Approve / Reject Reservations
 * - Review Cancellations
 * - Calendar
 * - Notifications
 * - Reports
 * - Settings
 ************************************************************/


/* =========================================================
   1. CONFIGURATION
========================================================= */

const API_URL = "https://script.google.com/macros/s/AKfycbw317MK_8N46nCIe7xcK6W23aw6_BXQMJmxp2w6A_iQDnegJQbv59T3V6prr2KbxjrRXA/exec";

const ADMIN_SESSION_KEY = "eventVenueAdmin";
const ADMIN_PAGE_KEY = "eventVenueAdminPage";   // remembers the open page after refresh

let currentAdmin = null;

let adminVenues = [];
let adminUsers = [];
let adminReservations = [];
let adminNotifications = [];
let adminUnreadCount = 0;
let adminNotificationView = "inbox";
let venueImageData = "";      // new picture (data URL), if chosen
let venueImageRemoved = false;
let adminActivities = [];

let calendarDate = new Date();
let selectedReservation = null;
let confirmCallback = null;


/* =========================================================
   2. DOM HELPERS
========================================================= */

const $ = id => document.getElementById(id);

function getValue(id) {
    const element = $(id);
    return element ? element.value.trim() : "";
}

function setText(id, value) {
    const element = $(id);
    if (element) element.textContent = value ?? "";
}

function setInput(id, value) {
    const element = $(id);
    if (element) element.value = value ?? "";
}

function showElement(element) {
    if (element) element.classList.remove("hidden");
}

function hideElement(element) {
    if (element) element.classList.add("hidden");
}

function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#039;"
    })[char]);
}

function formatDate(dateValue) {
    if (!dateValue) return "-";

    const date = new Date(dateValue + "T00:00:00");

    if (Number.isNaN(date.getTime())) return dateValue;

    return date.toLocaleDateString("en-PH", {
        year: "numeric",
        month: "short",
        day: "numeric"
    });
}

function formatTime(timeValue) {
    if (!timeValue) return "-";

    // Understands "09:00", "9:00:00" and "1899-12-30 09:00:00".
    const match = String(timeValue).match(/(\d{1,2}):(\d{2})/);

    if (!match) return timeValue;

    let hours = Number(match[1]);
    const minutes = match[2];

    const suffix = hours >= 12 ? "PM" : "AM";
    hours = hours % 12 || 12;

    return `${hours}:${minutes} ${suffix}`;
}

function normalizeStatus(status) {
    return String(status || "").trim().toLowerCase();
}

// "Rejected" is shown as "Disapproved" (the stored value is unchanged).
function statusLabel(status) {
    return String(status) === "Rejected" ? "Disapproved" : status;
}

function statusClass(status) {
    const value = normalizeStatus(status);

    const allowed = [
        "pending",
        "approved",
        "rejected",
        "cancelled",
        "completed",
        "available",
        "unavailable",
        "maintenance",
        "active",
        "inactive"
    ];

    return allowed.includes(value) ? `status-${value}` : "";
}


/* =========================================================
   3. TOAST NOTIFICATIONS
========================================================= */

function showAdminToast(message, type = "success") {
    let container = $("adminToastContainer");

    if (!container) {
        container = document.createElement("div");
        container.id = "adminToastContainer";
        document.body.appendChild(container);
    }

    const toast = document.createElement("div");

    toast.className = `admin-toast ${type}`;
    toast.textContent = message;

    container.appendChild(toast);

    setTimeout(() => {
        toast.remove();
    }, 4000);
}


/* =========================================================
   4. GOOGLE APPS SCRIPT API
========================================================= */

/* ---------- speed: remember the last answers for this tab ---------- */
const DATA_PREFIX = "uvAdmin_";
const CACHED_READS = ["getAdminDashboard", "adminGetReservations", "adminGetVenues", "adminGetUsers", "adminGetNotifications"];
const pendingReads = new Map();   // identical requests share one trip

function cached(action) {
  try { return JSON.parse(sessionStorage.getItem(DATA_PREFIX + action)); } catch (e) { return null; }
}

function clearCachedData() {
  pendingReads.clear();
  CACHED_READS.forEach(a => sessionStorage.removeItem(DATA_PREFIX + a));
}

function sharedRead(action, data, send) {
  if (!CACHED_READS.includes(action)) {
    // Something was changed, so the remembered answers are out of date.
    if (!/get|summary|message/i.test(action)) clearCachedData();
    return send();
  }
  const key = action + JSON.stringify(data);
  if (pendingReads.has(key)) return pendingReads.get(key);
  const request = send().then(result => {
    if (pendingReads.get(key) === request) {
      try { sessionStorage.setItem(DATA_PREFIX + action, JSON.stringify(result)); } catch (e) { /* full */ }
    }
    return result;
  }).finally(() => { if (pendingReads.get(key) === request) pendingReads.delete(key); });
  pendingReads.set(key, request);
  return request;
}

async function adminAPI(action, data = {}, { silent = false } = {}) {

    if (!API_URL || API_URL.includes("PASTE_YOUR")) {
        showAdminToast(
            "Please configure your Google Apps Script Web App URL.",
            "error"
        );

        throw new Error("API URL is not configured.");
    }

    try {
        return await sharedRead(action, data, async () => {
            const response = await fetch(API_URL, {
                method: "POST",
                body: JSON.stringify({ action, ...data })
            });

            if (!response.ok) {
                throw new Error("Server connection failed.");
            }

            const result = await response.json();

            if (result.success === false) {
                throw new Error(result.message || "Request failed.");
            }

            return result;
        });

    } catch (error) {
        console.error("Admin API Error:", error);

        if (!silent) {
            showAdminToast(
                error.message || "Unable to connect to the server.",
                "error"
            );
        }

        throw error;
    }
}


/* =========================================================
   5. ADMIN SESSION
========================================================= */

function saveAdminSession(admin) {
    currentAdmin = admin;

    localStorage.setItem(
        ADMIN_SESSION_KEY,
        JSON.stringify(admin)
    );
}

function loadAdminSession() {
    try {
        const saved = localStorage.getItem(ADMIN_SESSION_KEY);

        currentAdmin = saved ? JSON.parse(saved) : null;

        return currentAdmin;

    } catch {
        currentAdmin = null;
        localStorage.removeItem(ADMIN_SESSION_KEY);

        return null;
    }
}

function clearAdminSession() {
    currentAdmin = null;

    localStorage.removeItem(ADMIN_SESSION_KEY);
    localStorage.removeItem(ADMIN_PAGE_KEY);
}

function showAdminLogin() {
    clearReservationDraft();
    clearVenueDraft();
    clearCachedData();
    if (window.clearSavedFilters) window.clearSavedFilters();
    activeChatUserId = "";
    lastAdminUnread = -1;
    adminConvSignature = "";
    adminChatSignature = "";
    setAdminMessageBadge(0);
    hideElement($("adminApp"));
    showElement($("adminAuth"));
}

function showAdminApplication(restorePage = false) {
    hideElement($("adminAuth"));
    showElement($("adminApp"));

    updateAdminInformation();

    // After a refresh, return to the page the admin was on.
    // A fresh login always starts at the dashboard.
    const savedPage = restorePage ? localStorage.getItem(ADMIN_PAGE_KEY) : null;

    // Fill the screens with the last known data while fresh data loads.
    adminVenues = cached("adminGetVenues")?.venues || adminVenues;
    adminNotifications = cached("adminGetNotifications")?.notifications || adminNotifications;

    showAdminPage(savedPage && $(`admin-${savedPage}`) ? savedPage : "dashboard");

    // Fetch reservations early so that page opens instantly.
    adminAPI("adminGetReservations", { adminId: currentAdmin.adminId }, { silent: true }).catch(() => {});

    // Reopen an unfinished venue form after a refresh.
    if (restorePage) {
        restoreVenueDraft();
        restoreReservationDraft();
    } else {
        clearVenueDraft();
        clearReservationDraft();
    }
}


/* =========================================================
   6. ADMIN LOGIN
========================================================= */

async function adminLogin(event) {
    if (event) event.preventDefault();

    const email = getValue("adminEmail");
    const password = getValue("adminPassword");

    if (!email || !password) {
        showAdminToast("Enter your email and password.", "error");
        return;
    }

    const button = $("adminLoginForm")?.querySelector(
        'button[type="submit"]'
    );

    if (button) {
        button.disabled = true;
        button.textContent = "Signing in...";
    }

    try {
        const result = await adminAPI("adminLogin", {
            email,
            password
        });

        if (!result.admin) {
            throw new Error("Invalid administrator response.");
        }

        saveAdminSession(result.admin);

        showAdminApplication();

        showAdminToast("Administrator login successful.");

    } catch (error) {
        console.error(error);

    } finally {
        if (button) {
            button.disabled = false;
            button.innerHTML = `
                <i data-lucide="log-in"></i>
                Admin Login
            `;

            if (window.lucide) lucide.createIcons();
        }
    }
}


/* =========================================================
   6B. CREATE ACCOUNT ON THE LOGIN PAGE
========================================================= */

function showAuthMode(mode) {

    const signup = mode === "signup";

    $("adminLoginForm")?.classList.toggle("hidden", signup);
    $("adminSignupForm")?.classList.toggle("hidden", !signup);

    setText("authSwitchText", signup ? "Already have an account?" : "Need an administrator account?");
    setText("authSwitchLink", signup ? "Back to Login" : "Create Account");
}

async function adminSignup(event) {

    event.preventDefault();

    if ($("signupPassword").value !== $("signupConfirm").value) {
        showAdminToast("The passwords do not match.", "error");
        return;
    }

    const button = $("adminSignupBtn");

    if (button) { button.disabled = true; }

    try {

        const email = getValue("signupEmail");

        const result = await adminAPI("adminRegister", {
            firstName: getValue("signupFirstName"),
            lastName: getValue("signupLastName"),
            email,
            password: $("signupPassword").value,
            signupCode: $("signupCode").value
        });

        $("adminSignupForm").reset();
        showAuthMode("login");
        if ($("adminEmail")) $("adminEmail").value = email;

        showAdminToast(result.message || "Account created. You can now log in.");

    } catch (error) {
        console.error(error);
    } finally {
        if (button) button.disabled = false;
    }
}


/* =========================================================
   7. ADMIN LOGOUT
========================================================= */

async function adminLogout() {
    const ok = await uiConfirm("You will need to sign in again to manage the system.", {
        title: "Log out?", confirmText: "Log out", cancelText: "Stay signed in", danger: true, icon: "logout"
    });
    if (!ok) return;

    try {
        if (currentAdmin) {
            await adminAPI("adminLogout", {
                adminId: currentAdmin.adminId
            });
        }
    } catch (error) {
        console.warn("Server logout failed.", error);
    }

    clearAdminSession();

    showAdminLogin();

    const form = $("adminLoginForm");
    if (form) form.reset();

    showAdminToast("You have logged out.");
}


/* =========================================================
   8. ADMIN INFORMATION
========================================================= */

function updateAdminInformation() {
    if (!currentAdmin) return;

    const name = currentAdmin.adminName ||
        currentAdmin.name ||
        "Administrator";

    const initials = name
        .split(/\s+/)
        .filter(Boolean)
        .map(word => word[0])
        .join("")
        .substring(0, 2)
        .toUpperCase();

    setText("adminDisplayName", name);
    setText("adminAvatar", initials || "A");

    setInput("settingsAdminName", name);
    setInput("settingsAdminEmail", currentAdmin.email || "");
}


/* =========================================================
   9. PAGE NAVIGATION
========================================================= */

function showAdminPage(pageName) {

    document.querySelectorAll(".admin-page").forEach(page => {
        page.classList.remove("active");
    });

    const selectedPage = $(`admin-${pageName}`);

    if (selectedPage) {
        selectedPage.classList.add("active");
        localStorage.setItem(ADMIN_PAGE_KEY, pageName);
    }

    document.querySelectorAll(".admin-nav[data-page]").forEach(button => {
        button.classList.toggle(
            "active",
            button.dataset.page === pageName
        );
    });

    const titles = {
        dashboard: "Dashboard",
        venues: "Manage Venues",
        users: "User Accounts",
        reservations: "Reservations",
        completed: "Completed Events",
        messages: "Messages",
        calendar: "Reservation Calendar",
        notifications: "Notifications",
        reports: "Reports",
        settings: "Settings"
    };

    setText("adminPageTitle", titles[pageName] || "Dashboard");

    closeAdminSidebar();

    switch (pageName) {
        case "dashboard":
            loadAdminDashboard();
            break;

        case "venues":
            loadAdminVenues();
            break;

        case "users":
            loadAdminUsers();
            break;

        case "reservations":
            loadAdminReservations();
            break;

        case "completed":
            loadAdminReservations();
            break;

        case "messages":
            adminConvSignature = "";
            adminChatSignature = "";
            loadAdminConversations().catch(() => {});
            if (activeChatUserId) loadAdminThread().catch(() => {});
            break;

        case "calendar":
            loadAdminCalendar();
            break;

        case "notifications":
            loadAdminNotifications();
            break;

        case "reports":
            break;

        case "settings":
            updateAdminInformation();
            loadPortalStatus();
            break;
    }
}

function toggleAdminSidebar() {
    $("adminSidebar")?.classList.toggle("open");
}

function closeAdminSidebar() {
    $("adminSidebar")?.classList.remove("open");
}


/* =========================================================
   10. DASHBOARD
========================================================= */

async function loadAdminDashboard() {

    const last = cached("getAdminDashboard");
    if (last) showDashboardData(last);

    try {
        showDashboardData(await adminAPI("getAdminDashboard", {
            adminId: currentAdmin.adminId
        }));
    } catch (error) {
        console.error(error);
    }
}

function showDashboardData(result) {

        const stats = result.stats || {};

        setText("totalVenues", stats.totalVenues ?? 0);
        setText("totalUsers", stats.totalUsers ?? 0);
        setText("totalApproved", stats.approvedReservations ?? 0);
        setText("totalPending", stats.pendingReservations ?? 0);

        adminReservations = result.pendingReservations || [];
        adminActivities = result.recentActivities || [];

        renderDashboardPending(adminReservations);
        renderRecentActivities(adminActivities);

        setText(
            "pendingReservationCount",
            stats.pendingReservations ?? 0
        );

        if (Number(stats.pendingReservations) > 0) {
            showElement($("pendingReservationCount"));
        } else {
            hideElement($("pendingReservationCount"));
        }

        adminUnreadCount = Number(result.unreadNotifications) || 0;
        applyAdminUnreadBadge();
}

function renderDashboardPending(items) {

    const tbody = $("dashboardPendingReservations");

    if (!tbody) return;

    if (!items.length) {
        tbody.innerHTML = `
            <tr>
                <td colspan="8">No pending reservation requests.</td>
            </tr>
        `;

        return;
    }

    tbody.innerHTML = items.map(item => `
        <tr class="clickable-row" data-open-reservation="${escapeHTML(item.reservationId)}" tabindex="0">
            <td>${escapeHTML(item.reservationId)}</td>
            <td>${escapeHTML(item.requesterName)}</td>
            <td>${escapeHTML(item.eventName)}</td>
            <td>${escapeHTML(item.venueName)}</td>
            <td>${formatDate(item.eventDate)}</td>
            <td>
                ${formatTime(item.startTime)}
                -
                ${formatTime(item.endTime)}
            </td>
            <td>
                <span class="status-badge status-pending">
                    Pending
                </span>
            </td>
            <td>
                <button
                    class="small-btn"
                    onclick="openReservationDetails('${escapeHTML(item.reservationId)}')"
                >
                    Review
                </button>
            </td>
        </tr>
    `).join("");
}

function renderRecentActivities(items) {

    const tbody = $("recentActivities");

    if (!tbody) return;

    if (!items.length) {
        tbody.innerHTML = `
            <tr>
                <td colspan="4">No recent activities.</td>
            </tr>
        `;

        return;
    }

    // The dashboard shows only the latest 5; "See all" opens the full log.
    tbody.innerHTML = items.slice(0, 5).map(item => `
        <tr>
            <td>${escapeHTML(item.activity)}</td>
            <td>${escapeHTML(item.userName)}</td>
            <td>${escapeHTML(item.createdAt)}</td>
            <td>${escapeHTML(item.details)}</td>
        </tr>
    `).join("");
}


/* =========================================================
   10B. ACTIVITY LOG ("See all")
========================================================= */

let activityLog = [];

async function openActivityLog() {

    showElement($("activityModal"));

    $("activityLogBody").innerHTML = `<tr><td colspan="4">Loading...</td></tr>`;

    try {

        const result = await adminAPI("adminGetActivities", {
            adminId: currentAdmin.adminId
        });

        activityLog = result.activities || [];

        // One option per kind of activity.
        const types = [...new Set(activityLog.map(item => item.activity).filter(Boolean))].sort();
        const select = $("activityTypeFilter");

        select.innerHTML = `<option value="">All activities</option>` +
            types.map(type => `<option value="${escapeHTML(type)}">${escapeHTML(type)}</option>`).join("");

        renderActivityLog();

    } catch (error) {
        console.error(error);
        $("activityLogBody").innerHTML = `<tr><td colspan="4">Could not load the activity log.</td></tr>`;
    }

}

function renderActivityLog() {

    const search = getValue("activitySearch").toLowerCase();
    const type = getValue("activityTypeFilter");

    const items = activityLog.filter(item =>
        (!type || item.activity === type) &&
        `${item.activity} ${item.userName} ${item.details}`.toLowerCase().includes(search)
    );

    setText(
        "activityCount",
        `${items.length} of ${activityLog.length} activities, newest first.`
    );

    $("activityLogBody").innerHTML = items.length
        ? items.map(item => `
            <tr>
                <td>${escapeHTML(item.activity)}</td>
                <td>${escapeHTML(item.userName)}</td>
                <td>${escapeHTML(item.createdAt)}</td>
                <td>${escapeHTML(item.details)}</td>
            </tr>
        `).join("")
        : `<tr><td colspan="4">No activities found.</td></tr>`;

}

function closeActivityLog() {
    hideElement($("activityModal"));
}


/* =========================================================
   11. VENUE MANAGEMENT
========================================================= */

async function loadAdminVenues() {

    // Show the venues we already have instantly, then refresh.
    if (adminVenues.length) filterAdminVenues();

    try {
        const result = await adminAPI("adminGetVenues", {
            adminId: currentAdmin.adminId
        });

        adminVenues = result.venues || [];

        filterAdminVenues();
        updateReservationVenueFilter();

    } catch (error) {
        console.error(error);
    }
}

function renderAdminVenues(items) {

    const container = $("adminVenueList");

    if (!container) return;

    setText("venueSummary", `${items.length} venue(s) found.`);

    if (!items.length) {
        container.innerHTML = `
            <p class="empty-state">No venues found.</p>
        `;

        return;
    }

    container.innerHTML = items.map(venue => `
        <article class="admin-room-card">

            <img
                src="${escapeHTML(venue.imageUrl || "https://placehold.co/600x400?text=University+Venue")}"
                alt="${escapeHTML(venue.venueName)}"
                loading="lazy"
                decoding="async"
                onerror="this.src='https://placehold.co/600x400?text=Venue'"
            >

            <div class="admin-room-body">

                <h3>${escapeHTML(venue.venueName)}</h3>

                <p>
                    <strong>Location:</strong>
                    ${escapeHTML(venue.location || "-")}
                </p>

                <p>
                    <strong>Capacity:</strong>
                    ${escapeHTML(venue.capacity || "-")} people
                </p>

                <p>
                    <strong>Facilities:</strong>
                    ${escapeHTML(venue.facilities || "Not specified")}
                </p>

                <p>
                    <span class="status-badge ${statusClass(venue.status)}">
                        ${escapeHTML(venue.status)}
                    </span>
                </p>

                <div class="admin-room-actions">

                    <button
                        class="small-btn"
                        onclick="editVenue('${escapeHTML(venue.venueId)}')"
                    >
                        Edit
                    </button>

                    <button
                        class="small-btn danger"
                        onclick="deleteVenue('${escapeHTML(venue.venueId)}')"
                    >
                        Delete
                    </button>

                </div>

            </div>

        </article>
    `).join("");
}

function filterAdminVenues() {

    const search = getValue("venueSearch").toLowerCase();
    const status = getValue("venueStatusFilter").toLowerCase();

    const filtered = adminVenues.filter(venue => {

        const name = String(venue.venueName || "").toLowerCase();
        const location = String(venue.location || "").toLowerCase();

        const matchesSearch =
            name.includes(search) ||
            location.includes(search);

        const matchesStatus =
            !status ||
            normalizeStatus(venue.status) === status;

        return matchesSearch && matchesStatus;
    });

    renderAdminVenues(filtered);
}


/* =========================================================
   12. ADD VENUE
========================================================= */

function openAddVenueModal() {

    selectedReservation = null;

    const form = $("venueForm");

    if (form) form.reset();

    setText("venueModalTitle", "Add Venue");
    setText("saveVenueBtn", "Save Venue");

    setInput("editVenueId", "");

    resetVenueImage("");

    showElement($("venueModal"));
}

function closeVenueModal() {
    hideElement($("venueModal"));
    clearVenueDraft();
}

/* ---- Keep the venue form if the page is refreshed by accident ---- */

const VENUE_DRAFT_KEY = "uvVenueDraft";
const VENUE_DRAFT_FIELDS = ["editVenueId", "venueName", "venueLocation", "venueCapacity",
    "venueDescription", "venueFacilities", "venueStatus"];

function saveVenueDraft() {
    const modal = $("venueModal");
    if (!modal || modal.classList.contains("hidden")) return;

    const draft = {
        fields: Object.fromEntries(VENUE_DRAFT_FIELDS.map(id => [id, $(id)?.value || ""])),
        image: venueImageData,
        removed: venueImageRemoved,
        existingUrl: window._venueExistingUrl || ""
    };

    try {
        localStorage.setItem(VENUE_DRAFT_KEY, JSON.stringify(draft));
    } catch (error) {
        // Storage is full: keep the text even if the picture does not fit.
        try { localStorage.setItem(VENUE_DRAFT_KEY, JSON.stringify({ ...draft, image: "" })); } catch (e) { /* blocked */ }
    }
}

function clearVenueDraft() {
    try { localStorage.removeItem(VENUE_DRAFT_KEY); } catch (error) { /* ignore */ }
}

function restoreVenueDraft() {
    let draft = null;
    try { draft = JSON.parse(localStorage.getItem(VENUE_DRAFT_KEY)); } catch (error) { /* ignore */ }
    if (!draft) return;

    const editing = !!draft.fields.editVenueId;
    setText("venueModalTitle", editing ? "Edit Venue" : "Add Venue");
    setText("saveVenueBtn", editing ? "Update Venue" : "Save Venue");

    resetVenueImage(draft.existingUrl);
    VENUE_DRAFT_FIELDS.forEach(id => { if ($(id)) $(id).value = draft.fields[id] || ""; });

    venueImageData = draft.image || "";
    venueImageRemoved = !!draft.removed;
    if (venueImageData || venueImageRemoved) updateVenueImagePreview(venueImageData);

    showElement($("venueModal"));
}

["input", "change"].forEach(type => document.addEventListener(type, event => {
    if (event.target.closest?.("#venueForm")) saveVenueDraft();
}));
window.addEventListener("pagehide", saveVenueDraft);

/* ---- Venue picture upload ---- */

function resetVenueImage(existingUrl) {

    venueImageData = "";
    venueImageRemoved = false;
    window._venueExistingUrl = existingUrl || "";

    const input = $("venueImageFile");
    if (input) input.value = "";

    updateVenueImagePreview(existingUrl || "");
}

function updateVenueImagePreview(src) {

    const img = $("venueImagePreview");
    const box = $("venueImagePreviewBox");
    if (!img || !box) return;

    if (src) {
        img.src = src;
        box.classList.remove("hidden");
    } else {
        img.removeAttribute("src");
        box.classList.add("hidden");
    }
}

// Shrinks the chosen picture (max 900px wide, JPEG) before upload.
function resizeImageFile(file, maxWidth = 900, quality = 0.82) {

    return new Promise((resolve, reject) => {

        if (!/^image\//.test(file.type)) {
            reject(new Error("Please choose an image file."));
            return;
        }

        const reader = new FileReader();

        reader.onerror = () => reject(new Error("Could not read the picture."));

        reader.onload = () => {

            const img = new Image();

            img.onerror = () => reject(new Error("This picture cannot be used."));

            img.onload = () => {
                const scale = Math.min(1, maxWidth / img.width);
                const canvas = document.createElement("canvas");
                canvas.width = Math.round(img.width * scale);
                canvas.height = Math.round(img.height * scale);
                const ctx = canvas.getContext("2d");
                ctx.fillStyle = "#fff";
                ctx.fillRect(0, 0, canvas.width, canvas.height);
                ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                resolve(canvas.toDataURL("image/jpeg", quality));
            };

            img.src = reader.result;
        };

        reader.readAsDataURL(file);
    });
}

async function handleVenueImageChosen(event) {

    const file = event.target.files && event.target.files[0];
    if (!file) return;

    try {
        venueImageData = await resizeImageFile(file);
        venueImageRemoved = false;
        updateVenueImagePreview(venueImageData);
        saveVenueDraft();
    } catch (error) {
        venueImageData = "";
        event.target.value = "";
        showAdminToast(error.message, "error");
    }
}

function removeVenueImage() {

    venueImageData = "";
    venueImageRemoved = true;

    const input = $("venueImageFile");
    if (input) input.value = "";

    updateVenueImagePreview("");
}


async function saveVenue(event) {

    if (event) event.preventDefault();

    const venueId = getValue("editVenueId");

    const venue = {
        adminId: currentAdmin.adminId,
        venueId,
        venueName: getValue("venueName"),
        location: getValue("venueLocation"),
        capacity: Number(getValue("venueCapacity")),
        description: getValue("venueDescription"),
        facilities: getValue("venueFacilities"),
        imageUrl: venueImageRemoved ? "" : (window._venueExistingUrl || ""),
        status: getValue("venueStatus")
    };

    if (venueImageData) venue.imageData = venueImageData;

    if (!venue.venueName || !venue.location || venue.capacity < 1) {
        showAdminToast("Please complete the required venue fields.", "error");
        return;
    }

    const normalizeName = s => String(s || "").trim().replace(/\s+/g, " ").toLowerCase();

    const duplicate = adminVenues.find(item =>
        String(item.venueId) !== String(venueId || "") &&
        normalizeName(item.venueName) === normalizeName(venue.venueName)
    );

    if (duplicate) {
        showAdminToast("A venue named \"" + duplicate.venueName + "\" already exists.", "error");
        return;
    }

    const saveBtn = $("saveVenueBtn");
    const saveLabel = saveBtn ? saveBtn.textContent : "";

    if (saveBtn) {
        saveBtn.disabled = true;
        saveBtn.textContent = venueImageData ? "Uploading picture..." : "Saving...";
    }

    try {

        const action = venueId ? "adminUpdateVenue" : "adminAddVenue";

        const result = await adminAPI(action, venue);

        closeVenueModal();

        showAdminToast(
            result.message || (venueId
                ? "Venue updated successfully."
                : "Venue added successfully.")
        );

        await loadAdminVenues();

    } catch (error) {
        console.error(error);
    } finally {
        if (saveBtn) {
            saveBtn.disabled = false;
            saveBtn.textContent = saveLabel;
        }
    }
}


/* =========================================================
   13. EDIT VENUE
========================================================= */

function editVenue(venueId) {

    const venue = adminVenues.find(
        item => String(item.venueId) === String(venueId)
    );

    if (!venue) {
        showAdminToast("Venue not found.", "error");
        return;
    }

    setText("venueModalTitle", "Edit Venue");
    setText("saveVenueBtn", "Update Venue");

    setInput("editVenueId", venue.venueId);
    setInput("venueName", venue.venueName);
    setInput("venueLocation", venue.location);
    setInput("venueCapacity", venue.capacity);
    setInput("venueDescription", venue.description);
    setInput("venueFacilities", venue.facilities);
    resetVenueImage(venue.imageUrl);
    setInput("venueStatus", venue.status);

    showElement($("venueModal"));
}


/* =========================================================
   14. DELETE VENUE
========================================================= */

async function deleteVenue(venueId) {

    if (!(await uiConfirm(
        "This will permanently remove the venue. Venues with upcoming reservations cannot be deleted.",
        { title: "Delete this venue?", confirmText: "Delete", danger: true }
    ))) return;

    try {

        const result = await adminAPI("adminDeleteVenue", {
            adminId: currentAdmin.adminId,
            venueId
        });

        showAdminToast(result.message || "Venue deleted.");

        await loadAdminVenues();
        await loadAdminDashboard();

    } catch (error) {
        console.error(error);
    }
}


/* =========================================================
   15. USER ACCOUNTS
========================================================= */

async function loadAdminUsers() {

    const last = cached("adminGetUsers");
    if (last) {
        adminUsers = last.users || [];
        filterAdminUsers();
    }

    try {

        const result = await adminAPI("adminGetUsers", {
            adminId: currentAdmin.adminId
        });

        adminUsers = result.users || [];

        filterAdminUsers();

    } catch (error) {
        console.error(error);
    }
}

function renderAdminUsers(items) {

    const tbody = $("adminUsersTable");

    if (!tbody) return;

    if (!items.length) {
        tbody.innerHTML = `
            <tr>
                <td colspan="7">No registered users found.</td>
            </tr>
        `;

        return;
    }

    tbody.innerHTML = items.map(user => `
        <tr>

            <td>${escapeHTML(user.firstName)} ${escapeHTML(user.lastName)}</td>

            <td>${escapeHTML(user.email)}</td>

            <td>${escapeHTML(user.userType)}</td>

            <td>${escapeHTML(
                String(user.userType) === "Student Organization President"
                    ? (user.organization || "-")
                    : (user.department || "-")
            )}</td>

            <td>${escapeHTML(user.createdAt || "-")}</td>

            <td>
                <span class="status-badge ${statusClass(user.status)}">
                    ${escapeHTML(statusLabel(user.status))}
                </span>
            </td>

            <td>
                ${userActionButtons(user)}
            </td>

        </tr>
    `).join("");
}

function filterAdminUsers() {

    const search = getValue("userSearch").toLowerCase();
    const type = getValue("userTypeFilter").toLowerCase();
    const status = getValue("userStatusFilter").toLowerCase();

    const filtered = adminUsers.filter(user => {

        const fullName =
            `${user.firstName || ""} ${user.lastName || ""}`.toLowerCase();

        const email = String(user.email || "").toLowerCase();

        const organization = String(
            (user.organization || "") + " " + (user.department || "")
        ).toLowerCase();

        const matchesSearch =
            fullName.includes(search) ||
            email.includes(search) ||
            organization.includes(search);

        const matchesType =
            !type ||
            String(user.userType).toLowerCase() === type;

        const matchesStatus =
            !status ||
            normalizeStatus(user.status) === status;

        return matchesSearch && matchesType && matchesStatus;
    });

    renderAdminUsers(filtered);
}

function userActionButtons(user) {

    const id = escapeHTML(user.userId);
    const status = normalizeStatus(user.status);

    if (status === "pending") {
        return `
            <button class="small-btn" onclick="setUserStatus('${id}', 'Active')">Approve</button>
            <button class="small-btn danger" onclick="setUserStatus('${id}', 'Rejected')">Disapprove</button>
        `;
    }

    if (status === "active") {
        return `<button class="small-btn" onclick="setUserStatus('${id}', 'Inactive')">Deactivate</button>`;
    }

    if (status === "rejected") {
        return `<button class="small-btn" onclick="setUserStatus('${id}', 'Active')">Approve</button>`;
    }

    return `<button class="small-btn" onclick="setUserStatus('${id}', 'Active')">Activate</button>`;
}

async function setUserStatus(userId, newStatus) {

    const user = adminUsers.find(
        item => String(item.userId) === String(userId)
    );

    if (!user) return;

    const wasPending = normalizeStatus(user.status) === "pending";

    const title =
        newStatus === "Active" && wasPending ? "Approve this account?"
        : newStatus === "Rejected" ? "Disapprove this account?"
        : "Change account status?";

    const text =
        newStatus === "Active" && wasPending
            ? "Once approved, this user can log in to the portal."
        : newStatus === "Rejected"
            ? "This user will not be able to log in."
            : `This user's status will be changed to ${newStatus}.`;

    if (!(await uiConfirm(text, {
        title,
        confirmText: newStatus === "Rejected" ? "Disapprove" : "Yes, continue",
        danger: newStatus !== "Active"
    }))) {
        return;
    }

    try {

        const result = await adminAPI("adminToggleUserStatus", {
            adminId: currentAdmin.adminId,
            userId,
            status: newStatus
        });

        showAdminToast(result.message || "User status updated.");

        await loadAdminUsers();

    } catch (error) {
        console.error(error);
    }
}

// Kept so any old inline handler still works.
function toggleUserStatus(userId) {
    const user = adminUsers.find(item => String(item.userId) === String(userId));
    if (!user) return;
    setUserStatus(userId, normalizeStatus(user.status) === "active" ? "Inactive" : "Active");
}


/* =========================================================
   16. RESERVATION MANAGEMENT
========================================================= */

async function loadAdminReservations() {

    const last = cached("adminGetReservations");
    if (last) {
        adminReservations = last.reservations || [];
        updateReservationVenueFilter();
        filterAdminReservations();
        renderAdminCompleted();
    }

    try {

        const result = await adminAPI("adminGetReservations", {
            adminId: currentAdmin.adminId
        });

        adminReservations = result.reservations || [];

        // Fill the venue dropdown first, then show the list with the
        // saved search / status / venue filters applied.
        updateReservationVenueFilter();

        filterAdminReservations();

        renderAdminCompleted();

        const pending = adminReservations.filter(
            item => normalizeStatus(item.status) === "pending"
        ).length;

        setText("pendingReservationCount", pending);

        if (pending > 0) {
            showElement($("pendingReservationCount"));
        } else {
            hideElement($("pendingReservationCount"));
        }

    } catch (error) {
        console.error(error);
    }
}

// An approved reservation whose end time has passed counts as Completed.
function isCompleted(item) {

    if (normalizeStatus(item.status) !== "approved") return false;

    const date = String(item.eventDate).substring(0, 10);
    const now = new Date();

    const today = [
        now.getFullYear(),
        String(now.getMonth() + 1).padStart(2, "0"),
        String(now.getDate()).padStart(2, "0")
    ].join("-");

    if (date < today) return true;

    const hhmm =
        String(now.getHours()).padStart(2, "0") + ":" +
        String(now.getMinutes()).padStart(2, "0");

    return date === today && !!item.endTime && String(item.endTime) <= hhmm;
}

function displayReservationStatus(item) {
    return isCompleted(item) ? "Completed" : item.status;
}

function renderAdminCompleted() {

    const tbody = $("adminCompletedTable");

    if (!tbody) return;

    const search = getValue("completedSearch").toLowerCase();
    const venue = getValue("completedVenueFilter").toLowerCase();

    // Venue filter options
    const select = $("completedVenueFilter");
    if (select) {
        const current = select.value ||
            (window.getSavedFilter && window.getSavedFilter("completedVenueFilter")) || "";
        const names = [...new Set(
            adminReservations.filter(isCompleted).map(item => item.venueName).filter(Boolean)
        )].sort();
        select.innerHTML = `<option value="">All Venues</option>` +
            names.map(name => `<option value="${escapeHTML(name)}">${escapeHTML(name)}</option>`).join("");
        select.value = names.includes(current) ? current : "";
    }

    const items = adminReservations
        .filter(item => isCompleted(item))
        .filter(item =>
            [item.reservationId, item.requesterName, item.eventName, item.venueName]
                .join(" ").toLowerCase().includes(search) &&
            (!getValue("completedVenueFilter") || String(item.venueName).toLowerCase() === getValue("completedVenueFilter").toLowerCase())
        )
        .sort((a, b) => String(b.eventDate).localeCompare(String(a.eventDate)));

    if (!items.length) {
        tbody.innerHTML = `
            <tr>
                <td colspan="9">No completed events found.</td>
            </tr>
        `;
        return;
    }

    tbody.innerHTML = items.map(item => `
        <tr class="clickable-row" data-open-reservation="${escapeHTML(item.reservationId)}" tabindex="0">
            <td>${escapeHTML(item.reservationId)}</td>
            <td>${escapeHTML(item.requesterName)}</td>
            <td>${escapeHTML(item.eventName)}</td>
            <td>${escapeHTML(item.venueName)}</td>
            <td>${formatDate(item.eventDate)}</td>
            <td>${formatTime(item.startTime)} - ${formatTime(item.endTime)}</td>
            <td>${escapeHTML(item.expectedAttendees)}</td>
            <td><span class="status-badge status-completed">Completed</span></td>
            <td>
                <button
                    class="small-btn"
                    onclick="openReservationDetails('${escapeHTML(item.reservationId)}')"
                >
                    View
                </button>
            </td>
        </tr>
    `).join("");
}

function renderAdminReservations(items) {

    const tbody = $("adminReservationsTable");

    if (!tbody) return;

    if (!items.length) {
        tbody.innerHTML = `
            <tr>
                <td colspan="10">No reservations found.</td>
            </tr>
        `;

        return;
    }

    tbody.innerHTML = items.map(item => `
        <tr class="clickable-row ${normalizeStatus(item.status) === "pending" ? "row-pending" : ""}" data-open-reservation="${escapeHTML(item.reservationId)}" tabindex="0">

            <td>${escapeHTML(item.reservationId)}</td>

            <td>${escapeHTML(item.requesterName)}</td>

            <td>${escapeHTML(item.userType)}</td>

            <td>${escapeHTML(item.eventName)}</td>

            <td>${escapeHTML(item.venueName)}</td>

            <td>${formatDate(item.eventDate)}</td>

            <td>
                ${formatTime(item.startTime)}
                -
                ${formatTime(item.endTime)}
            </td>

            <td>${escapeHTML(item.expectedAttendees)}</td>

            <td>
                <span class="status-badge ${statusClass(displayReservationStatus(item))}">
                    ${escapeHTML(statusLabel(displayReservationStatus(item)))}
                </span>
                ${String(item.cancellationStatus).toLowerCase() === "pending" ? "<br><small>Cancellation requested</small>" : ""}
                ${Number(item.queueTotal) > 1 ? `<br><small class="queue-note${Number(item.queuePosition) === 1 ? " first" : ""}">Queue #${Number(item.queuePosition)} of ${Number(item.queueTotal)} for this time</small>` : ""}
            </td>

            <td class="row-actions">
                ${reservationRowButtons(item)}
            </td>

        </tr>
    `).join("");

    if (window.lucide) lucide.createIcons();
}

// Button in the Action column. Approving and disapproving are done
// inside the details window.
function reservationRowButtons(item) {

    const id = escapeHTML(item.reservationId);
    const cancelRequest = String(item.cancellationStatus).toLowerCase() === "pending";

    return cancelRequest
        ? `<button class="row-btn review" type="button" onclick="openReservationDetails('${id}')"><i data-lucide="alert-circle"></i> Review cancellation</button>`
        : `<button class="row-btn view" type="button" title="View details" onclick="openReservationDetails('${id}')"><i data-lucide="eye"></i> View</button>`;
}

function filterAdminReservations() {

    const search = getValue("reservationSearch").toLowerCase();
    const status = getValue("reservationStatusFilter").toLowerCase();
    const venue = getValue("reservationVenueFilter").toLowerCase();

    const filtered = adminReservations.filter(item => {

        const searchable = [
            item.reservationId,
            item.requesterName,
            item.eventName,
            item.venueName
        ].join(" ").toLowerCase();

        const matchesSearch = searchable.includes(search);

        const matchesStatus =
            !status ||
            (status === "completed"
                ? isCompleted(item)
                : (normalizeStatus(item.status) === status && !isCompleted(item)));

        const matchesVenue =
            !venue ||
            String(item.venueName).toLowerCase() === venue;

        return matchesSearch && matchesStatus && matchesVenue;
    });

    renderAdminReservations(filtered);
}

function updateReservationVenueFilter() {

    const select = $("reservationVenueFilter");

    if (!select) return;

    const currentValue = select.value ||
        (window.getSavedFilter && window.getSavedFilter("reservationVenueFilter")) || "";

    const venueNames = [
        ...new Set(
            adminVenues.map(venue => venue.venueName)
                .filter(Boolean)
                .concat(
                    adminReservations.map(item => item.venueName)
                        .filter(Boolean)
                )
        )
    ];

    select.innerHTML = `
        <option value="">All Venues</option>
        ${venueNames.map(name => `
            <option value="${escapeHTML(name.toLowerCase())}">
                ${escapeHTML(name)}
            </option>
        `).join("")}
    `;

    select.value = currentValue;
}


/* =========================================================
   17. RESERVATION DETAILS
========================================================= */

/* ---- Keep the reservation window open after a refresh ---- */

const RESERVATION_DRAFT_KEY = "uvReservationView";

function saveReservationDraft() {
    const modal = $("reservationModal");
    if (!selectedReservation || !modal || modal.classList.contains("hidden")) return;
    try {
        localStorage.setItem(RESERVATION_DRAFT_KEY, JSON.stringify({
            id: selectedReservation.reservationId,
            remarks: $("adminRemarks")?.value || ""
        }));
    } catch (error) { /* storage blocked */ }
}

function clearReservationDraft() {
    try { localStorage.removeItem(RESERVATION_DRAFT_KEY); } catch (error) { /* ignore */ }
}

async function restoreReservationDraft() {
    let draft = null;
    try { draft = JSON.parse(localStorage.getItem(RESERVATION_DRAFT_KEY)); } catch (error) { /* ignore */ }
    if (!draft) return;

    try {
        const result = await adminAPI("adminGetReservations", { adminId: currentAdmin.adminId }, { silent: true });
        adminReservations = result.reservations || [];
    } catch (error) {
        return;   // keep the draft and try again on the next refresh
    }

    if (!adminReservations.some(item => String(item.reservationId) === String(draft.id))) {
        clearReservationDraft();
        return;
    }

    openReservationDetails(draft.id);
    setInput("adminRemarks", draft.remarks);
    saveReservationDraft();
}

document.addEventListener("input", event => {
    if (event.target.id === "adminRemarks") saveReservationDraft();
});

function openReservationDetails(reservationId) {

    selectedReservation = adminReservations.find(
        item => String(item.reservationId) === String(reservationId)
    );

    if (!selectedReservation) {
        showAdminToast("Reservation not found.", "error");
        return;
    }

    const item = selectedReservation;

    setInput("selectedReservationId", item.reservationId);

    setText("detailReservationId", item.reservationId);
    setText("detailRequester", item.requesterName);
    setText("detailUserType", item.userType);
    setText("detailOrganization", item.organization || "-");
    setText("detailEventName", item.eventName);
    setText("detailEventType", item.eventType || "-");
    setText("detailVenue", item.venueName);
    setText("detailEventDate", formatDate(item.eventDate));

    setText(
        "detailEventTime",
        `${formatTime(item.startTime)} - ${formatTime(item.endTime)}`
    );

    setText("detailAttendees", item.expectedAttendees);
    setText("detailPurpose", item.purpose || "-");
    setText("detailStatus", statusLabel(displayReservationStatus(item)));

    setInput("adminRemarks", item.adminRemarks || "");

    const isPending = normalizeStatus(item.status) === "pending";

    const approveButton = $("approveReservationBtn");
    const rejectButton = $("rejectReservationBtn");

    if (approveButton) approveButton.disabled = !isPending;
    if (rejectButton) rejectButton.disabled = !isPending;

    // Cancellation request from the user (waiting for admin decision)
    const cancelPending = String(item.cancellationStatus || "").toLowerCase() === "pending";
    const cancelBox = $("cancellationBox");
    if (cancelBox) cancelBox.classList.toggle("hidden", !item.cancellationStatus);
    setText("detailCancellation",
        item.cancellationStatus
            ? `${statusLabel(item.cancellationStatus)}: ${item.cancellationReason || "-"}`
            : "");
    ["approveCancellationBtn", "rejectCancellationBtn"].forEach(id => {
        const b = $(id);
        if (b) b.classList.toggle("hidden", !cancelPending);
    });
    [approveButton, rejectButton].forEach(b => {
        if (b) b.classList.toggle("hidden", cancelPending);
    });

    // Admin can cancel a pending or approved reservation directly.
    const cancellable = ["pending", "approved"].includes(normalizeStatus(item.status)) && !cancelPending && !isCompleted(item);
    $("cancelReservationBtn")?.classList.toggle("hidden", !cancellable);

    showElement($("reservationModal"));
    saveReservationDraft();
}

function closeReservationDetails() {

    hideElement($("reservationModal"));
    clearReservationDraft();

    selectedReservation = null;
}


/* =========================================================
   18. APPROVE RESERVATION
========================================================= */

async function approveReservation() {

    if (!selectedReservation) return;

    if (normalizeStatus(selectedReservation.status) !== "pending") {
        showAdminToast("Only pending reservations can be approved.", "error");
        return;
    }

    const ahead = Math.max(0, Number(selectedReservation.queuePosition || 1) - 1);

    const confirmText = ahead > 0
        ? `${ahead} earlier request(s) for this venue and time are ahead in the queue. Approve this one anyway? The other requests for this time will be disapproved.`
        : "The requester will be notified right away. Other pending requests for the same time will be disapproved.";

    if (!(await uiConfirm(confirmText, { title: "Approve this reservation?", confirmText: "Approve" }))) return;

    try {

        const result = await adminAPI("adminApproveReservation", {
            adminId: currentAdmin.adminId,
            reservationId: selectedReservation.reservationId,
            adminRemarks: getValue("adminRemarks")
        });

        closeReservationDetails();

        showAdminToast(
            result.message || "Reservation approved successfully."
        );

        await refreshAdminData();

    } catch (error) {
        console.error(error);
    }
}


/* =========================================================
   18B. ADMIN CANCELS A RESERVATION
========================================================= */

async function cancelReservationByAdmin() {

    if (!selectedReservation) return;

    if (!["pending", "approved"].includes(normalizeStatus(selectedReservation.status))) {
        showAdminToast("Only pending or approved reservations can be cancelled.", "error");
        return;
    }

    const remarks = getValue("adminRemarks");

    if (!remarks) {
        showAdminToast("Please enter the reason for cancelling in Admin Remarks.", "error");
        $("adminRemarks")?.focus();
        return;
    }

    if (!(await uiConfirm("The requester will be notified with your reason.", { title: "Cancel this reservation?", confirmText: "Cancel Reservation", danger: true }))) return;

    try {

        const result = await adminAPI("adminCancelReservation", {
            adminId: currentAdmin.adminId,
            reservationId: selectedReservation.reservationId,
            adminRemarks: remarks
        });

        closeReservationDetails();

        showAdminToast(result.message || "Reservation cancelled.");

        await refreshAdminData();

    } catch (error) {
        console.error(error);
    }
}


/* =========================================================
   19. REJECT RESERVATION
========================================================= */

async function rejectReservation() {

    if (!selectedReservation) return;

    if (normalizeStatus(selectedReservation.status) !== "pending") {
        showAdminToast("Only pending reservations can be disapproved.", "error");
        return;
    }

    const remarks = getValue("adminRemarks");

    if (!remarks) {
        showAdminToast(
            "Please enter a reason for disapproving the reservation.",
            "error"
        );
        $("adminRemarks")?.focus();
        return;
    }

    if (!(await uiConfirm("The requester will be notified with your reason.", { title: "Disapprove this reservation?", confirmText: "Disapprove", danger: true }))) return;

    try {

        const result = await adminAPI("adminRejectReservation", {
            adminId: currentAdmin.adminId,
            reservationId: selectedReservation.reservationId,
            adminRemarks: remarks
        });

        closeReservationDetails();

        showAdminToast(
            result.message || "Reservation disapproved."
        );

        await refreshAdminData();

    } catch (error) {
        console.error(error);
    }
}


async function reviewCancellation(decision) {

    if (!selectedReservation) return;

    const approve = decision === "approve";

    if (!(await uiConfirm(
        "The requester will be notified.",
        {
            title: approve ? "Approve this cancellation?" : "Keep this reservation?",
            confirmText: approve ? "Approve Cancellation" : "Keep Reservation",
            danger: approve
        }
    ))) return;

    try {

        const result = await adminAPI("adminReviewCancellation", {
            adminId: currentAdmin.adminId,
            reservationId: selectedReservation.reservationId,
            decision,
            adminRemarks: getValue("adminRemarks")
        });

        closeReservationDetails();

        showAdminToast(result.message || "Cancellation reviewed.");

        await refreshAdminData();

    } catch (error) {
        console.error(error);
    }
}


/* =========================================================
   20. REFRESH ADMIN DATA
========================================================= */

async function refreshAdminData() {

    await Promise.all([
        loadAdminDashboard(),
        loadAdminReservations(),
        loadAdminVenues()
    ]);
}


/* =========================================================
   21. ADMIN CALENDAR
========================================================= */

async function loadAdminCalendar() {

    try {

        const result = await adminAPI("adminGetReservations", {
            adminId: currentAdmin.adminId
        });

        adminReservations = result.reservations || [];

        renderAdminCalendar();

    } catch (error) {
        console.error(error);
    }
}

/* ---------- ongoing schedule ---------- */

function nowHHMM() {
    const n = new Date();
    return String(n.getHours()).padStart(2, "0") + ":" + String(n.getMinutes()).padStart(2, "0");
}

// Approved event that is happening right now.
function isOngoing(item) {
    const t = nowHHMM();
    return normalizeStatus(item.status) === "approved" &&
        String(item.eventDate).slice(0, 10) === localDateString() &&
        String(item.startTime) <= t && t < String(item.endTime);
}

// Class used for the calendar color: approved becomes reserved/completed.
function calendarPhase(item) {
    if (isCompleted(item)) return "completed";
    return normalizeStatus(item.status);
}

function calendarStatusLabel(item) {
    if (isCompleted(item)) return "Completed";
    if (normalizeStatus(item.status) === "approved") return "Reserved";
    return statusLabel(item.status);
}

function renderAdminTodayPanel() {

    const panel = $("adminTodayPanel");

    if (!panel) return;

    const t = nowHHMM();
    const today = localDateString();

    const items = adminReservations
        .filter(item =>
            normalizeStatus(item.status) === "approved" &&
            String(item.eventDate).slice(0, 10) === today
        )
        .sort((a, b) => String(a.startTime).localeCompare(String(b.startTime)));

    const phase = item => isOngoing(item) ? "ongoing" : (String(item.endTime) <= t ? "done" : "upcoming");
    const labels = { ongoing: "Ongoing now", upcoming: "Upcoming", done: "Finished" };
    const ongoingCount = items.filter(isOngoing).length;

    panel.innerHTML = `
        <div class="today-head">
            <h3>Today's Schedule</h3>
            <span class="today-sub">${escapeHTML(formatDate(today))} &middot; ${ongoingCount ? ongoingCount + " ongoing now" : "nothing ongoing right now"}</span>
        </div>
        ${items.length ? `<div class="today-list">${items.map(item => `
            <div class="today-item ${phase(item)}" data-calendar-event="${escapeHTML(item.reservationId)}" role="button" tabindex="0">
                <span class="today-time">${escapeHTML(formatTime(item.startTime))} - ${escapeHTML(formatTime(item.endTime))}</span>
                <span class="today-info"><strong>${escapeHTML(item.eventName)}</strong><small>${escapeHTML(item.venueName)} &middot; ${escapeHTML(item.requesterName)}</small></span>
                <span class="today-badge ${phase(item)}">${labels[phase(item)]}</span>
            </div>`).join("")}</div>`
        : `<p class="today-empty">No approved events are scheduled for today.</p>`}
    `;
}

function renderAdminCalendar() {

    const container = $("adminCalendarGrid");

    if (!container) return;

    renderAdminTodayPanel();

    const statusFilter = getValue("calendarStatusFilter");

    const year = calendarDate.getFullYear();
    const month = calendarDate.getMonth();

    const firstDay = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();

    setText(
        "calendarMonth",
        calendarDate.toLocaleDateString("en-PH", {
            month: "long",
            year: "numeric"
        })
    );

    const headings = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

    let html = headings.map(day => `
        <div class="calendar-day-heading">${day}</div>
    `).join("");

    for (let i = 0; i < firstDay; i++) {
        html += `<div class="calendar-day empty"></div>`;
    }

    for (let day = 1; day <= daysInMonth; day++) {

        const dateString = [
            year,
            String(month + 1).padStart(2, "0"),
            String(day).padStart(2, "0")
        ].join("-");

        const dayReservations = adminReservations
            .filter(item =>
                String(item.eventDate).slice(0, 10) === dateString &&
                ["approved", "pending", "cancelled", "rejected"].includes(normalizeStatus(item.status)) &&
                (
                    !statusFilter ||
                    (statusFilter === "reserved"
                        ? calendarPhase(item) === "approved"
                        : statusFilter === "ongoing"
                            ? isOngoing(item)
                            : calendarPhase(item) === statusFilter)
                )
            )
            .sort((a, b) => String(a.startTime).localeCompare(String(b.startTime)));

        const isToday = dateString === localDateString();

        html += `
            <div class="calendar-day${isToday ? " today" : ""}">
                <span>${day}</span>

                ${dayReservations.map(item => `
                    <div class="calendar-event ${calendarPhase(item)}${isOngoing(item) ? " ongoing" : ""}"
                         data-calendar-event="${escapeHTML(item.reservationId)}"
                         role="button" tabindex="0"
                         title="${escapeHTML(item.eventName)} | ${escapeHTML(item.venueName)} | ${escapeHTML(formatTime(item.startTime))} - ${escapeHTML(formatTime(item.endTime))} | ${escapeHTML(calendarStatusLabel(item))}">
                        <span class="ev-time">${escapeHTML(formatTime(item.startTime))} - ${escapeHTML(formatTime(item.endTime))}</span>
                        <span class="ev-title">${escapeHTML(item.eventName)}</span>
                        <span class="ev-venue">${escapeHTML(item.venueName)}</span>
                    </div>
                `).join("")}

            </div>
        `;
    }

    container.innerHTML = html;
}

function localDateString(date = new Date()) {
    return [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, "0"),
        String(date.getDate()).padStart(2, "0")
    ].join("-");
}

// Click an event on the calendar to open its details.
document.addEventListener("click", event => {
    const target = event.target.closest("[data-calendar-event]");
    if (target) openReservationDetails(target.dataset.calendarEvent);
});

function changeCalendarMonth(direction) {

    calendarDate = new Date(
        calendarDate.getFullYear(),
        calendarDate.getMonth() + direction,
        1
    );

    renderAdminCalendar();
}


/* =========================================================
   22. ADMIN NOTIFICATIONS
========================================================= */

async function loadAdminNotifications() {

    // Show what we already have instantly, then refresh.
    if (adminNotifications.length) {
        renderAdminNotifications(adminNotifications);
    }

    try {

        const result = await adminAPI("adminGetNotifications", {
            adminId: currentAdmin.adminId
        });

        adminNotifications = result.notifications || [];

        renderAdminNotifications(adminNotifications);

        updateAdminNotificationCount();

    } catch (error) {
        console.error(error);
    }
}

function setAdminNotificationView(view) {

    adminNotificationView = view;

    document.querySelectorAll("[data-notif-view]").forEach(button => {
        button.classList.toggle("active", button.dataset.notifView === view);
    });

    renderAdminNotifications(adminNotifications);
}

/* ---------- notification look (type icon, time, day groups) ---------- */

function notifKind(title) {
  const t = String(title || "").toLowerCase();
  if (/disapprov|reject/.test(t)) return { cls: "bad", icon: "x-circle" };
  if (/approved|verified|reopened/.test(t)) return { cls: "good", icon: "check-circle" };
  if (/cancel/.test(t)) return { cls: "muted", icon: "ban" };
  if (/request|awaiting|waiting|queue|new /.test(t)) return { cls: "warn", icon: "clock" };
  if (/message|reply/.test(t)) return { cls: "info", icon: "message-circle" };
  if (/account|status|portal/.test(t)) return { cls: "info", icon: "shield-check" };
  return { cls: "info", icon: "bell" };
}

// { label: "5 min ago" | "2:30 PM" | "Dec 10, 2:30 PM", day: "yyyy-mm-dd" }
function notifWhen(createdAt) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(String(createdAt || ""));
  if (!m) return { label: String(createdAt || ""), day: "" };

  const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  const minutes = Math.floor((Date.now() - d.getTime()) / 60000);
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  const day = m[1] + "-" + m[2] + "-" + m[3];
  const sameDay = d.toDateString() === new Date().toDateString();

  let label;
  if (minutes < 1) label = "Just now";
  else if (minutes < 60) label = minutes + " min ago";
  else if (sameDay) label = time;
  else label = d.toLocaleDateString("en-US", { month: "short", day: "numeric" }) + ", " + time;

  return { label, day };
}

function notifDayLabel(day) {
  if (!day) return "Earlier";
  const now = new Date();
  const pad = n => String(n).padStart(2, "0");
  const key = dt => dt.getFullYear() + "-" + pad(dt.getMonth() + 1) + "-" + pad(dt.getDate());
  const yesterday = new Date(now.getTime() - 86400000);
  if (day === key(now)) return "Today";
  if (day === key(yesterday)) return "Yesterday";
  return formatDate(day);
}

function renderAdminNotifications(allItems) {

    const container = $("adminNotificationsList");

    if (!container) return;

    const archivedView = adminNotificationView === "archived";
    const unreadOnly = (window.notifFilter || "all") === "unread";

    const all = allItems.filter(item => !!item.isArchived === archivedView);
    const items = unreadOnly ? all.filter(item => !item.isRead) : all;
    const unreadCount = all.filter(item => !item.isRead).length;

    if (!items.length) {
        container.innerHTML = `
            <div class="empty-state notif-empty">
                <span class="notif-empty-icon"><i data-lucide="${archivedView ? "archive" : "bell-off"}"></i></span>
                <strong>${archivedView ? "No archived notifications" : unreadOnly ? "You are all caught up" : "No notifications yet"}</strong>
                <p>${archivedView ? "Notifications you archive are kept here." : unreadOnly ? "There is nothing unread right now." : "New requests and updates will show up here."}</p>
            </div>
        `;

        if (window.lucide) lucide.createIcons();

        return;
    }

    let html = `<div class="notif-summary">${unreadCount ? `<strong>${unreadCount} unread</strong> &middot; ` : ""}${all.length} ${archivedView ? "archived" : "total"}</div>`;
    let day = null;

    items.forEach(item => {

        const id = escapeHTML(item.notificationId);
        const kind = notifKind(item.title);
        const when = notifWhen(item.createdAt);

        if (when.day !== day) {
            day = when.day;
            html += `<div class="notif-day">${escapeHTML(notifDayLabel(day))}</div>`;
        }

        html += `
        <article class="notif-card kind-${kind.cls}${item.isRead ? "" : " unread"}">

            <span class="notif-icon"><i data-lucide="${kind.icon}"></i></span>

            <div class="notif-body">

                <div class="notif-top">
                    <strong>${escapeHTML(item.title || "Notification")}</strong>
                    ${item.isRead ? "" : `<span class="notif-dot" title="Unread"></span>`}
                    <span class="notif-time">${escapeHTML(when.label)}</span>
                </div>

                <p>${escapeHTML(item.message)}</p>

            </div>

            <div class="notif-actions">

                ${item.isRead || archivedView ? "" : `
                    <button class="notif-btn" type="button" title="Mark as read" aria-label="Mark as read"
                        onclick="markAdminNotificationRead('${id}')"><i data-lucide="check"></i></button>
                `}

                ${archivedView ? `
                    <button class="notif-btn" type="button" title="Restore" aria-label="Restore"
                        onclick="archiveAdminNotification('${id}', false)"><i data-lucide="rotate-ccw"></i></button>
                ` : `
                    <button class="notif-btn" type="button" title="Archive" aria-label="Archive"
                        onclick="archiveAdminNotification('${id}', true)"><i data-lucide="archive"></i></button>
                `}

                <button class="notif-btn danger" type="button" title="Delete" aria-label="Delete"
                    onclick="deleteAdminNotification('${id}')"><i data-lucide="trash-2"></i></button>

            </div>

        </article>
        `;
    });

    container.innerHTML = html;

    if (window.lucide) lucide.createIcons();
}

function updateAdminNotificationCount() {

    adminUnreadCount = adminNotifications.filter(
        item => !item.isRead && !item.isArchived
    ).length;

    applyAdminUnreadBadge();
}

function applyAdminUnreadBadge() {

    setText("adminNotificationCount", adminUnreadCount);

    if (adminUnreadCount > 0) {
        showElement($("adminNotificationCount"));
    } else {
        hideElement($("adminNotificationCount"));
    }
}

// Updates the list on screen right away, then tells the server.
async function adminNotificationAction(action, notificationId, change, message) {

    const before = adminNotifications;

    adminNotifications = change(adminNotifications);
    renderAdminNotifications(adminNotifications);
    updateAdminNotificationCount();

    try {

        const result = await adminAPI(action, {
            adminId: currentAdmin.adminId,
            notificationId
        });

        showAdminToast(result.message || message);

    } catch (error) {

        console.error(error);

        // Put things back if the server said no.
        adminNotifications = before;
        renderAdminNotifications(adminNotifications);
        updateAdminNotificationCount();
    }
}

function markAdminNotificationRead(notificationId) {

    return adminNotificationAction(
        "adminMarkNotificationRead",
        notificationId,
        list => list.map(item =>
            item.notificationId === notificationId
                ? { ...item, isRead: true }
                : item
        ),
        "Notification marked as read."
    );
}

function archiveAdminNotification(notificationId, archive) {

    return adminNotificationAction(
        archive ? "adminArchiveNotification" : "adminUnarchiveNotification",
        notificationId,
        list => list.map(item =>
            item.notificationId === notificationId
                ? { ...item, isArchived: archive, isRead: archive ? true : item.isRead }
                : item
        ),
        archive ? "Notification archived." : "Notification restored."
    );
}

async function deleteAdminNotification(notificationId) {

    if (!(await uiConfirm(
        "This notification will be permanently removed.",
        { title: "Delete notification?", confirmText: "Delete", danger: true }
    ))) return;

    return adminNotificationAction(
        "adminDeleteNotification",
        notificationId,
        list => list.filter(item => item.notificationId !== notificationId),
        "Notification deleted."
    );
}

async function archiveReadAdminNotifications() {

    return adminNotificationAction(
        "adminArchiveReadNotifications",
        "",
        list => list.map(item =>
            item.isRead ? { ...item, isArchived: true } : item
        ),
        "Read notifications archived."
    );
}

async function markAllAdminNotificationsRead() {

    try {

        const result = await adminAPI("adminMarkAllNotificationsRead", {
            adminId: currentAdmin.adminId
        });

        showAdminToast(result.message || "All notifications marked as read.");

        await loadAdminNotifications();

    } catch (error) {
        console.error(error);
    }
}


/* =========================================================
   23. REPORTS
========================================================= */

// Data of the report currently shown (used by Save as PDF).
let lastReport = null;

// The chosen period as a date range, or null while it is incomplete.
function reportRange() {
    const period = getValue("reportPeriod") || "all";

    if (period === "date") {
        const day = getValue("reportDate");
        return day ? { startDate: day, endDate: day, label: formatDate(day) } : null;
    }

    if (period === "month") {
        const month = getValue("reportMonth");
        if (!/^\d{4}-\d{2}$/.test(month)) return null;
        const label = new Date(month + "-01T00:00:00").toLocaleDateString("en-US", { month: "long", year: "numeric" });
        return { startDate: month + "-01", endDate: month + "-31", label };
    }

    if (period === "year") {
        const year = getValue("reportYear");
        if (!/^\d{4}$/.test(year)) return null;
        return { startDate: year + "-01-01", endDate: year + "-12-31", label: "Year " + year };
    }

    return { startDate: "", endDate: "", label: "All dates" };
}

function matchesReportStatus(item, status) {
    if (!status) return true;
    if (status === "completed") return isCompleted(item);
    if (status === "reserved") return normalizeStatus(item.status) === "approved" && !isCompleted(item);
    return normalizeStatus(item.status) === status;
}

function onReportFilterChange() {
    const period = getValue("reportPeriod");
    $("reportDateField").hidden = period !== "date";
    $("reportMonthField").hidden = period !== "month";
    $("reportYearField").hidden = period !== "year";
    if (period === "year" && !getValue("reportYear")) $("reportYear").value = new Date().getFullYear();

    lastReport = null;   // never save a report that does not match the filters
    if (reportRange()) generateAdminReport();
}

async function generateAdminReport() {

    const range = reportRange();

    if (!range) {
        showAdminToast("Choose the date, month or year first.", "error");
        return;
    }

    const { startDate, endDate } = range;
    const status = getValue("reportStatus");
    const statusName = $("reportStatus").selectedOptions[0].textContent;

    try {

        const result = await adminAPI("adminGenerateReport", {
            adminId: currentAdmin.adminId,
            startDate,
            endDate
        });

        const rows = (result.reservations || []).filter(item => matchesReportStatus(item, status));

        // Reserved = approved and still upcoming. Completed = approved and finished.
        const reserved = rows.filter(item => normalizeStatus(item.status) === "approved" && !isCompleted(item));
        const completed = rows.filter(isCompleted);

        const people = list => list.reduce((total, item) => total + Number(item.expectedAttendees || 0), 0);

        const report = {
            totalReservations: rows.length,
            reserved: reserved.length,
            completed: completed.length,
            rejected: rows.filter(item => normalizeStatus(item.status) === "rejected").length,
            reservedAttendees: people(reserved),
            completedAttendees: people(completed),
            totalAttendees: people(reserved) + people(completed)
        };

        setText("reportTotalReservations", report.totalReservations);
        setText("reportReserved", report.reserved);
        setText("reportCompleted", report.completed);
        setText("reportRejected", report.rejected);
        setText("reportAttendees", report.totalAttendees);

        renderReportTable(rows);

        lastReport = {
            summary: report,
            rows,
            period: range.label,
            status: statusName
        };

        showAdminToast("Report generated successfully.");

    } catch (error) {
        console.error(error);
    }
}

// Splits report rows into separate groups.
function groupReportRows(items) {

    return [
        {
            title: "Reserved (Upcoming)",
            rows: items.filter(item => normalizeStatus(item.status) === "approved" && !isCompleted(item))
        },
        {
            title: "Completed Events",
            rows: items.filter(isCompleted)
        },
        {
            title: "Pending, Disapproved and Cancelled",
            rows: items.filter(item => ["pending", "rejected", "cancelled"].includes(normalizeStatus(item.status)))
        }
    ].filter(group => group.rows.length);

}

function renderReportTable(items) {

    const tbody = $("reportTableBody");

    if (!tbody) return;

    if (!items.length) {
        tbody.innerHTML = `
            <tr>
                <td colspan="7">No reservation records found.</td>
            </tr>
        `;

        return;
    }

    tbody.innerHTML = groupReportRows(items).map(group => `
        <tr class="report-group">
            <td colspan="7">${escapeHTML(group.title)} (${group.rows.length})</td>
        </tr>
        ${group.rows.map(item => `
        <tr>
            <td>${escapeHTML(item.reservationId)}</td>
            <td>${escapeHTML(item.eventName)}</td>
            <td>${escapeHTML(item.requesterName)}</td>
            <td>${escapeHTML(item.venueName)}</td>
            <td>${formatDate(item.eventDate)}</td>
            <td>${escapeHTML(item.expectedAttendees)}</td>
            <td>
                <span class="status-badge ${statusClass(isCompleted(item) ? "Completed" : item.status)}">
                    ${escapeHTML(isCompleted(item) ? "Completed" : (normalizeStatus(item.status) === "approved" ? "Reserved" : statusLabel(item.status)))}
                </span>
            </td>
        </tr>`).join("")}
    `).join("");
}


/* =========================================================
   24. SAVE REPORT AS PDF
========================================================= */

function exportAdminReport() {

    if (!lastReport || !lastReport.rows.length) {
        showAdminToast("Generate a report with records first.", "error");
        return;
    }

    const jsPDF = window.jspdf && window.jspdf.jsPDF;

    if (!jsPDF) {
        showAdminToast("The PDF tool could not load. Check your internet connection and refresh the page.", "error");
        return;
    }

    const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });

    if (typeof doc.autoTable !== "function") {
        showAdminToast("The PDF table tool could not load. Refresh the page and try again.", "error");
        return;
    }

    const pageWidth = doc.internal.pageSize.getWidth();
    const summary = lastReport.summary || {};


    const generated = new Date().toLocaleString("en-PH", {
        year: "numeric", month: "long", day: "numeric",
        hour: "2-digit", minute: "2-digit"
    });

    doc.setFont("helvetica", "bold");
    doc.setFontSize(16);
    doc.text("University Event Venue Reservation Report", pageWidth / 2, 40, { align: "center" });

    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    doc.text(`Period: ${lastReport.period}     Status: ${lastReport.status}`, 40, 66);
    doc.text(`Generated: ${generated}`, 40, 80);
    doc.text(
        `Generated by: ${(currentAdmin && currentAdmin.adminName) || "Administrator"}`,
        40, 94
    );

    doc.setFont("helvetica", "bold");
    doc.text(
        `Total: ${summary.totalReservations ?? 0}     ` +
        `Reserved: ${summary.reserved ?? 0}     ` +
        `Completed: ${summary.completed ?? 0}     ` +
        `Disapproved: ${summary.rejected ?? 0}     ` +
        `Attendees (reserved + completed): ${summary.totalAttendees ?? 0}`,
        40, 114
    );

    // Reserved and completed are printed in separate sections.
    let y = 130;

    groupReportRows(lastReport.rows).forEach(group => {

        if (y > doc.internal.pageSize.getHeight() - 120) {
            doc.addPage();
            y = 50;
        }

        doc.setFont("helvetica", "bold");
        doc.setFontSize(12);
        doc.text(`${group.title} (${group.rows.length})`, 40, y);

        const showStatus = group.title.startsWith("Pending");

        doc.autoTable({
            startY: y + 8,
            head: [["Request ID", "Event", "Requester", "Venue", "Date", "Time", "Attendees"]
                .concat(showStatus ? ["Status"] : [])],
            body: group.rows.map(item => [
                item.reservationId,
                item.eventName,
                item.requesterName,
                item.venueName,
                item.eventDate,
                `${item.startTime || ""} - ${item.endTime || ""}`,
                item.expectedAttendees
            ].concat(showStatus ? [statusLabel(item.status)] : [])),
            styles: { fontSize: 9, cellPadding: 4 },
            headStyles: { fillColor: [31, 94, 70], textColor: 255 },
            alternateRowStyles: { fillColor: [244, 247, 245] },
            didDrawPage: () => {
                const h = doc.internal.pageSize.getHeight();
                doc.setFontSize(8);
                doc.setFont("helvetica", "normal");
                doc.text(
                    `Page ${doc.internal.getNumberOfPages()}`,
                    pageWidth - 40, h - 20, { align: "right" }
                );
            }
        });

        y = doc.lastAutoTable.finalY + 28;

    });

    doc.save(reportFileName("pdf"));

    showAdminToast("Report saved as PDF.");
}


function reportFileName(extension) {
    const part = `${lastReport.status}_${lastReport.period}`.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, "");
    return `Venue_Report_${part}.${extension}`;
}

function reportTable() {
    const head = ["Request ID", "Event", "Requester", "Venue", "Date", "Time", "Attendees", "Status"];
    const body = lastReport.rows.map(item => [
        item.reservationId, item.eventName, item.requesterName, item.venueName, item.eventDate,
        `${formatTime(item.startTime)} - ${formatTime(item.endTime)}`, item.expectedAttendees,
        isCompleted(item) ? "Completed" : (normalizeStatus(item.status) === "approved" ? "Reserved" : statusLabel(item.status))
    ]);
    return [head, ...body];
}

function downloadReport(content, type, extension) {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob(["\ufeff" + content], { type }));
    link.download = reportFileName(extension);
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function exportReportFile(kind) {
    if (!lastReport || !lastReport.rows.length) {
        showAdminToast("Generate a report with records first.", "error");
        return;
    }

    if (kind === "csv") {
        // A leading quote stops Excel from running text as a formula.
        const cell = value => `"${String(value ?? "").replace(/^[=+\-@]/, "'$&").replace(/"/g, '""')}"`;
        downloadReport(reportTable().map(row => row.map(cell).join(",")).join("\r\n"), "text/csv;charset=utf-8", "csv");
    } else {
        const rows = reportTable().map((row, i) =>
            `<tr>${row.map(v => `<${i ? "td" : "th"}>${escapeHTML(v)}</${i ? "td" : "th"}>`).join("")}</tr>`).join("");
        downloadReport(`<html><head><meta charset="utf-8"></head><body>
            <h2>University Event Venue Reservation Report</h2>
            <p>Period: ${escapeHTML(lastReport.period)}<br>Status: ${escapeHTML(lastReport.status)}</p>
            <table border="1" cellspacing="0" cellpadding="4">${rows}</table></body></html>`, "application/msword", "doc");
    }

    showAdminToast("Report saved.");
}


/* =========================================================
   24B. CREATE ACCOUNT (admin portal)
========================================================= */

function openAccountModal() {
    $("accountForm")?.reset();
    toggleAccountFields();
    showElement($("accountModal"));
    $("accountFirstName")?.focus();
}

function closeAccountModal() {
    hideElement($("accountModal"));
}

// Organization / department / contact are only for user accounts.
function toggleAccountFields() {
    const isAdmin = getValue("accountType") === "Administrator";
    $("accountUserFields")?.classList.toggle("hidden", isAdmin);
}

async function saveAccount(event) {

    event.preventDefault();

    const button = $("saveAccountBtn");
    const label = button ? button.textContent : "";

    if (button) { button.disabled = true; button.textContent = "Creating..."; }

    try {

        const result = await adminAPI("adminCreateAccount", {
            adminId: currentAdmin.adminId,
            accountType: getValue("accountType"),
            firstName: getValue("accountFirstName"),
            lastName: getValue("accountLastName"),
            email: getValue("accountEmail"),
            password: $("accountPassword").value,
            organization: getValue("accountOrganization"),
            department: getValue("accountDepartment"),
            contactNumber: getValue("accountContact")
        });

        closeAccountModal();

        showAdminToast(result.message || "Account created.");

        await loadAdminUsers();

    } catch (error) {
        console.error(error);
    } finally {
        if (button) { button.disabled = false; button.textContent = label; }
    }
}


/* =========================================================
   24C. MESSAGES (live chat with users)
========================================================= */

let adminConversations = [];
let activeChatUserId = "";
let adminChatSignature = "";
let adminConvSignature = "";
let lastAdminUnread = -1;      // -1 = not known yet (no toast on first load)
let adminChatTick = 0;

function setAdminMessageBadge(count) {

    const badge = $("adminMessageBadge");

    if (!badge) return;

    badge.textContent = count;
    badge.classList.toggle("hidden", !count);

}

function chatClock(createdAt) {
    return formatTime(String(createdAt || "").substring(11, 16));
}

function chatDayLabel(createdAt) {

    const day = String(createdAt || "").substring(0, 10);

    return day === localDateString()
        ? chatClock(createdAt)
        : formatDate(day);

}

function initials(name) {
    return String(name || "?")
        .split(/\s+/).filter(Boolean).slice(0, 2)
        .map(part => part[0].toUpperCase()).join("");
}

function updateAdminUnread(count, onPage) {

    if (!onPage && lastAdminUnread >= 0 && count > lastAdminUnread) {
        showAdminToast("You have a new message from a user.");
    }

    lastAdminUnread = count;
    setAdminMessageBadge(count);

}

async function loadAdminConversations() {

    const result = await adminAPI(
        "adminGetConversations",
        { adminId: currentAdmin.adminId },
        { silent: true }
    );

    adminConversations = result.conversations || [];

    updateAdminUnread(result.unread || 0, true);

    const signature = JSON.stringify(
        adminConversations.map(c => [c.userId, c.lastAt, c.unread])
    ) + getValue("convSearch");

    if (signature !== adminConvSignature) {
        adminConvSignature = signature;
        renderConversationList();
    }

}

function renderConversationList() {

    const list = $("conversationList");

    if (!list) return;

    const search = getValue("convSearch").toLowerCase();

    const items = adminConversations.filter(c =>
        `${c.name} ${c.lastMessage} ${c.organization}`.toLowerCase().includes(search)
    );

    if (!items.length) {
        list.innerHTML = `<p class="conv-empty">${adminConversations.length ? "No matching conversations." : "No messages yet."}</p>`;
        return;
    }

    list.innerHTML = items.map(c => `
        <button type="button" class="conv-item${c.userId === activeChatUserId ? " active" : ""}" data-conv-user="${escapeHTML(c.userId)}">
            <span class="conv-avatar">${escapeHTML(initials(c.name))}</span>
            <span class="conv-info">
                <strong>${escapeHTML(c.name)}</strong>
                <small>${c.lastSender === "Admin" ? "You: " : ""}${escapeHTML(c.lastMessage)}</small>
            </span>
            <span class="conv-side">
                <small>${escapeHTML(chatDayLabel(c.lastAt))}</small>
                ${c.unread ? `<span class="conv-unread">${c.unread}</span>` : ""}
            </span>
        </button>
    `).join("");

}

async function openAdminConversation(userId) {

    activeChatUserId = userId;
    adminChatSignature = "";

    $("adminChatForm")?.classList.remove("hidden");

    renderConversationList();

    await loadAdminThread();

    $("adminChatInput")?.focus();

}

async function loadAdminThread() {

    if (!activeChatUserId) return;

    const result = await adminAPI(
        "adminGetMessages",
        { adminId: currentAdmin.adminId, userId: activeChatUserId },
        { silent: true }
    );

    renderAdminThread(result.user, result.messages || []);

    // Opening a conversation marks the user's messages as read.
    if ((result.messages || []).some(m => m.senderType === "User" && !m.seen)) {

        await adminAPI(
            "adminMarkMessagesRead",
            { adminId: currentAdmin.adminId, userId: activeChatUserId },
            { silent: true }
        );

        adminConvSignature = "";
        await loadAdminConversations();

    }

}

function renderAdminThread(user, messages) {

    const box = $("adminChatMessages");

    if (!box) return;

    const last = messages[messages.length - 1];
    const lastOwn = [...messages].reverse().find(m => m.senderType === "Admin");
    const signature = activeChatUserId + ":" + messages.length + ":" + (last ? last.messageId : "") + ":" + (lastOwn ? lastOwn.seen : "");

    if (signature === adminChatSignature) return;

    adminChatSignature = signature;

    if (user) {
        $("chatPaneHead").innerHTML = `
            <strong>${escapeHTML(user.name)}</strong>
            <small>${escapeHTML([user.position, user.organization, user.contactNumber].filter(Boolean).join(" · "))}</small>
        `;
    }

    let html = "";
    let day = "";

    messages.forEach(m => {

        const d = String(m.createdAt).substring(0, 10);

        if (d !== day) {
            day = d;
            html += `<div class="chat-day">${escapeHTML(formatDate(d))}</div>`;
        }

        const mine = m.senderType === "Admin";

        html += `
            <div class="chat-row ${mine ? "mine" : "theirs"}">
                <div class="chat-bubble">
                    <span class="chat-text">${escapeHTML(m.message)}</span>
                    <span class="chat-meta">${escapeHTML(chatClock(m.createdAt))}${mine && m === lastOwn && m.seen ? " · Seen" : ""}</span>
                </div>
            </div>
        `;

    });

    box.innerHTML = html || `<p class="chat-empty">No messages in this conversation.</p>`;
    box.scrollTop = box.scrollHeight;

}

async function sendAdminReply(event) {

    event.preventDefault();

    const input = $("adminChatInput");
    const text = input.value.trim();

    if (!text || !activeChatUserId) return;

    const button = $("adminChatSendBtn");
    button.disabled = true;

    try {

        await adminAPI("adminSendMessage", {
            adminId: currentAdmin.adminId,
            userId: activeChatUserId,
            message: text
        });

        input.value = "";
        input.style.height = "";

        await loadAdminThread();

        adminConvSignature = "";
        await loadAdminConversations();

    } catch (error) {
        console.error(error);
    } finally {
        button.disabled = false;
        input.focus();
    }

}

// Runs every 4 seconds: refreshes the open chat, or just the unread badge.
async function adminMessageTick() {

    if (!currentAdmin || document.hidden) return;

    adminChatTick++;

    const onPage = $("admin-messages")?.classList.contains("active");

    try {

        if (onPage) {

            await loadAdminConversations();

            if (activeChatUserId) await loadAdminThread();

        } else if (lastAdminUnread < 0 || adminChatTick % 5 === 0) {

            const result = await adminAPI(
                "adminMessageSummary",
                { adminId: currentAdmin.adminId },
                { silent: true }
            );

            updateAdminUnread(result.unread || 0, false);

        }

    } catch (error) {
        // Ignore: try again on the next tick.
    }

}


/* =========================================================
   24D. USER PORTAL ACCESS (open / closed)
========================================================= */

let portalClosed = false;

function portalWhen(value) {
    return value ? `${formatDate(value.slice(0, 10))}, ${formatTime(value.slice(11, 16))}` : "";
}

function renderPortalStatus(state) {

    portalClosed = !!state.closed;
    const scheduled = state.scheduledCloseAt || "";
    const openAt = state.openAt || "";

    const badge = $("portalStateBadge");

    if (badge) {
        badge.textContent = portalClosed ? "Closed" : (scheduled ? "Scheduled" : "Open");
        badge.className = "status-badge " + (portalClosed ? "status-rejected" : (scheduled ? "status-pending" : "status-approved"));
    }

    setText(
        "portalStateText",
        portalClosed
            ? `Closed${state.closedBy ? " by " + state.closedBy : ""}. ${openAt ? "Opens again " + portalWhen(openAt) + "." : "Stays closed until you open it."}`
            : scheduled
                ? `Open now. Closes ${portalWhen(scheduled)}${openAt ? ", opens again " + portalWhen(openAt) : ""}.`
                : "Users can log in and make reservations."
    );

    if ($("portalReason") && (portalClosed || scheduled)) $("portalReason").value = state.reason || "";
    if ($("portalCloseAt")) {
        $("portalCloseAt").value = scheduled.replace(" ", "T");
        $("portalCloseAt").disabled = portalClosed;
    }
    if ($("portalOpenAt")) $("portalOpenAt").value = openAt.replace(" ", "T");

    if ($("portalCloseBtn")) $("portalCloseBtn").hidden = portalClosed;
    if ($("portalScheduleBtn")) $("portalScheduleBtn").textContent = portalClosed ? "Save Reopen Date" : "Save Schedule";
    if ($("portalOpenBtn")) {
        $("portalOpenBtn").hidden = !portalClosed && !scheduled;
        $("portalOpenBtn").textContent = portalClosed ? "Open Now" : "Cancel Schedule";
    }

}

async function loadPortalStatus() {

    try {
        renderPortalStatus(await adminAPI("getPortalStatus", {}, { silent: true }));
    } catch (error) {
        // Keep what is shown.
    }

}

async function submitPortalForm(event) {

    event.preventDefault();

    let mode = event.submitter?.value || "schedule";
    // While closed, saving a date keeps it closed and changes when it reopens.
    if (mode === "schedule" && portalClosed) mode = "close";

    const reason = getValue("portalReason");
    const closeAt = getValue("portalCloseAt");
    const openAt = getValue("portalOpenAt");

    if (mode !== "open" && reason.length < 5) {
        showAdminToast("Please enter the reason for closing the user portal.", "error");
        $("portalReason")?.focus();
        return;
    }

    if (mode === "schedule" && !closeAt) {
        showAdminToast("Please choose the date and time to close.", "error");
        return;
    }

    const text = {
        schedule: ["Save this schedule?", "The user portal will close and reopen at the times you chose.", "Save Schedule"],
        close: ["Close the user portal?", "Users cannot log in or register while it is closed.", "Confirm"],
        open: ["Open the user portal?", "This also removes any closing schedule.", "Confirm"]
    }[mode];

    const ok = await uiConfirm(text[1], { title: text[0], confirmText: text[2], danger: mode === "close" });

    if (!ok) return;

    try {

        const result = await adminAPI("adminSetPortalStatus", {
            adminId: currentAdmin.adminId,
            mode,
            closed: mode === "close",
            reason,
            closeAt,
            openAt
        });

        showAdminToast(result.message);

        if (mode === "open") $("portalForm").reset();

        await loadPortalStatus();

    } catch (error) {
        console.error(error);
    }

}


/* =========================================================
   25. ADMIN PROFILE
========================================================= */

async function updateAdminProfile(event) {

    if (event) event.preventDefault();

    const adminName = getValue("settingsAdminName");
    const email = getValue("settingsAdminEmail");

    if (!adminName || !email) {
        showAdminToast("Complete the administrator profile.", "error");
        return;
    }

    try {

        const result = await adminAPI("adminUpdateProfile", {
            adminId: currentAdmin.adminId,
            adminName,
            email
        });

        if (result.admin) {
            saveAdminSession(result.admin);
        } else {
            currentAdmin = {
                ...currentAdmin,
                adminName,
                email
            };

            saveAdminSession(currentAdmin);
        }

        updateAdminInformation();

        showAdminToast(result.message || "Admin profile updated.");

    } catch (error) {
        console.error(error);
    }
}


/* =========================================================
   26. CHANGE ADMIN PASSWORD
========================================================= */

async function changeAdminPassword(event) {

    if (event) event.preventDefault();

    const currentPassword = getValue("adminCurrentPassword");
    const newPassword = getValue("adminNewPassword");
    const confirmPassword = getValue("adminConfirmPassword");

    if (!currentPassword || !newPassword || !confirmPassword) {
        showAdminToast("Complete all password fields.", "error");
        return;
    }

    if (newPassword.length < 8) {
        showAdminToast(
            "New password must contain at least 8 characters.",
            "error"
        );

        return;
    }

    if (newPassword !== confirmPassword) {
        showAdminToast("Passwords do not match.", "error");
        return;
    }

    try {

        const result = await adminAPI("adminChangePassword", {
            adminId: currentAdmin.adminId,
            currentPassword,
            newPassword
        });

        $("adminPasswordForm")?.reset();

        showAdminToast(
            result.message || "Administrator password updated."
        );

    } catch (error) {
        console.error(error);
    }
}


/* =========================================================
   27. EVENT LISTENERS
========================================================= */

function initializeAdminPortal() {

    const savedAdmin = loadAdminSession();

    if (savedAdmin) {
        showAdminApplication(true);
    } else {
        showAdminLogin();
    }

    // Login
    $("adminLoginForm")?.addEventListener("submit", adminLogin);
    $("adminSignupForm")?.addEventListener("submit", adminSignup);
    $("portalForm")?.addEventListener("submit", submitPortalForm);

    // Activity log ("See all")
    $("seeAllActivitiesBtn")?.addEventListener("click", openActivityLog);
    $("closeActivityModal")?.addEventListener("click", closeActivityLog);
    $("activitySearch")?.addEventListener("input", renderActivityLog);
    $("activityTypeFilter")?.addEventListener("change", renderActivityLog);

    // Messages (live chat)
    $("conversationList")?.addEventListener("click", event => {
        const item = event.target.closest("[data-conv-user]");
        if (item) openAdminConversation(item.dataset.convUser);
    });
    $("convSearch")?.addEventListener("input", renderConversationList);
    $("adminChatForm")?.addEventListener("submit", sendAdminReply);
    $("adminChatInput")?.addEventListener("keydown", event => {
        if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            $("adminChatForm").requestSubmit();
        }
    });
    $("adminChatInput")?.addEventListener("input", event => {
        event.target.style.height = "auto";
        event.target.style.height = Math.min(event.target.scrollHeight, 120) + "px";
    });
    setInterval(adminMessageTick, 6000);
    $("authSwitchLink")?.addEventListener("click", event => {
        event.preventDefault();
        showAuthMode($("adminSignupForm").classList.contains("hidden") ? "signup" : "login");
    });

    // Logout
    $("adminLogout")?.addEventListener("click", adminLogout);

    // Sidebar
    $("adminMenuToggle")?.addEventListener(
        "click",
        toggleAdminSidebar
    );

    // Navigation
    document.querySelectorAll(".admin-nav[data-page]").forEach(button => {
        button.addEventListener("click", () => {
            showAdminPage(button.dataset.page);
        });
    });

    // Venue management
    $("addVenueBtn")?.addEventListener("click", openAddVenueModal);
    $("venueForm")?.addEventListener("submit", saveVenue);

    $("openCreateAccountBtn")?.addEventListener("click", openAccountModal);
    $("closeAccountModal")?.addEventListener("click", closeAccountModal);
    $("cancelAccountBtn")?.addEventListener("click", closeAccountModal);
    $("accountType")?.addEventListener("change", toggleAccountFields);
    $("accountForm")?.addEventListener("submit", saveAccount);

    $("closeVenueModal")?.addEventListener("click", closeVenueModal);
    $("cancelVenueBtn")?.addEventListener("click", closeVenueModal);

    $("venueSearch")?.addEventListener("input", filterAdminVenues);
    $("venueStatusFilter")?.addEventListener("change", filterAdminVenues);

    // User accounts
    $("userSearch")?.addEventListener("input", filterAdminUsers);
    $("userTypeFilter")?.addEventListener("change", filterAdminUsers);
    $("userStatusFilter")?.addEventListener("change", filterAdminUsers);

    // Reservations
    $("reservationSearch")?.addEventListener(
        "input",
        filterAdminReservations
    );

    $("calendarStatusFilter")?.addEventListener("change", renderAdminCalendar);

    // Keep "ongoing" up to date while the calendar is open.
    setInterval(() => {
        if ($("admin-calendar")?.classList.contains("active")) renderAdminCalendar();
    }, 60000);

    $("completedSearch")?.addEventListener("input", renderAdminCompleted);
    $("completedVenueFilter")?.addEventListener("change", renderAdminCompleted);

    $("reservationStatusFilter")?.addEventListener(
        "change",
        filterAdminReservations
    );

    $("reservationVenueFilter")?.addEventListener(
        "change",
        filterAdminReservations
    );

    $("closeReservationModal")?.addEventListener(
        "click",
        closeReservationDetails
    );

    $("approveReservationBtn")?.addEventListener(
        "click",
        approveReservation
    );

    $("rejectReservationBtn")?.addEventListener(
        "click",
        rejectReservation
    );

    $("cancelReservationBtn")?.addEventListener(
        "click",
        cancelReservationByAdmin
    );

    $("approveCancellationBtn")?.addEventListener(
        "click",
        () => reviewCancellation("approve")
    );

    $("rejectCancellationBtn")?.addEventListener(
        "click",
        () => reviewCancellation("reject")
    );

    // Calendar
    $("previousMonth")?.addEventListener(
        "click",
        () => changeCalendarMonth(-1)
    );

    $("nextMonth")?.addEventListener(
        "click",
        () => changeCalendarMonth(1)
    );

    // Notifications
    $("markAllReadBtn")?.addEventListener(
        "click",
        markAllAdminNotificationsRead
    );

    $("archiveReadBtn")?.addEventListener(
        "click",
        archiveReadAdminNotifications
    );

    document.querySelectorAll("[data-notif-view]").forEach(button => {
        button.addEventListener("click", () =>
            setAdminNotificationView(button.dataset.notifView)
        );
    });

    $("venueImageFile")?.addEventListener("change", handleVenueImageChosen);
    $("removeVenueImageBtn")?.addEventListener("click", removeVenueImage);

    // Reports
    $("generateReportBtn")?.addEventListener(
        "click",
        generateAdminReport
    );

    $("exportReportBtn")?.addEventListener(
        "click",
        exportAdminReport
    );

    $("exportExcelBtn")?.addEventListener("click", () => exportReportFile("csv"));
    $("exportWordBtn")?.addEventListener("click", () => exportReportFile("doc"));
    ["reportStatus", "reportPeriod", "reportDate", "reportMonth", "reportYear"].forEach(id =>
        $(id)?.addEventListener("change", onReportFilterChange));

    // Settings
    $("adminProfileForm")?.addEventListener(
        "submit",
        updateAdminProfile
    );

    $("adminPasswordForm")?.addEventListener(
        "submit",
        changeAdminPassword
    );

    // Close modals when clicking outside
    ["reservationModal"].forEach(id => {

        $(id)?.addEventListener("click", event => {
            if (event.target.id === id) {
                hideElement($(id));

                if (id === "reservationModal") {
                    selectedReservation = null;
                    clearReservationDraft();
                }
            }
        });

    });

}


/* =========================================================
   28. START ADMIN PORTAL
========================================================= */

document.addEventListener(
    "DOMContentLoaded",
    initializeAdminPortal
);


/* =========================================================
   UI EXTRAS  (dark mode, show/hide password, confirm dialog)
   Self-contained: no other file is needed for these to work.
========================================================= */
(function () {
  "use strict";

  /* ---------- styles ---------- */
  var css = [
    ".ui-confirm-backdrop{position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;padding:20px;background:rgba(10,20,15,.55);backdrop-filter:blur(2px);animation:uiFade .15s ease}",
    ".ui-confirm-box{width:100%;max-width:400px;background:var(--white,#fff);color:var(--text,#202b25);border:1px solid var(--border,#e5ebe7);border-radius:16px;padding:26px 24px 22px;text-align:center;box-shadow:0 20px 60px rgba(0,0,0,.3);animation:uiPop .18s ease}",
    ".ui-confirm-icon{width:56px;height:56px;margin:0 auto 14px;display:grid;place-items:center;border-radius:50%;background:#fdecec;color:#d94343}",
    ".ui-confirm-icon.ok{background:var(--primary-light,var(--light,#e9f5ee));color:var(--primary,var(--green,#16784b))}",
    "[data-theme=dark] .ui-confirm-icon{background:#3d2222;color:#f08080}",
    "[data-theme=dark] .ui-confirm-icon.ok{background:#1d3a2d;color:#34b57a}",
    ".ui-confirm-box h3{font-size:18px;margin:0 0 6px}",
    ".ui-confirm-box p{font-size:14px;line-height:1.5;color:var(--muted,#7b8981);margin:0 0 22px}",
    ".ui-confirm-actions{display:flex;gap:10px}",
    ".ui-confirm-actions button{flex:1;height:44px;border-radius:10px;font-weight:700;font-size:14px;cursor:pointer;border:1px solid var(--border,#e5ebe7)}",
    ".ui-confirm-cancel{background:var(--white,#fff);color:var(--text,#202b25)}",
    ".ui-confirm-cancel:hover{background:rgba(127,127,127,.12)}",
    ".ui-confirm-ok{background:var(--primary,var(--green,#16784b));color:#fff;border-color:transparent!important}",
    ".ui-confirm-ok.danger{background:#d94343}",
    ".ui-confirm-ok:hover{filter:brightness(.92)}",
    "@keyframes uiFade{from{opacity:0}to{opacity:1}}",
    "@keyframes uiPop{from{opacity:0;transform:scale(.94)}to{opacity:1;transform:none}}"
  ].join("");
  var style = document.createElement("style");
  style.textContent = css;
  document.head.appendChild(style);

  /* ---------- dark mode ---------- */
  var THEME_KEY = "uvTheme";

  function currentTheme() {
    try {
      var s = localStorage.getItem(THEME_KEY);
      if (s === "dark" || s === "light") return s;
    } catch (e) {}
    return "light";
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", theme === "dark" ? "#0f1613" : "#16784B");
    document.querySelectorAll("[data-theme-toggle]").forEach(function (btn) {
      btn.setAttribute("aria-pressed", theme === "dark");
      btn.setAttribute("title", theme === "dark" ? "Switch to light mode" : "Switch to dark mode");
    });
  }

  applyTheme(currentTheme());

  document.addEventListener("click", function (e) {
    if (!e.target.closest("[data-theme-toggle]")) return;
    var next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    try { localStorage.setItem(THEME_KEY, next); } catch (err) {}
    applyTheme(next);
  });

  /* ---------- show / hide password (unlimited) ---------- */
  var EYE =
    '<svg class="eye-on" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>' +
    '<svg class="eye-off" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"/><path d="M10.73 5.08A10.4 10.4 0 0 1 12 5c6.5 0 10 7 10 7a17.6 17.6 0 0 1-2.17 3.19"/><path d="M6.61 6.61A17.3 17.3 0 0 0 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.39-1.61"/><path d="m2 2 20 20"/></svg>';

  function enhancePassword(input) {
    if (input.dataset.pwEnhanced) return;
    input.dataset.pwEnhanced = "1";

    var wrap = document.createElement("div");
    wrap.className = "password-wrap";
    input.parentNode.insertBefore(wrap, input);
    wrap.appendChild(input);

    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "password-eye";
    btn.setAttribute("aria-label", "Show password");
    btn.setAttribute("title", "Show password");
    btn.innerHTML = EYE;
    wrap.appendChild(btn);
  }

  function enhanceAllPasswords() {
    document.querySelectorAll('input[type="password"]').forEach(enhancePassword);
  }

  document.addEventListener("click", function (e) {
    var btn = e.target.closest(".password-eye");
    if (!btn) return;
    var input = btn.parentNode.querySelector("input");
    if (!input) return;

    var show = input.type === "password";
    input.type = show ? "text" : "password";
    btn.classList.toggle("is-visible", show);
    btn.setAttribute("aria-label", show ? "Hide password" : "Show password");
    btn.setAttribute("title", show ? "Hide password" : "Show password");
    input.focus();
  });

  document.addEventListener("reset", function (e) {
    setTimeout(function () {
      e.target.querySelectorAll(".password-eye.is-visible").forEach(function (btn) {
        var input = btn.parentNode.querySelector("input");
        if (input) input.type = "password";
        btn.classList.remove("is-visible");
      });
    }, 0);
  }, true);

  enhanceAllPasswords();

  /* ---------- confirm dialog (replaces the browser's confirm box) ---------- */
  var ICON_LOGOUT = '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/></svg>';
  var ICON_ASK = '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3"/><path d="M12 17h.01"/></svg>';

  function esc(t) {
    var d = document.createElement("div");
    d.textContent = String(t == null ? "" : t);
    return d.innerHTML;
  }

  // uiConfirm("message", { title, confirmText, cancelText, danger, icon })
  // returns a Promise that resolves true (confirmed) or false (cancelled).
  window.uiConfirm = function (message, options) {
    options = options || {};

    return new Promise(function (resolve) {
      var backdrop = document.createElement("div");
      backdrop.className = "ui-confirm-backdrop";
      backdrop.innerHTML =
        '<div class="ui-confirm-box" role="alertdialog" aria-modal="true">' +
          '<div class="ui-confirm-icon' + (options.danger ? "" : " ok") + '">' +
            (options.icon === "logout" ? ICON_LOGOUT : ICON_ASK) +
          '</div>' +
          '<h3>' + esc(options.title || "Please confirm") + '</h3>' +
          '<p>' + esc(message) + '</p>' +
          '<div class="ui-confirm-actions">' +
            '<button type="button" class="ui-confirm-cancel">' + esc(options.cancelText || "Cancel") + '</button>' +
            '<button type="button" class="ui-confirm-ok' + (options.danger ? " danger" : "") + '">' + esc(options.confirmText || "Confirm") + '</button>' +
          '</div>' +
        '</div>';

      function close(result) {
        document.removeEventListener("keydown", onKey, true);
        backdrop.remove();
        resolve(result);
      }

      function onKey(e) {
        if (e.key === "Escape") { e.preventDefault(); close(false); }
        if (e.key === "Enter") { e.preventDefault(); close(true); }
      }

      backdrop.addEventListener("click", function (e) {
        if (e.target === backdrop) close(false);
      });
      backdrop.querySelector(".ui-confirm-cancel").addEventListener("click", function () { close(false); });
      backdrop.querySelector(".ui-confirm-ok").addEventListener("click", function () { close(true); });

      document.addEventListener("keydown", onKey, true);
      document.body.appendChild(backdrop);
      backdrop.querySelector(".ui-confirm-ok").focus();
    });
  };
})();

/* =========================================================
   KEEP FILTERS AFTER A REFRESH
   Search boxes, dropdown filters and date ranges are remembered in
   this browser, so a page refresh does not reset them.
========================================================= */

(function () {

    const KEY = "univenue_admin_filters";

    const IDS = [
    "venueSearch",
    "venueStatusFilter",
    "userSearch",
    "userTypeFilter",
    "userStatusFilter",
    "reservationSearch",
    "reservationStatusFilter",
    "reservationVenueFilter",
    "completedSearch",
    "completedVenueFilter",
    "calendarStatusFilter",
    "convSearch",
    "reportStartDate",
    "reportEndDate"
    ];

    function read() {
        try { return JSON.parse(localStorage.getItem(KEY)) || {}; }
        catch (error) { return {}; }
    }

    function write(id, value) {
        try {
            const saved = read();
            saved[id] = value;
            localStorage.setItem(KEY, JSON.stringify(saved));
        } catch (error) { /* storage blocked: filters just will not be remembered */ }
    }

    function setup() {

        IDS.forEach(id => {

            const el = document.getElementById(id);

            if (!el) return;

            const saved = read()[id];

            if (saved !== undefined && saved !== "") el.value = saved;

            const save = () => write(id, el.value);

            el.addEventListener("input", save);
            el.addEventListener("change", save);

            // Dropdowns filled later from data (for example the venue list):
            // pick the saved option as soon as it exists.
            if (el.tagName === "SELECT") {

                new MutationObserver(() => {

                    const wanted = read()[id];

                    if (wanted && el.value === "" &&
                        Array.prototype.some.call(el.options, o => o.value === wanted)) {
                        el.value = wanted;
                        el.dispatchEvent(new Event("change"));
                    }

                }).observe(el, { childList: true });

            }

        });

    }

    window.getSavedFilter = function (id) {
        return read()[id];
    };

    window.clearSavedFilters = function () {
        try { localStorage.removeItem(KEY); } catch (error) { /* ignore */ }
    };

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", setup);
    } else {
        setup();
    }

})();


// All / Unread switch on the notifications page.
document.addEventListener("click", event => {
    const button = event.target.closest("[data-notif-filter]");
    if (!button) return;
    window.notifFilter = button.dataset.notifFilter;
    document.querySelectorAll("[data-notif-filter]").forEach(b => b.classList.toggle("active", b === button));
    renderAdminNotifications(adminNotifications);
});


// Click (or press Enter on) a reservation row to open its details window.
document.addEventListener("click", event => {

    const row = event.target.closest("tr[data-open-reservation]");

    if (!row || event.target.closest("button, a, input, select, textarea, label")) return;

    openReservationDetails(row.dataset.openReservation);

});

document.addEventListener("keydown", event => {

    if (event.key !== "Enter" || event.target.tagName !== "TR") return;

    const id = event.target.dataset && event.target.dataset.openReservation;

    if (id) openReservationDetails(id);

});