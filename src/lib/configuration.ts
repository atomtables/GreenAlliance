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

export function featureForPath(path: string): FeatureKey | null {
    path = path.replace(/\/+$/, "") || "/";
    if (
        path === "/messages/chat" ||
        path === "/messages/admin" ||
        path === "/api/messages" ||
        path.startsWith("/api/messages/")
    ) {
        return "chats";
    }
    if (
        path === "/meetings" ||
        path.startsWith("/meetings/") ||
        path === "/api/meetings" ||
        path.startsWith("/api/meetings/") ||
        path === "/api/meetingAttendees" ||
        path.startsWith("/api/meetingAttendees/") ||
        path === "/api/calendar.ics"
    ) {
        return "calendar";
    }
    if (path === "/users" || path === "/api/users/list" || path.startsWith("/api/users/list/")) {
        return "userDirectory";
    }
    if (path === "/account/signup") {
        return "registration";
    }
    if (path === "/upload/attachments" || path.startsWith("/files/attachments/")) {
        return "messageAttachments";
    }
    return null;
}

export function isFeatureEnabled(configuration: TeamConfiguration, key: FeatureKey): boolean {
    return configuration.features[key];
}

export function isFeatureEnabledForPath(path: string, configuration: TeamConfiguration): boolean {
    const feature = featureForPath(path);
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
