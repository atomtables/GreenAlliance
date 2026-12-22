import { simpleParser } from "mailparser";
import { ImapFlow } from "imapflow";
import nodemailer from "nodemailer";

export type MailFolder = "inbox" | "sent";

type MailSettings = {
    host: string;
    port: number;
    secure: boolean;
    user: string;
    password: string;
};

const requiredSetting = (name: string) => {
    const value = process.env[name]?.trim();
    if (!value) throw new Error("Email service is not configured");
    return value;
};

const portSetting = (name: string, fallback: number) => {
    const port = Number(process.env[name] || fallback);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error("Email service is not configured");
    }
    return port;
};

const getSettings = (service: "IMAP" | "SMTP"): MailSettings => {
    const port = portSetting(`EMAIL_${service}_PORT`, service === "IMAP" ? 993 : 465);
    const secureValue = process.env[`EMAIL_${service}_SECURE`];
    return {
        host: requiredSetting(`EMAIL_${service}_HOST`),
        port,
        secure: secureValue === undefined ? port === 993 || port === 465 : secureValue === "true",
        user: requiredSetting("EMAIL_USER"),
        password: requiredSetting("EMAIL_PASSWORD"),
    };
};

const makeImapClient = (settings: MailSettings) => new ImapFlow({
    host: settings.host,
    port: settings.port,
    secure: settings.secure,
    doSTARTTLS: !settings.secure,
    auth: { user: settings.user, pass: settings.password },
    logger: false,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
});

const mailboxPath = async (client: ImapFlow, folder: MailFolder) => {
    if (folder === "inbox") return "INBOX";
    const configuredPath = process.env.EMAIL_IMAP_SENT_MAILBOX?.trim();
    if (configuredPath) return configuredPath;
    const sentMailbox = (await client.list()).find(
        (mailbox) => mailbox.specialUse?.toLowerCase() === "\\sent",
    );
    if (!sentMailbox) throw new Error("Sent mailbox is not configured");
    return sentMailbox.path;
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
    const searchResult = await client.search({ all: true }, { uid: true });
    const uids = (searchResult || []).slice(-50).reverse();
    if (uids.length === 0) return [];

    const messages = await client.fetchAll(
        uids.join(","),
        { uid: true, envelope: true, internalDate: true, flags: true },
        { uid: true },
    );

    return messages.sort((left, right) => right.uid - left.uid).map((message) => ({
        uid: message.uid,
        folder,
        subject: message.envelope?.subject ?? "(no subject)",
        from: formatAddresses(message.envelope?.from),
        to: formatAddresses(message.envelope?.to),
        date: (message.internalDate ?? message.envelope?.date ?? new Date()).toISOString(),
        unread: !message.flags?.has("\\Seen"),
    }));
});

export const readMail = async (folder: MailFolder, uid: number) => withMailbox(folder, async (client) => {
    const [message] = await client.fetchAll(
        String(uid),
        { uid: true, envelope: true, internalDate: true, source: { maxLength: 1_000_001 } },
        { uid: true },
    );
    if (!message?.source) return null;
    if (message.source.length > 1_000_000) throw new Error("Email is too large to display");

    const parsed = await simpleParser(message.source);
    return {
        uid: message.uid,
        folder,
        subject: message.envelope?.subject ?? parsed.subject ?? "(no subject)",
        from: formatAddresses(message.envelope?.from),
        to: formatAddresses(message.envelope?.to),
        date: (message.internalDate ?? message.envelope?.date ?? new Date()).toISOString(),
        text: (parsed.text ?? "").slice(0, 200_000),
    };
});

export const deleteMail = async (folder: MailFolder, uid: number) =>
    withMailbox(folder, async (client) => client.messageDelete(String(uid), { uid: true }));

export const sendMail = async (to: string, subject: string, body: string) => {
    const settings = getSettings("SMTP");
    const transporter = nodemailer.createTransport({
        host: settings.host,
        port: settings.port,
        secure: settings.secure,
        requireTLS: !settings.secure,
        auth: { user: settings.user, pass: settings.password },
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 20_000,
    });

    try {
        await transporter.sendMail({
            from: settings.user,
            to,
            subject,
            text: body,
        });
    } finally {
        transporter.close();
    }
};
