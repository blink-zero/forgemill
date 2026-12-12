package handlers

import (
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"golang.org/x/crypto/bcrypt"

	"github.com/forgemill/forgemill/internal/api/middleware"
	"github.com/forgemill/forgemill/internal/db"
	"github.com/forgemill/forgemill/internal/db/models"
	"github.com/forgemill/forgemill/internal/service"
)

type SettingsHandler struct {
	db    *db.DB
	audit *service.AuditService
	enc   service.Encryptor // for write-only secret settings (AI API key)
}

func NewSettingsHandler(db *db.DB, audit *service.AuditService) *SettingsHandler {
	return &SettingsHandler{db: db, audit: audit}
}

// SetEncryptor enables secret settings. Without it, ai_api_key is refused.
func (h *SettingsHandler) SetEncryptor(enc service.Encryptor) { h.enc = enc }

// presentSettings hides storage-only secrets and adds the derived flags the
// UI needs (whether a key exists, never the key).
func presentSettings(settings map[string]string) map[string]string {
	out := make(map[string]string, len(settings)+1)
	for k, v := range settings {
		if k == service.SettingAIAPIKeyEnc || k == service.SettingAIAPIKey {
			continue
		}
		out[k] = v
	}
	out["ai_api_key_set"] = strconv.FormatBool(settings[service.SettingAIAPIKeyEnc] != "")
	return out
}

func (h *SettingsHandler) GetSettings(w http.ResponseWriter, r *http.Request) {
	settings, err := h.db.GetAllSettings()
	if err != nil {
		writeErrorLog(w, "failed to get settings", http.StatusInternalServerError, err)
		return
	}
	writeJSON(w, http.StatusOK, presentSettings(settings))
}

// B-3: Allowlist of valid setting keys to prevent arbitrary key storage.
var allowedSettingKeys = map[string]bool{
	"motd":                          true,
	"theme":                         true,
	"session_timeout":               true,
	"default_target_id":             true,
	"audit_retention_days":          true,
	"target_check_interval_minutes": true,
	// Who may adopt/ignore discovered VMs and set per-VM credentials:
	// "admin" (default) or "user" (operators and admins).
	"vm_adoption_role": true,
	// AI assistance (see internal/service/ai_assist.go). ai_api_key is
	// accepted on write and stored encrypted as ai_api_key_enc; neither is
	// ever returned.
	service.SettingAIEnabled:              true,
	service.SettingAIProvider:             true,
	service.SettingAIBaseURL:              true,
	service.SettingAIModel:                true,
	service.SettingAIAPIKey:               true,
	service.SettingAIRedactHostnames:      true,
	service.SettingAIAllowPrivateEndpoint: true,
}

// settingAllowedValues restricts enumerated settings to their valid values.
var settingAllowedValues = map[string]map[string]bool{
	"vm_adoption_role": {"admin": true, "user": true},
}

// SettingVMAdoptionRole is the app_settings key for the adoption permission.
const SettingVMAdoptionRole = "vm_adoption_role"

func (h *SettingsHandler) UpdateSettings(w http.ResponseWriter, r *http.Request) {
	var req map[string]string
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, "invalid request body: values must be strings", http.StatusBadRequest)
		return
	}
	if len(req) == 0 {
		writeError(w, "no settings provided", http.StatusBadRequest)
		return
	}
	// HIGH-04: Validate ALL keys against allowlist before writing any
	for key, value := range req {
		if !allowedSettingKeys[key] {
			writeError(w, "unknown setting key: "+key, http.StatusBadRequest)
			return
		}
		if allowed, ok := settingAllowedValues[key]; ok && !allowed[value] {
			writeError(w, fmt.Sprintf("invalid value for %s: %q", key, value), http.StatusBadRequest)
			return
		}
		if strings.HasPrefix(key, "ai_") {
			if err := service.ValidateAISetting(key, value); err != nil {
				writeError(w, err.Error(), http.StatusBadRequest)
				return
			}
			if key == service.SettingAIAPIKey && value != "" && h.enc == nil {
				writeError(w, "secret settings are not available on this server", http.StatusInternalServerError)
				return
			}
		}
	}
	// F-61: Use a transaction for atomicity — all settings saved or none
	tx, err := h.db.Begin()
	if err != nil {
		writeErrorLog(w, "failed to begin transaction", http.StatusInternalServerError, err)
		return
	}
	defer tx.Rollback()
	for key, value := range req {
		if key == service.SettingAIAPIKey {
			// Write-only secret: store encrypted under the storage key;
			// an empty value clears it.
			key = service.SettingAIAPIKeyEnc
			if value != "" {
				encrypted, err := h.enc.Encrypt(value)
				if err != nil {
					writeErrorLog(w, "failed to encrypt setting", http.StatusInternalServerError, err)
					return
				}
				value = encrypted
			}
		}
		if _, err := tx.Exec(
			`INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
			 ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`,
			key, value,
		); err != nil {
			writeErrorLog(w, "failed to save setting", http.StatusInternalServerError, err)
			return
		}
	}
	if err := tx.Commit(); err != nil {
		writeErrorLog(w, "failed to commit settings", http.StatusInternalServerError, err)
		return
	}
	// LOW-18: Audit log for settings changes
	if actor := middleware.UserFromContext(r.Context()); actor != nil {
		keys := make([]string, 0, len(req))
		for k := range req {
			keys = append(keys, k)
		}
		slog.Info("audit",
			"action", "settings.update",
			"actor", actor.Username,
			"keys", keys,
		)
		h.audit.Log(actor.Username, &actor.ID, "settings.update", "settings", "", service.IPFromRequest(r), map[string]interface{}{"keys": keys})
	}
	// Return the full settings after update
	settings, err := h.db.GetAllSettings()
	if err != nil {
		writeErrorLog(w, "failed to read settings", http.StatusInternalServerError, err)
		return
	}
	writeJSON(w, http.StatusOK, presentSettings(settings))
}

