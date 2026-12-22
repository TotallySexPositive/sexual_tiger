import fs from 'node:fs';
import { MessageFlags } from 'discord.js';
import { DEFAULT_TABLE_TIMEOUT_MS, getFallbackKey } from '../../../table_ui';
import type {
    ActiveClipPreview,
    ClipComponentInteraction,
    ClipOriginInteraction,
    ClipState,
} from './types';

export interface ActiveClipSession {
    messageId: string;
    guildId: string;
    userId: string;
    ownerKey: string;
    state: ClipState;
    activePreview?: ActiveClipPreview | null;
    originInteraction: ClipOriginInteraction;
    latestInteraction?: ClipOriginInteraction;
    maxExpiresAt: number;
    timer: ReturnType<typeof setTimeout>;
}

function getClipOwnerKey(
    interaction: ClipOriginInteraction | ClipComponentInteraction
): string {
    return getFallbackKey(interaction as unknown as Parameters<typeof getFallbackKey>[0]);
}

export async function safeUnlink(filePath?: string | null): Promise<void> {
    if (!filePath) return;
    await fs.promises.unlink(filePath).catch(() => {});
}

export async function cleanupClipSessionFiles(session: ActiveClipSession): Promise<void> {
    if (session.activePreview) {
        session.activePreview.stop();
        session.activePreview = null;
    }
    await safeUnlink(session.state.sourceFilePath);
}

export async function deleteClipSessionMessage(session: ActiveClipSession): Promise<void> {
    try {
        await session.originInteraction.deleteReply();
    } catch {
        if (session.latestInteraction && session.latestInteraction !== session.originInteraction) {
            try {
                await session.latestInteraction.deleteReply();
            } catch {
                // Ignore if already dismissed or webhook token expired.
            }
        }
    }
}

export class ClipSessionStore {
    private readonly sessionsByMessageId = new Map<string, ActiveClipSession>();
    private readonly activeMessageIdByOwner = new Map<string, string>();
    private readonly timeoutMs: number;

    constructor(timeoutMs: number = DEFAULT_TABLE_TIMEOUT_MS) {
        this.timeoutMs = timeoutMs;
    }

    get size(): number {
        return this.sessionsByMessageId.size;
    }

    getSession(interaction: ClipComponentInteraction): ActiveClipSession | undefined {
        const messageId = interaction.message?.id;
        if (messageId) {
            return this.sessionsByMessageId.get(messageId);
        }
        const activeMessageId = this.activeMessageIdByOwner.get(getClipOwnerKey(interaction));
        return activeMessageId ? this.sessionsByMessageId.get(activeMessageId) : undefined;
    }

    private scheduleExpiration(session: ActiveClipSession): void {
        clearTimeout(session.timer);
        const remainingMs = Math.max(0, Math.min(this.timeoutMs, session.maxExpiresAt - Date.now()));
        const timer = setTimeout(() => {
            void this.expireSession(session.messageId);
        }, remainingMs);
        timer.unref?.();
        session.timer = timer;
    }

    setSession(
        messageId: string,
        guildId: string,
        userId: string,
        ownerKey: string,
        state: ClipState,
        interaction: ClipOriginInteraction
    ): ActiveClipSession {
        const existing = this.sessionsByMessageId.get(messageId);
        if (existing) {
            clearTimeout(existing.timer);
        }

        const session: ActiveClipSession = {
            messageId,
            guildId,
            userId,
            ownerKey,
            state,
            originInteraction: existing?.originInteraction ?? interaction,
            latestInteraction: interaction,
            maxExpiresAt: existing?.maxExpiresAt ?? Date.now() + this.timeoutMs,
            timer: undefined as unknown as ReturnType<typeof setTimeout>,
        };

        this.scheduleExpiration(session);
        this.sessionsByMessageId.set(messageId, session);
        this.activeMessageIdByOwner.set(ownerKey, messageId);
        return session;
    }

    touchSession(session: ActiveClipSession, interaction: ClipOriginInteraction): void {
        session.latestInteraction = interaction;
        this.scheduleExpiration(session);
    }

    detachForOwner(ownerKey: string): ActiveClipSession | undefined {
        const messageId = this.activeMessageIdByOwner.get(ownerKey);
        if (!messageId) return undefined;
        return this.detachByMessageId(messageId);
    }

    detachByMessageId(messageId: string): ActiveClipSession | undefined {
        const session = this.sessionsByMessageId.get(messageId);
        if (!session) return undefined;

        clearTimeout(session.timer);
        this.sessionsByMessageId.delete(session.messageId);
        if (this.activeMessageIdByOwner.get(session.ownerKey) === session.messageId) {
            this.activeMessageIdByOwner.delete(session.ownerKey);
        }
        return session;
    }

    private async expireSession(messageId: string): Promise<void> {
        const session = this.detachByMessageId(messageId);
        if (session) {
            await Promise.all([
                deleteClipSessionMessage(session),
                cleanupClipSessionFiles(session),
            ]);
        }
    }

    async disposeAll(): Promise<void> {
        const all = [...this.sessionsByMessageId.values()];
        for (const session of all) {
            clearTimeout(session.timer);
        }
        this.sessionsByMessageId.clear();
        this.activeMessageIdByOwner.clear();
        await Promise.all(all.map((s) => cleanupClipSessionFiles(s)));
    }
}

export function getOrCreateClipStore(
    timeoutMs: number = DEFAULT_TABLE_TIMEOUT_MS
): ClipSessionStore {
    const globalObj = globalThis as { __clipSessionStore?: ClipSessionStore };
    if (!globalObj.__clipSessionStore) {
        globalObj.__clipSessionStore = new ClipSessionStore(timeoutMs);
    }
    return globalObj.__clipSessionStore;
}

export async function dismissExpiredClipSession(
    interaction: ClipComponentInteraction
): Promise<void> {
    if (interaction.isMessageComponent() || (interaction.isModalSubmit() && interaction.isFromMessage())) {
        try {
            await interaction.deferUpdate();
            await interaction.deleteReply();
            return;
        } catch {
            // Fall through if deferUpdate/deleteReply failed before acknowledgement.
        }
    }

    if (!interaction.deferred && !interaction.replied) {
        await interaction
            .reply({
                content: 'This clip session has expired. Run `/clip` to start a new one.',
                flags: MessageFlags.Ephemeral,
            })
            .catch(() => {});
    }
}
