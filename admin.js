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

async function adminAPI(action, data = {}) {

    if (!API_URL || API_URL.includes("PASTE_YOUR")) {
        showAdminToast(
            "Please configure your Google Apps Script Web App URL.",
            "error"
        );

        throw new Error("API URL is not configured.");
    }

    try {
        const response = await fetch(API_URL, {
            method: "POST",
            body: JSON.stringify({
                action,
                ...data
            })
        });

        if (!response.ok) {
            throw new Error("Server connection failed.");
        }

        const result = await response.json();

        if (result.success === false) {
            throw new Error(result.message || "Request failed.");
        }

        return result;

    } catch (error) {
        console.error("Admin API Error:", error);

        showAdminToast(
            error.message || "Unable to connect to the server.",
            "error"
        );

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

    showAdminPage(savedPage && $(`admin-${savedPage}`) ? savedPage : "dashboard");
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

    try {
        const result = await adminAPI("getAdminDashboard", {
            adminId: currentAdmin.adminId
        });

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

    } catch (error) {
        console.error(error);
    }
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
        <tr>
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

    tbody.innerHTML = items.map(item => `
        <tr>
            <td>${escapeHTML(item.activity)}</td>
            <td>${escapeHTML(item.userName)}</td>
            <td>${escapeHTML(item.createdAt)}</td>
            <td>${escapeHTML(item.details)}</td>
        </tr>
    `).join("");
}


/* =========================================================
   11. VENUE MANAGEMENT
========================================================= */

async function loadAdminVenues() {

    // Show the venues we already have instantly, then refresh.
    if (adminVenues.length) renderAdminVenues(adminVenues);

    try {
        const result = await adminAPI("adminGetVenues", {
            adminId: currentAdmin.adminId
        });

        adminVenues = result.venues || [];

        renderAdminVenues(adminVenues);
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
}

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
        "Venues with existing reservations should be made unavailable instead.",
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

    try {

        const result = await adminAPI("adminGetUsers", {
            adminId: currentAdmin.adminId
        });

        adminUsers = result.users || [];

        renderAdminUsers(adminUsers);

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
                    ${escapeHTML(user.status)}
                </span>
            </td>

            <td>
                <button
                    class="small-btn"
                    onclick="toggleUserStatus('${escapeHTML(user.userId)}')"
                >
                    ${normalizeStatus(user.status) === "active" ? "Deactivate" : "Activate"}
                </button>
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

async function toggleUserStatus(userId) {

    const user = adminUsers.find(
        item => String(item.userId) === String(userId)
    );

    if (!user) return;

    const newStatus =
        normalizeStatus(user.status) === "active"
            ? "Inactive"
            : "Active";

    if (!(await uiConfirm(`This user's status will be changed to ${newStatus}.`, { title: "Change account status?", confirmText: "Yes, change", danger: newStatus === "Inactive" }))) {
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


/* =========================================================
   16. RESERVATION MANAGEMENT
========================================================= */

async function loadAdminReservations() {

    try {

        const result = await adminAPI("adminGetReservations", {
            adminId: currentAdmin.adminId
        });

        adminReservations = result.reservations || [];

        renderAdminReservations(adminReservations);

        updateReservationVenueFilter();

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
        <tr>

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
                <span class="status-badge ${statusClass(item.status)}">
                    ${escapeHTML(item.status)}
                </span>
                ${String(item.cancellationStatus).toLowerCase() === "pending" ? "<br><small>Cancellation requested</small>" : ""}
            </td>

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
            normalizeStatus(item.status) === status;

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

    const currentValue = select.value;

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
    setText("detailStatus", item.status);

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
            ? `${item.cancellationStatus}: ${item.cancellationReason || "-"}`
            : "");
    ["approveCancellationBtn", "rejectCancellationBtn"].forEach(id => {
        const b = $(id);
        if (b) b.classList.toggle("hidden", !cancelPending);
    });
    [approveButton, rejectButton].forEach(b => {
        if (b) b.classList.toggle("hidden", cancelPending);
    });

    showElement($("reservationModal"));
}

function closeReservationDetails() {

    hideElement($("reservationModal"));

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

    if (!(await uiConfirm("The requester will be notified right away.", { title: "Approve this reservation?", confirmText: "Approve" }))) return;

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
   19. REJECT RESERVATION
========================================================= */

async function rejectReservation() {

    if (!selectedReservation) return;

    if (normalizeStatus(selectedReservation.status) !== "pending") {
        showAdminToast("Only pending reservations can be rejected.", "error");
        return;
    }

    const remarks = getValue("adminRemarks");

    if (!remarks) {
        showAdminToast(
            "Please enter a reason for rejecting the reservation.",
            "error"
        );
        $("adminRemarks")?.focus();
        return;
    }

    if (!(await uiConfirm("The requester will be notified with your reason.", { title: "Reject this reservation?", confirmText: "Reject", danger: true }))) return;

    try {

        const result = await adminAPI("adminRejectReservation", {
            adminId: currentAdmin.adminId,
            reservationId: selectedReservation.reservationId,
            adminRemarks: remarks
        });

        closeReservationDetails();

        showAdminToast(
            result.message || "Reservation rejected."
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

function renderAdminCalendar() {

    const container = $("adminCalendarGrid");

    if (!container) return;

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
                ["approved", "pending"].includes(normalizeStatus(item.status))
            )
            .sort((a, b) => String(a.startTime).localeCompare(String(b.startTime)));

        const isToday = dateString === localDateString();

        html += `
            <div class="calendar-day${isToday ? " today" : ""}">
                <span>${day}</span>

                ${dayReservations.map(item => `
                    <div class="calendar-event ${normalizeStatus(item.status)}"
                         data-calendar-event="${escapeHTML(item.reservationId)}"
                         role="button" tabindex="0"
                         title="${escapeHTML(item.eventName)} | ${escapeHTML(item.venueName)} | ${escapeHTML(formatTime(item.startTime))} - ${escapeHTML(formatTime(item.endTime))} | ${escapeHTML(item.status)}">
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

function renderAdminNotifications(allItems) {

    const container = $("adminNotificationsList");

    if (!container) return;

    const archivedView = adminNotificationView === "archived";

    const items = allItems.filter(
        item => !!item.isArchived === archivedView
    );

    if (!items.length) {
        container.innerHTML = `
            <p class="empty-state">${archivedView
                ? "No archived notifications."
                : "No notifications available."}</p>
        `;

        return;
    }

    container.innerHTML = items.map(item => {

        const id = escapeHTML(item.notificationId);

        return `
        <article class="admin-notification ${item.isRead ? "" : "unread"}">

            <i data-lucide="bell"></i>

            <div>

                <h3>
                    ${escapeHTML(item.title || "Notification")}

                    ${item.isRead ? "" : `
                        <span class="new-badge">NEW</span>
                    `}
                </h3>

                <p>${escapeHTML(item.message)}</p>

                <small>${escapeHTML(item.createdAt || "")}</small>

                <div class="notification-actions">

                    ${item.isRead || archivedView ? "" : `
                        <button class="small-btn" type="button"
                            onclick="markAdminNotificationRead('${id}')">
                            Mark as Read
                        </button>
                    `}

                    ${archivedView ? `
                        <button class="small-btn" type="button"
                            onclick="archiveAdminNotification('${id}', false)">
                            Restore
                        </button>
                    ` : `
                        <button class="small-btn" type="button"
                            onclick="archiveAdminNotification('${id}', true)">
                            Archive
                        </button>
                    `}

                    <button class="small-btn danger" type="button"
                        onclick="deleteAdminNotification('${id}')">
                        Delete
                    </button>

                </div>

            </div>

        </article>
    `;
    }).join("");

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

async function generateAdminReport() {

    const startDate = getValue("reportStartDate");
    const endDate = getValue("reportEndDate");

    if (startDate && endDate && startDate > endDate) {
        showAdminToast("Start date cannot be later than end date.", "error");
        return;
    }

    try {

        const result = await adminAPI("adminGenerateReport", {
            adminId: currentAdmin.adminId,
            startDate,
            endDate
        });

        const report = result.report || {};

        setText("reportTotalReservations", report.totalReservations ?? 0);
        setText("reportApproved", report.approved ?? 0);
        setText("reportRejected", report.rejected ?? 0);
        setText("reportAttendees", report.totalAttendees ?? 0);

        renderReportTable(result.reservations || []);

        showAdminToast("Report generated successfully.");

    } catch (error) {
        console.error(error);
    }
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

    tbody.innerHTML = items.map(item => `
        <tr>

            <td>${escapeHTML(item.reservationId)}</td>

            <td>${escapeHTML(item.eventName)}</td>

            <td>${escapeHTML(item.requesterName)}</td>

            <td>${escapeHTML(item.venueName)}</td>

            <td>${formatDate(item.eventDate)}</td>

            <td>${escapeHTML(item.expectedAttendees)}</td>

            <td>
                <span class="status-badge ${statusClass(item.status)}">
                    ${escapeHTML(item.status)}
                </span>
            </td>

        </tr>
    `).join("");
}


/* =========================================================
   24. EXPORT REPORT AS CSV
========================================================= */

function exportAdminReport() {

    const tbody = $("reportTableBody");

    if (!tbody || !tbody.querySelector("tr")) {
        showAdminToast("Generate a report first.", "error");
        return;
    }

    const rows = [
        [
            "Request ID",
            "Event",
            "Requester",
            "Venue",
            "Date",
            "Attendees",
            "Status"
        ]
    ];

    adminReservations.forEach(item => {
        rows.push([
            item.reservationId,
            item.eventName,
            item.requesterName,
            item.venueName,
            item.eventDate,
            item.expectedAttendees,
            item.status
        ]);
    });

    const csv = rows.map(row =>
        row.map(value =>
            `"${String(value ?? "").replace(/"/g, '""')}"`
        ).join(",")
    ).join("\n");

    const blob = new Blob(
        ["\uFEFF" + csv],
        { type: "text/csv;charset=utf-8;" }
    );

    const url = URL.createObjectURL(blob);

    const link = document.createElement("a");

    link.href = url;
    link.download = "University_Venue_Reservation_Report.csv";

    document.body.appendChild(link);
    link.click();
    link.remove();

    URL.revokeObjectURL(url);

    showAdminToast("Report exported successfully.");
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
    ["venueModal", "reservationModal"].forEach(id => {

        $(id)?.addEventListener("click", event => {
            if (event.target.id === id) {
                hideElement($(id));

                if (id === "reservationModal") {
                    selectedReservation = null;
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