func (h *SettingsHandler) ListUsers(w http.ResponseWriter, r *http.Request) {
	users, err := h.db.ListUsers()
	if err != nil {
		writeErrorLog(w, "failed to list users", http.StatusInternalServerError, err)
		return
	}
	writeJSON(w, http.StatusOK, users)
}

type createUserRequest struct {
	Username    string `json:"username"`
	Password    string `json:"password"`
	DisplayName string `json:"display_name"`
	Role        string `json:"role"`
}

func (h *SettingsHandler) CreateUser(w http.ResponseWriter, r *http.Request) {
	var req createUserRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, "invalid request body", http.StatusBadRequest)
		return
	}

	if req.Username == "" || req.Password == "" {
		writeError(w, "username and password are required", http.StatusBadRequest)
		return
	}

	// H6: Password complexity requirements
	if len(req.Password) < 12 {
		writeError(w, "password must be at least 12 characters", http.StatusBadRequest)
		return
	}

	// C2: Validate role against allowed set
	role := req.Role
	if role == "" {
		role = "user"
	}
	validRoles := map[string]bool{"viewer": true, "user": true, "admin": true}
	if !validRoles[role] {
		writeError(w, "invalid role: must be viewer, user, or admin", http.StatusBadRequest)
		return
	}

	hash, err := bcrypt.GenerateFromPassword([]byte(req.Password), bcrypt.DefaultCost)
	if err != nil {
		writeError(w, "failed to hash password", http.StatusInternalServerError)
		return
	}

	user := &models.User{
		Username:     req.Username,
		PasswordHash: string(hash),
		DisplayName:  req.DisplayName,
		Role:         role,
		IsActive:     true,
	}

	if err := h.db.CreateUser(user); err != nil {
		writeErrorLog(w, "failed to create user", http.StatusInternalServerError, err)
		return
	}

	// M5: Audit log
	if actor := middleware.UserFromContext(r.Context()); actor != nil {
		slog.Info("audit",
			"action", "user.create",
			"actor", actor.Username,
			"target_user", user.Username,
			"role", user.Role,
		)
		h.audit.Log(actor.Username, &actor.ID, "user.create", "user", fmt.Sprintf("%d", user.ID), service.IPFromRequest(r), map[string]interface{}{"target_user": user.Username, "role": user.Role})
	}

	writeJSON(w, http.StatusCreated, user)
}

func (h *SettingsHandler) GetDashboardStats(w http.ResponseWriter, r *http.Request) {
	stats, err := h.db.GetStats()
	if err != nil {
		writeErrorLog(w, "failed to get stats", http.StatusInternalServerError, err)
		return
	}

	recent, err := h.db.GetRecentDeployments(10)
	if err != nil {
		writeErrorLog(w, "failed to get recent deployments", http.StatusInternalServerError, err)
		return
	}

	// Feeds the deployments-per-day bars; the page stands without it.
	deployTimes, err := h.db.DeploymentTimesSince(15)
	if err != nil {
		deployTimes = []time.Time{}
	}

	targets, err := h.db.ListTargets()
	if err != nil {
		writeErrorLog(w, "failed to get targets", http.StatusInternalServerError, err)
		return
	}

	executions, err := h.db.ListRecentExecutions(10)
	if err != nil {
		executions = []models.ActionExecution{}
	}

	if recent == nil {
		recent = []models.Deployment{}
	}
	// The feed shows name, template, target and status; the config is not
	// needed and can be sizeable.
	for i := range recent {
		recent[i].ConfigJSON = ""
	}
	if targets == nil {
		targets = []models.Target{}
	}

	writeJSON(w, http.StatusOK, map[string]interface{}{
		"stats":              stats,
		"recent_deployments": recent,
		"deployment_times":   deployTimes,
		"recent_executions":  executions,
		"targets":            targets,
	})
}

