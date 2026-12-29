import assert from "node:assert/strict";
import test from "node:test";
import {
    applyMessageFeatureSettings,
    defaultFeatureSettings,
    defaultPermissions,
    featureForPath,
    isFeatureEnabledForPath,
    normalizeTeamConfiguration,
    permissionDefaultKey,
    permissionsForNewUser,
} from "../../src/lib/configuration";
import { Permission } from "../../src/lib/types/types";

test("configuration normalizes missing and invalid feature values to enabled defaults", () => {
    const configuration = normalizeTeamConfiguration({
        features: { chats: false, calendar: "disabled" },
        permissionDefaults: null,
    });

    assert.equal(configuration.features.chats, false);
    assert.equal(configuration.features.calendar, defaultFeatureSettings.calendar);
    assert.equal(configuration.features.messageReactions, true);
    assert.deepEqual(configuration.permissionDefaults, {});
});

test("configuration retains valid permission defaults and removes invalid entries", () => {
    const key = permissionDefaultKey("Scouting", 1);
    const configuration = normalizeTeamConfiguration({
        permissionDefaults: { [key]: [Permission.exist, Permission.message_send, Permission.exist, 999] },
    });

    assert.deepEqual(configuration.permissionDefaults[key], [Permission.exist, Permission.message_send]);
    assert.deepEqual(permissionsForNewUser(configuration, "Unknown", 0), defaultPermissions);
    assert.deepEqual(permissionsForNewUser(configuration, "Scouting", 1), [Permission.exist, Permission.message_send]);
});

test("feature routing covers every configured page and server endpoint", () => {
    const routes = new Map([
        ["/messages/chat", "chats"],
        ["/messages/chat/", "chats"],
        ["/api/messages/stream", "chats"],
        ["/api/messages/123", "chats"],
        ["/meetings/calendar", "calendar"],
        ["/api/meetings", "calendar"],
        ["/api/meetingAttendees/123", "calendar"],
        ["/api/calendar.ics", "calendar"],
        ["/users", "userDirectory"],
        ["/api/users/list", "userDirectory"],
        ["/account/signup", "registration"],
        ["/upload/attachments", "messageAttachments"],
        ["/files/attachments/example.pdf", "messageAttachments"],
    ]);

    for (const [path, feature] of routes) {
        assert.equal(featureForPath(path), feature, path);
        assert.equal(isFeatureEnabledForPath(path, {
            features: { ...defaultFeatureSettings, [feature]: false },
            permissionDefaults: {},
        }), false, path);
    }
    assert.equal(featureForPath("/admin/configuration"), null);
    assert.equal(featureForPath("/account/signin"), null);
});

test("disabled message features are removed from API message payloads", () => {
    const message = {
        id: "1",
        content: "Hello",
        attachments: ["/files/attachments/file.png"],
        reactions: { user1: "👍" },
    };
    const sanitized = applyMessageFeatureSettings(message, {
        ...defaultFeatureSettings,
        messageAttachments: false,
        messageReactions: false,
    });

    assert.deepEqual(sanitized.attachments, []);
    assert.deepEqual(sanitized.reactions, {});
    assert.equal(sanitized.content, "Hello");
});
