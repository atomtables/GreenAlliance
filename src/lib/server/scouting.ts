import { Permission, Role } from "$lib/types/types";
import type { ScoutingQuestion } from "$lib/server/db/schema/scouting";

type ScoutingUser = {
    id: string;
    role: Role;
    permissions: Permission[];
} | null;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function requireScoutingPermission(user: ScoutingUser, permissions: Permission[]): Response | null {
    if (!user) return Response.json({ error: "Authentication required" }, { status: 401 });
    if (!user.permissions.includes(Permission.exist) && user.role !== Role.administrator) {
        return Response.json({ error: "Insufficient scouting permissions" }, { status: 403 });
    }
    if (user.role === Role.administrator || user.permissions.includes(Permission.scouting_moderate)) return null;
    if (permissions.some((permission) => user.permissions.includes(permission))) return null;
    return Response.json({ error: "Insufficient scouting permissions" }, { status: 403 });
}

export function canModerateScouting(user: ScoutingUser): boolean {
    return Boolean(user && (
        user.role === Role.administrator ||
        (user.permissions.includes(Permission.exist) && user.permissions.includes(Permission.scouting_moderate))
    ));
}

export async function fetchTba<T>(path: string): Promise<T> {
    const key = process.env.TBA_AUTH_KEY?.trim();
    if (!key) throw new Error("The TBA_AUTH_KEY environment variable is not configured");

    const response = await fetch(`https://www.thebluealliance.com/api/v3${path}`, {
        headers: { "X-TBA-Auth-Key": key },
        signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error(`TheBlueAlliance request failed (${response.status})`);
    return response.json() as Promise<T>;
}

export function tbaError(error: unknown): Response {
    const message = error instanceof Error ? error.message : "TheBlueAlliance request failed";
    return Response.json({ error: message }, { status: message.includes("TBA_AUTH_KEY") ? 503 : 502 });
}

export function scoutingId(value: unknown): value is string {
    return typeof value === "string" && UUID_REGEX.test(value);
}

export function validEventKey(value: unknown): value is string {
    return typeof value === "string" && value.length <= 64 && /^\d{4}[a-z0-9_-]+$/i.test(value);
}

export function validMatchKey(value: unknown): value is string {
    return typeof value === "string" && value.length <= 96 && /^\d{4}[a-z0-9_-]+_[a-z]+\d+(?:m\d+)?$/i.test(value);
}

export function validTeamNumber(value: unknown): value is string {
    return typeof value === "string" && /^\d{1,6}$/.test(value);
}

export function sanitizeScoutingQuestions(value: unknown): ScoutingQuestion[] | null {
    if (!Array.isArray(value) || value.length > 40) return null;
    const ids = new Set<string>();
    const questionTypes = ["short", "long", "choice", "dropdown", "image"] as const;
    const sanitized: ScoutingQuestion[] = [];
    for (const entry of value) {
        if (typeof entry !== "object" || entry === null) return null;
        const question = entry as Record<string, unknown>;
        if (typeof question.id !== "string" || !scoutingId(question.id) ||
            ids.has(question.id) || typeof question.label !== "string" || !question.label.trim() ||
            question.label.length > 200 || typeof question.type !== "string" ||
            !(questionTypes as readonly string[]).includes(question.type) ||
            (question.required !== undefined && typeof question.required !== "boolean")) return null;
        const type = question.type as ScoutingQuestion["type"];
        const base: ScoutingQuestion = {
            id: question.id,
            label: question.label.trim(),
            type,
            required: Boolean(question.required),
        };
        if (type === "choice" || type === "dropdown") {
            if (!Array.isArray(question.options) || question.options.length < 1 ||
                question.options.length > 30 || question.options.some((option: unknown) =>
                    typeof option !== "string" || !option.trim() || option.length > 200)) return null;
            base.options = question.options.map((option: string) => option.trim());
        }
        ids.add(base.id);
        sanitized.push(base);
    }
    return sanitized;
}

export function validScoutingQuestions(value: unknown): value is ScoutingQuestion[] {
    return sanitizeScoutingQuestions(value) !== null;
}