func (h *SettingsHandler) ChangePassword(w http.ResponseWriter, r *http.Request) {
	targetID, err := strconv.ParseInt(chi.URLParam(r, "id"), 10, 64)
	if err != nil {
		writeError(w, "invalid user ID", http.StatusBadRequest)
		return
	}

	var req struct {
		Password string `json:"password"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, "invalid request body", http.StatusBadRequest)
		return
	}
	if len(req.Password) < 12 {
		writeError(w, "password must be at least 12 characters", http.StatusBadRequest)
		return
	}

	// Only admins can change other users' passwords; any user can change their own
	actor := middleware.UserFromContext(r.Context())
	if actor == nil {
		writeError(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	if actor.Role != "admin" && actor.ID != targetID {
		writeError(w, "forbidden: can only change your own password", http.StatusForbidden)
		return
	}

	hash, err := bcrypt.GenerateFromPassword([]byte(req.Password), bcrypt.DefaultCost)
	if err != nil {
		writeError(w, "failed to hash password", http.StatusInternalServerError)
		return
	}

	if err := h.db.UpdateUserPassword(targetID, string(hash)); err != nil {
		writeErrorLog(w, "failed to update password", http.StatusInternalServerError, err)
		return
	}

	slog.Info("audit", "action", "user.password_changed", "actor", actor.Username, "target_user_id", targetID)
	h.audit.Log(actor.Username, &actor.ID, "user.password_changed", "user", strconv.FormatInt(targetID, 10), service.IPFromRequest(r), map[string]interface{}{"target_user_id": targetID})
	writeJSON(w, http.StatusOK, map[string]string{"status": "password updated"})
}

func (h *SettingsHandler) DeleteUser(w http.ResponseWriter, r *http.Request) {
	targetID, err := strconv.ParseInt(chi.URLParam(r, "id"), 10, 64)
	if err != nil {
		writeError(w, "invalid user ID", http.StatusBadRequest)
		return
	}

	actor := middleware.UserFromContext(r.Context())
	if actor == nil {
		writeError(w, "unauthorized", http.StatusUnauthorized)
		return
	}

	if actor.ID == targetID {
		writeError(w, "cannot delete your own account", http.StatusBadRequest)
		return
	}

	targetUser, err := h.db.GetUserByID(targetID)
	if err != nil {
		writeError(w, "user not found", http.StatusNotFound)
		return
	}

	// Prevent deleting the last admin
	if targetUser.Role == "admin" {
		users, err := h.db.ListUsers()
		if err != nil {
			writeErrorLog(w, "failed to list users", http.StatusInternalServerError, err)
			return
		}
		adminCount := 0
		for _, u := range users {
			if u.Role == "admin" {
				adminCount++
			}
		}
		if adminCount == 1 {
			writeError(w, "cannot delete the last admin account", http.StatusBadRequest)
			return
		}
	}

	if err := h.db.DeleteUser(targetID); err != nil {
		writeErrorLog(w, "failed to delete user", http.StatusInternalServerError, err)
		return
	}

	slog.Info("audit", "action", "user.delete", "actor", actor.Username, "target_user", targetUser.Username)
	h.audit.Log(actor.Username, &actor.ID, "user.delete", "user", strconv.FormatInt(targetID, 10), service.IPFromRequest(r), map[string]interface{}{"target_user": targetUser.Username})
	w.WriteHeader(http.StatusNoContent)
}

func (h *SettingsHandler) UpdateUserRole(w http.ResponseWriter, r *http.Request) {
	targetID, err := strconv.ParseInt(chi.URLParam(r, "id"), 10, 64)
	if err != nil {
		writeError(w, "invalid user ID", http.StatusBadRequest)
		return
	}

	var req struct {
		Role string `json:"role"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, "invalid request body", http.StatusBadRequest)
		return
	}

	actor := middleware.UserFromContext(r.Context())
	if actor == nil {
		writeError(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	// Prevent admin from demoting themselves
	if actor.ID == targetID {
		writeError(w, "cannot change your own role", http.StatusBadRequest)
		return
	}

	// Get old role for audit log
	targetUser, err := h.db.GetUserByID(targetID)
	if err != nil {
		writeError(w, "user not found", http.StatusNotFound)
		return
	}
	oldRole := targetUser.Role

	if err := h.db.UpdateUserRole(targetID, req.Role); err != nil {
		if errors.Is(err, db.ErrInvalidRole) {
			writeError(w, "invalid role — must be admin, user, or viewer", http.StatusBadRequest)
			return
		}
		writeErrorLog(w, "failed to update user role", http.StatusInternalServerError, err)
		return
	}

	slog.Info("audit", "action", "user.role_change", "actor", actor.Username, "target_user", targetUser.Username, "old_role", oldRole, "new_role", req.Role)
	h.audit.Log(actor.Username, &actor.ID, "user.role_change", "user", strconv.FormatInt(targetID, 10), service.IPFromRequest(r), map[string]interface{}{
		"target_user": targetUser.Username,
		"old_role":    oldRole,
		"new_role":    req.Role,
	})

	writeJSON(w, http.StatusOK, map[string]string{"role": req.Role})
}

// SetUserActive enables or disables a user. Disabling also revokes existing
// sessions by bumping TokenVersion. Admins cannot disable themselves, and
// the last active admin cannot be disabled.
func (h *SettingsHandler) SetUserActive(w http.ResponseWriter, r *http.Request) {
	targetID, err := strconv.ParseInt(chi.URLParam(r, "id"), 10, 64)
	if err != nil {
		writeError(w, "invalid user ID", http.StatusBadRequest)
		return
	}

	var req struct {
		Active bool `json:"active"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, "invalid request body", http.StatusBadRequest)
		return
	}

	actor := middleware.UserFromContext(r.Context())
	if actor == nil {
		writeError(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	if actor.ID == targetID {
		writeError(w, "cannot change your own active status", http.StatusBadRequest)
		return
	}

	targetUser, err := h.db.GetUserByID(targetID)
	if err != nil {
		writeError(w, "user not found", http.StatusNotFound)
		return
	}

	// Prevent disabling the last active admin
	if !req.Active && targetUser.Role == "admin" {
		users, err := h.db.ListUsers()
		if err != nil {
			writeErrorLog(w, "failed to list users", http.StatusInternalServerError, err)
			return
		}
		activeAdmins := 0
		for _, u := range users {
			if u.Role == "admin" && u.IsActive {
				activeAdmins++
			}
		}
		if activeAdmins <= 1 {
			writeError(w, "cannot disable the last active admin account", http.StatusBadRequest)
			return
		}
	}

	if err := h.db.UpdateUserActive(targetID, req.Active); err != nil {
		writeErrorLog(w, "failed to update user active status", http.StatusInternalServerError, err)
		return
	}

	// On disable, revoke existing sessions so the user is logged out everywhere.
	if !req.Active {
		if err := h.db.IncrementTokenVersion(targetID); err != nil {
			slog.Warn("failed to bump token version after disable", "user_id", targetID, "error", err)
		}
	}

	action := "user.enable"
	if !req.Active {
		action = "user.disable"
	}
	slog.Info("audit", "action", action, "actor", actor.Username, "target_user", targetUser.Username)
	h.audit.Log(actor.Username, &actor.ID, action, "user", strconv.FormatInt(targetID, 10), service.IPFromRequest(r), map[string]interface{}{"target_user": targetUser.Username})

	writeJSON(w, http.StatusOK, map[string]bool{"is_active": req.Active})
}

// ForceLogoutUser invalidates all existing JWTs for the target user by
// bumping their TokenVersion. Admin only.
func (h *SettingsHandler) ForceLogoutUser(w http.ResponseWriter, r *http.Request) {
	targetID, err := strconv.ParseInt(chi.URLParam(r, "id"), 10, 64)
	if err != nil {
		writeError(w, "invalid user ID", http.StatusBadRequest)
		return
	}

	actor := middleware.UserFromContext(r.Context())
	if actor == nil {
		writeError(w, "unauthorized", http.StatusUnauthorized)
		return
	}

	targetUser, err := h.db.GetUserByID(targetID)
	if err != nil {
		writeError(w, "user not found", http.StatusNotFound)
		return
	}

	if err := h.db.IncrementTokenVersion(targetID); err != nil {
		writeErrorLog(w, "failed to force logout", http.StatusInternalServerError, err)
		return
	}

	slog.Info("audit", "action", "user.force_logout", "actor", actor.Username, "target_user", targetUser.Username)
	h.audit.Log(actor.Username, &actor.ID, "user.force_logout", "user", strconv.FormatInt(targetID, 10), service.IPFromRequest(r), map[string]interface{}{"target_user": targetUser.Username})

	writeJSON(w, http.StatusOK, map[string]string{"status": "user signed out of all sessions"})
}

// UpdateUser updates mutable profile fields (currently display_name only).
// Admins can update any user; non-admins can only update themselves.
func (h *SettingsHandler) UpdateUser(w http.ResponseWriter, r *http.Request) {
	targetID, err := strconv.ParseInt(chi.URLParam(r, "id"), 10, 64)
	if err != nil {
		writeError(w, "invalid user ID", http.StatusBadRequest)
		return
	}

	var req struct {
		DisplayName *string `json:"display_name,omitempty"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, "invalid request body", http.StatusBadRequest)
		return
	}

	actor := middleware.UserFromContext(r.Context())
	if actor == nil {
		writeError(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	if actor.Role != "admin" && actor.ID != targetID {
		writeError(w, "forbidden: can only update your own profile", http.StatusForbidden)
		return
	}

	if req.DisplayName != nil {
		name := strings.TrimSpace(*req.DisplayName)
		if len(name) > 100 {
			writeError(w, "display_name must be 100 characters or fewer", http.StatusBadRequest)
			return
		}
		if err := h.db.UpdateUserDisplayName(targetID, name); err != nil {
			writeErrorLog(w, "failed to update display name", http.StatusInternalServerError, err)
			return
		}
		slog.Info("audit", "action", "user.update_display_name", "actor", actor.Username, "target_user_id", targetID)
		h.audit.Log(actor.Username, &actor.ID, "user.update_display_name", "user", strconv.FormatInt(targetID, 10), service.IPFromRequest(r), map[string]interface{}{"display_name": name})
	}

	updated, err := h.db.GetUserByID(targetID)
	if err != nil {
		writeErrorLog(w, "failed to reload user", http.StatusInternalServerError, err)
		return
	}
	writeJSON(w, http.StatusOK, updated)
}

func (h *SettingsHandler) ClearDeploymentHistory(w http.ResponseWriter, r *http.Request) {
	count, err := h.db.ClearDeploymentHistory()
	if err != nil {
		writeErrorLog(w, "failed to clear deployment history", http.StatusInternalServerError, err)
		return
	}
	if actor := middleware.UserFromContext(r.Context()); actor != nil {
		slog.Info("audit", "action", "deployment_history.clear", "actor", actor.Username, "deleted", count)
		h.audit.Log(actor.Username, &actor.ID, "deployment_history.clear", "deployment", "", service.IPFromRequest(r), map[string]interface{}{"deleted": count})
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{"deleted": count})
}

// --- User Preferences ---

var allowedPreferenceKeys = map[string]bool{
	"view_mode": true,
}

func (h *SettingsHandler) GetPreferences(w http.ResponseWriter, r *http.Request) {
	user := middleware.UserFromContext(r.Context())
	if user == nil {
		writeError(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	prefs, err := h.db.GetUserPreferences(user.ID)
	if err != nil {
		writeErrorLog(w, "failed to load preferences", http.StatusInternalServerError, err)
		return
	}
	writeJSON(w, http.StatusOK, prefs)
}

func (h *SettingsHandler) UpdatePreference(w http.ResponseWriter, r *http.Request) {
	user := middleware.UserFromContext(r.Context())
	if user == nil {
		writeError(w, "unauthorized", http.StatusUnauthorized)
		return
	}

	var req struct {
		Key   string `json:"key"`
		Value string `json:"value"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, "invalid request body", http.StatusBadRequest)
		return
	}
	if req.Key == "" || req.Value == "" {
		writeError(w, "key and value are required", http.StatusBadRequest)
		return
	}
	if !allowedPreferenceKeys[req.Key] {
		writeError(w, "unknown preference key", http.StatusBadRequest)
		return
	}
	if req.Key == "view_mode" && req.Value != "cards" && req.Value != "table" {
		writeError(w, "view_mode must be 'cards' or 'table'", http.StatusBadRequest)
		return
	}
	if err := h.db.SetUserPreference(user.ID, req.Key, req.Value); err != nil {
		writeErrorLog(w, "failed to save preference", http.StatusInternalServerError, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "saved"})
}
