import { Permission, type Permission as PermissionType } from "./types/types";

export const featureKeys = [
    "chats",
    "messageReactions",
    "messageAttachments",
    "calendar",
    "userDirectory",
    "registration",
] as const;

export type FeatureKey = typeof featureKeys[number];
export type FeatureSettings = Record<FeatureKey, boolean>;

export type TeamConfiguration = {
    features: FeatureSettings;
    permissionDefaults: Record<string, PermissionType[]>;
};

export const defaultFeatureSettings: FeatureSettings = {
    chats: true,
    messageReactions: true,
    messageAttachments: true,
    calendar: true,
    userDirectory: true,
    registration: true,
};

export const defaultPermissions: PermissionType[] = [
    Permission.exist,
    Permission.attachment_upload,
];

export const allPermissions = Object.values(Permission)
    .filter((value): value is PermissionType => typeof value === "number");

export const permissionDefaultKey = (subteam: string, role: number) => `${subteam}:${role}`;

export function normalizeTeamConfiguration(value: unknown): TeamConfiguration {
    const stored = value && typeof value === "object" ? value as Partial<TeamConfiguration> : {};
    const features = stored.features && typeof stored.features === "object"
        ? stored.features as Partial<FeatureSettings>
        : {};
    const permissionDefaults = stored.permissionDefaults && typeof stored.permissionDefaults === "object"
        ? stored.permissionDefaults
        : {};

    return {
        features: Object.fromEntries(featureKeys.map((key) => [
            key,
            typeof features[key] === "boolean" ? features[key] : defaultFeatureSettings[key],
        ])) as FeatureSettings,
        permissionDefaults: Object.fromEntries(Object.entries(permissionDefaults).flatMap(([key, permissions]) => {
            if (!Array.isArray(permissions)) return [];
            const validPermissions = permissions.filter(
                (permission): permission is PermissionType =>
                    typeof permission === "number" && allPermissions.includes(permission as PermissionType),
            );
            return [[key, Array.from(new Set(validPermissions))]];
        })),
    };
}

export function permissionsForNewUser(
    configuration: TeamConfiguration,
    subteam: string,
    role: number,
): PermissionType[] {
    return configuration.permissionDefaults[permissionDefaultKey(subteam, role)] ?? defaultPermissions;
}

export function featureForPath(rawPath: string): FeatureKey | null {
    let decoded = rawPath;
    try {
        decoded = decodeURIComponent(rawPath);
    } catch {
        // Keep rawPath if percent-encoding is malformed
    }
    const normalized = decoded.replace(/\/+/g, "/").replace(/\/+$/, "") || "/";
    const path = normalized.split("/").filter((s) => s !== ".").reduce<string[]>((acc, seg) => {
        if (seg === "..") acc.pop();
        else if (seg) acc.push(seg);
        return acc;
    }, []).join("/");
    const clean = path ? `/${path}` : "/";
    if (
        clean === "/messages/chat" ||
        clean.startsWith("/messages/chat/") ||
        clean === "/messages/admin" ||
        clean.startsWith("/messages/admin/") ||
        clean === "/api/messages" ||
        clean.startsWith("/api/messages/")
    ) {
        return "chats";
    }
    if (
        clean === "/meetings" ||
        clean.startsWith("/meetings/") ||
        clean === "/api/meetings" ||
        clean.startsWith("/api/meetings/") ||
        clean === "/api/meetingAttendees" ||
        clean.startsWith("/api/meetingAttendees/") ||
        clean === "/api/calendar.ics"
    ) {
        return "calendar";
    }
    if (clean === "/users" || clean === "/api/users/list" || clean.startsWith("/api/users/list/")) {
        return "userDirectory";
    }
    if (clean === "/account/signup") {
        return "registration";
    }
    if (clean === "/upload/attachments" || clean.startsWith("/files/attachments/")) {
        return "messageAttachments";
    }
    return null;
}

export function isFeatureEnabled(configuration: TeamConfiguration, key: FeatureKey): boolean {
    return configuration.features[key];
}

export function isFeatureEnabledForPath(path: string, configuration: TeamConfiguration): boolean {
    const feature = featureForPath(path);
    if (feature === "messageAttachments" && !configuration.features.chats) return false;
    return feature === null || isFeatureEnabled(configuration, feature);
}

export function applyMessageFeatureSettings<T extends { attachments?: string[]; reactions?: Record<string, string> }>(
    message: T,
    features: FeatureSettings,
): T {
    return {
        ...message,
        attachments: features.messageAttachments ? message.attachments : [],
        reactions: features.messageReactions ? message.reactions : {},
    };
}
