import "dotenv/config";
import { simpleParser } from "mailparser";
import { ImapFlow } from "imapflow";
import nodemailer from "nodemailer";

export type MailFolder = "inbox" | "sent";

export class EmailTooLargeError extends Error {
    constructor(message = "Email is too large to display") {
        super(message);
        this.name = "EmailTooLargeError";
    }
}

type MailSettings = {
    host: string;
    port: number;
    secure: boolean;
    requireTls: boolean;
    user: string;
    password: string;
};

const requiredSetting = (name: string) => {
    const value = process.env[name]?.trim();
    if (!value) throw new Error("Email service is not configured");
    return value;
};

const portSetting = (name: string, fallback: number) => {
    const raw = process.env[name]?.trim();
    const port = Number(raw || fallback);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error("Email service is not configured");
    }
    return port;
};

const boolSetting = (name: string, fallback: boolean): boolean => {
    const raw = process.env[name]?.trim().toLowerCase();
    if (!raw) return fallback;
    if (raw === "true" || raw === "1" || raw === "yes") return true;
    if (raw === "false" || raw === "0" || raw === "no") return false;
    return fallback;
};

const getSettings = (service: "IMAP" | "SMTP"): MailSettings => {
    const defaultHost = service === "IMAP" ? "imap.gmail.com" : "smtp.gmail.com";
    const defaultPort = service === "IMAP" ? 993 : 465;
    const host = process.env[`EMAIL_${service}_HOST`]?.trim() || defaultHost;
    const port = portSetting(`EMAIL_${service}_PORT`, defaultPort);
    const secure = boolSetting(`EMAIL_${service}_SECURE`, port === 993 || port === 465);
    const tlsEnvName = service === "IMAP" ? "EMAIL_IMAP_STARTTLS" : "EMAIL_SMTP_REQUIRE_TLS";
    const requireTls = boolSetting(tlsEnvName, !secure);
    return {
        host,
        port,
        secure,
        requireTls,
        user: requiredSetting("EMAIL_USER"),
        password: requiredSetting("EMAIL_PASSWORD"),
    };
};

const isGmailHost = (host: string) => /(^|\.)gmail\.com$/i.test(host) || /(^|\.)googlemail\.com$/i.test(host);

const makeImapClient = (settings: MailSettings) => {
    const client = new ImapFlow({
        host: settings.host,
        port: settings.port,
        secure: settings.secure,
        doSTARTTLS: !settings.secure && settings.requireTls,
        auth: { user: settings.user, pass: settings.password },
        logger: false,
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 20_000,
    });
    client.on("error", (err) => {
        console.error("[IMAP client error]", err);
    });
    return client;
};

const safeIsoDate = (raw: Date | string | undefined): string => {
    if (!raw) return new Date().toISOString();
    const date = raw instanceof Date ? raw : new Date(raw);
    return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
};

const findSpecialMailbox = async (
    client: ImapFlow,
    specialUse: string,
    flagName: string,
    fallbackNames: string[],
): Promise<string | null> => {
    const mailboxes = await client.list();
    const bySpecialUse = mailboxes.find(
        (mailbox) => mailbox.specialUse?.toLowerCase() === specialUse.toLowerCase(),
    );
    if (bySpecialUse) return bySpecialUse.path;

    const byFlag = mailboxes.find((mailbox) => mailbox.flags?.has(flagName));
    if (byFlag) return byFlag.path;

    const lowerFallbacks = fallbackNames.map((n) => n.toLowerCase());
    const byName = mailboxes.find((mailbox) => lowerFallbacks.includes(mailbox.path.toLowerCase()));
    if (byName) return byName.path;

    const bySegment = mailboxes.find((mailbox) => lowerFallbacks.includes(mailbox.name.toLowerCase()));
    return bySegment ? bySegment.path : null;
};

const mailboxPath = async (client: ImapFlow, folder: MailFolder) => {
    if (folder === "inbox") return "INBOX";
    const configuredPath = process.env.EMAIL_IMAP_SENT_MAILBOX?.trim();
    if (configuredPath) return configuredPath;
    const found = await findSpecialMailbox(client, "\\sent", "\\Sent", [
        "[Gmail]/Sent Mail",
        "Sent",
        "Sent Items",
        "Sent Mail",
    ]);
    if (!found) throw new Error("Sent mailbox is not configured");
    return found;
};

const trashMailboxPath = async (client: ImapFlow): Promise<string | null> => {
    const configuredPath = process.env.EMAIL_IMAP_TRASH_MAILBOX?.trim();
    if (configuredPath) return configuredPath;
    return findSpecialMailbox(client, "\\trash", "\\Trash", [
        "[Gmail]/Trash",
        "Trash",
        "Deleted Items",
        "Deleted Messages",
    ]);
};

