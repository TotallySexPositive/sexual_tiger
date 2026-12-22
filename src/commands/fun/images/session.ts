import { MessageFlags } from 'discord.js';
import { DEFAULT_TABLE_TIMEOUT_MS, getFallbackKey } from '../../../table_ui';
import type {
    ImageDashComponentInteraction,
    ImageDashOriginInteraction,
    ImageDashState,
} from './types';

export interface ActiveImageDashSession {
    messageId: string;
    guildId: string;
    userId: string;
    ownerKey: string;
    state: ImageDashState;
    originInteraction: ImageDashOriginInteraction;
    latestInteraction?: ImageDashOriginInteraction;
    maxExpiresAt: number;
    timer: ReturnType<typeof setTimeout>;
}

function getSessionOwnerKey(
    interaction: ImageDashOriginInteraction | ImageDashComponentInteraction
): string {
    return getFallbackKey(interaction as unknown as Parameters<typeof getFallbackKey>[0]);
}

export async function deleteImageSessionMessage(session: ActiveImageDashSession): Promise<void> {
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

export class ImageDashboardSessionStore {
    private readonly sessionsByMessageId = new Map<string, ActiveImageDashSession>();
    private readonly activeMessageIdByOwner = new Map<string, string>();
    private readonly timeoutMs: number;

    constructor(timeoutMs: number = DEFAULT_TABLE_TIMEOUT_MS) {
        this.timeoutMs = timeoutMs;
    }

    get size(): number {
        return this.sessionsByMessageId.size;
    }

    getSession(interaction: ImageDashComponentInteraction): ActiveImageDashSession | undefined {
        const messageId = interaction.message?.id;
        if (messageId) {
            return this.sessionsByMessageId.get(messageId);
        }
        const activeMessageId = this.activeMessageIdByOwner.get(getSessionOwnerKey(interaction));
        return activeMessageId ? this.sessionsByMessageId.get(activeMessageId) : undefined;
    }

    private scheduleExpiration(session: ActiveImageDashSession): void {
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
        state: ImageDashState,
        interaction: ImageDashOriginInteraction
    ): ActiveImageDashSession {
        const existing = this.sessionsByMessageId.get(messageId);
        if (existing) {
            clearTimeout(existing.timer);
        }

        const session: ActiveImageDashSession = {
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

    touchSession(session: ActiveImageDashSession, interaction: ImageDashOriginInteraction): void {
        session.latestInteraction = interaction;
        this.scheduleExpiration(session);
    }

    detachForOwner(ownerKey: string): ActiveImageDashSession | undefined {
        const messageId = this.activeMessageIdByOwner.get(ownerKey);
        if (!messageId) return undefined;
        return this.detachByMessageId(messageId);
    }

    detachByMessageId(messageId: string): ActiveImageDashSession | undefined {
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
            await deleteImageSessionMessage(session);
        }
    }

    disposeAll(): void {
        for (const session of this.sessionsByMessageId.values()) {
            clearTimeout(session.timer);
        }
        this.sessionsByMessageId.clear();
        this.activeMessageIdByOwner.clear();
    }
}

export function getOrCreateImageDashboardStore(
    timeoutMs: number = DEFAULT_TABLE_TIMEOUT_MS
): ImageDashboardSessionStore {
    const globalObj = globalThis as { __imageDashboardSessionStore?: ImageDashboardSessionStore };
    if (!globalObj.__imageDashboardSessionStore) {
        globalObj.__imageDashboardSessionStore = new ImageDashboardSessionStore(timeoutMs);
    }
    return globalObj.__imageDashboardSessionStore;
}

export async function dismissExpiredImageDashboard(
    interaction: ImageDashComponentInteraction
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
                content: 'This image dashboard session has expired. Run `/images` to open a new one.',
                flags: MessageFlags.Ephemeral,
            })
            .catch(() => {});
    }
}
