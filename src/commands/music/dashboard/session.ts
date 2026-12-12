import { MessageFlags } from 'discord.js';
import { DEFAULT_TABLE_TIMEOUT_MS, getFallbackKey } from '../../../table_ui';
import type {
    DashboardComponentInteraction,
    DashboardOriginInteraction,
    DashboardState,
} from './types';

export interface ActiveDashboardSession {
    messageId: string;
    guildId: string;
    userId: string;
    ownerKey: string;
    state: DashboardState;
    originInteraction: DashboardOriginInteraction;
    latestInteraction?: DashboardOriginInteraction;
    maxExpiresAt: number;
    timer: ReturnType<typeof setTimeout>;
}

export async function deleteSessionMessage(session: ActiveDashboardSession): Promise<void> {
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

export class DashboardSessionStore {
    private readonly sessionsByMessageId = new Map<string, ActiveDashboardSession>();
    private readonly activeMessageIdByOwner = new Map<string, string>();
    private readonly timeoutMs: number;

    constructor(timeoutMs: number = DEFAULT_TABLE_TIMEOUT_MS) {
        this.timeoutMs = timeoutMs;
    }

    get size(): number {
        return this.sessionsByMessageId.size;
    }

    getSession(interaction: DashboardComponentInteraction): ActiveDashboardSession | undefined {
        const messageId = interaction.message?.id;
        if (messageId) {
            return this.sessionsByMessageId.get(messageId);
        }
        const activeMessageId = this.activeMessageIdByOwner.get(getFallbackKey(interaction));
        return activeMessageId ? this.sessionsByMessageId.get(activeMessageId) : undefined;
    }

    private scheduleExpiration(session: ActiveDashboardSession): void {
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
        state: DashboardState,
        interaction: DashboardOriginInteraction
    ): ActiveDashboardSession {
        const existing = this.sessionsByMessageId.get(messageId);
        if (existing) {
            clearTimeout(existing.timer);
        }

        const session: ActiveDashboardSession = {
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

    touchSession(session: ActiveDashboardSession, interaction: DashboardOriginInteraction): void {
        session.latestInteraction = interaction;
        this.scheduleExpiration(session);
    }

    detachForOwner(ownerKey: string): ActiveDashboardSession | undefined {
        const messageId = this.activeMessageIdByOwner.get(ownerKey);
        if (!messageId) return undefined;
        return this.detachByMessageId(messageId);
    }

    detachByMessageId(messageId: string): ActiveDashboardSession | undefined {
        const session = this.sessionsByMessageId.get(messageId);
        if (!session) return undefined;

        clearTimeout(session.timer);
        this.sessionsByMessageId.delete(session.messageId);
        if (this.activeMessageIdByOwner.get(session.ownerKey) === session.messageId) {
            this.activeMessageIdByOwner.delete(session.ownerKey);
        }
        return session;
    }

    getSessionsForGuild(guildId: string, excludeMessageId?: string): ActiveDashboardSession[] {
        const targets: ActiveDashboardSession[] = [];
        for (const session of this.sessionsByMessageId.values()) {
            if (session.guildId === guildId && session.messageId !== excludeMessageId) {
                targets.push(session);
            }
        }
        return targets;
    }

    private async expireSession(messageId: string): Promise<void> {
        const session = this.detachByMessageId(messageId);
        if (session) {
            await deleteSessionMessage(session);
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

export function getOrCreateDashboardStore(
    timeoutMs: number = DEFAULT_TABLE_TIMEOUT_MS
): DashboardSessionStore {
    const globalObj = globalThis as { __dashboardSessionStore?: DashboardSessionStore };
    if (!globalObj.__dashboardSessionStore) {
        globalObj.__dashboardSessionStore = new DashboardSessionStore(timeoutMs);
    }
    return globalObj.__dashboardSessionStore;
}

export async function dismissExpiredDashboard(
    interaction: DashboardComponentInteraction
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
                content: 'This dashboard session has expired. Run `/dashboard` to open a new one.',
                flags: MessageFlags.Ephemeral,
            })
            .catch(() => {});
    }
}