const withMailbox = async <T>(
    folder: MailFolder,
    action: (client: ImapFlow) => Promise<T>,
): Promise<T> => {
    const client = makeImapClient(getSettings("IMAP"));
    try {
        await client.connect();
        const path = await mailboxPath(client, folder);
        const lock = await client.getMailboxLock(path);
        try {
            return await action(client);
        } finally {
            lock.release();
        }
    } finally {
        if (client.usable) await client.logout().catch(() => undefined);
        else client.close();
    }
};

const formatAddresses = (addresses: { name?: string; address?: string }[] | undefined) =>
    (addresses ?? []).map(({ name, address }) => ({ name: name ?? "", address: address ?? "" }));

export const listMail = async (folder: MailFolder) => withMailbox(folder, async (client) => {
    const total = client.mailbox && typeof client.mailbox === "object" ? client.mailbox.exists : 0;
    if (!total || total <= 0) return [];

    const startSeq = Math.max(1, total - 49);
    const messages = await client.fetchAll(
        `${startSeq}:${total}`,
        { uid: true, envelope: true, internalDate: true, flags: true },
    );

    return messages.sort((left, right) => right.uid - left.uid).map((message) => ({
        uid: message.uid,
        folder,
        subject: message.envelope?.subject?.trim() || "(no subject)",
        from: formatAddresses(message.envelope?.from),
        to: formatAddresses(message.envelope?.to),
        date: safeIsoDate(message.internalDate ?? message.envelope?.date),
        unread: !message.flags?.has("\\Seen"),
    }));
});

const MAX_RAW_MESSAGE_BYTES = 5_000_000;

export const readMail = async (folder: MailFolder, uid: number) => withMailbox(folder, async (client) => {
    const [message] = await client.fetchAll(
        String(uid),
        { uid: true, envelope: true, internalDate: true, source: { maxLength: MAX_RAW_MESSAGE_BYTES + 1 } },
        { uid: true },
    );
    if (!message?.source) return null;
    if (message.source.length > MAX_RAW_MESSAGE_BYTES) {
        throw new EmailTooLargeError("Email exceeds the 5 MB display limit");
    }

    const parsed = await simpleParser(message.source);
    return {
        uid: message.uid,
        folder,
        subject: message.envelope?.subject?.trim() || parsed.subject?.trim() || "(no subject)",
        from: formatAddresses(message.envelope?.from),
        to: formatAddresses(message.envelope?.to),
        date: safeIsoDate(message.internalDate ?? message.envelope?.date),
        text: (parsed.text ?? "").slice(0, 200_000),
    };
});

export const deleteMail = async (folder: MailFolder, uid: number): Promise<boolean> =>
    withMailbox(folder, async (client) => {
        const matches = await client.search({ uid: String(uid) }, { uid: true });
        if (!matches || matches.length === 0) return false;

        const trashPath = await trashMailboxPath(client);
        const currentPath = client.mailbox && typeof client.mailbox === "object" ? client.mailbox.path : "";
        if (trashPath && trashPath.toLowerCase() !== currentPath.toLowerCase()) {
            await client.messageMove(String(uid), trashPath, { uid: true });
            return true;
        }
        return Boolean(await client.messageDelete(String(uid), { uid: true }));
    });

const appendToSentMailbox = async (rawMessage: Buffer) => {
    const imapSettings = getSettings("IMAP");
    const client = makeImapClient(imapSettings);
    try {
        await client.connect();
        const sentPath = await mailboxPath(client, "sent");
        await client.append(sentPath, rawMessage, ["\\Seen"]);
    } finally {
        if (client.usable) await client.logout().catch(() => undefined);
        else client.close();
    }
};

export const sendMail = async (to: string, subject: string, body: string) => {
    const settings = getSettings("SMTP");
    const transporter = nodemailer.createTransport({
        host: settings.host,
        port: settings.port,
        secure: settings.secure,
        requireTLS: !settings.secure && settings.requireTls,
        auth: { user: settings.user, pass: settings.password },
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 20_000,
    });

    const shouldAppendSent = boolSetting("EMAIL_IMAP_APPEND_SENT", !isGmailHost(settings.host));

    try {
        const info = await transporter.sendMail({
            from: settings.user,
            to,
            subject,
            text: body,
        });

        if (shouldAppendSent) {
            try {
                const rawTransporter = nodemailer.createTransport({
                    streamTransport: true,
                    buffer: true,
                    newline: "windows",
                });
                const compiled = await rawTransporter.sendMail({
                    from: settings.user,
                    to,
                    subject,
                    text: body,
                    messageId: info.messageId,
                });
                if (Buffer.isBuffer(compiled.message)) {
                    await appendToSentMailbox(compiled.message);
                }
            } catch (appendErr) {
                console.error("[IMAP Sent append failed after SMTP send]", appendErr);
            }
        }
    } finally {
        transporter.close();
    }
};
