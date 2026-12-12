import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    LabelBuilder,
    MessageFlags,
    ModalBuilder,
    SlashCommandBuilder,
    TextInputBuilder,
    TextInputStyle,
} from 'discord.js';
import type {
    ButtonInteraction,
    ChatInputCommandInteraction,
    GuildMember,
    ModalSubmitInteraction,
} from 'discord.js';
import * as UTIL from '../../utils';
import {
    buildButtonRow,
    DEFAULT_TABLE_TIMEOUT_MS,
    getFallbackKey,
} from '../../table_ui';
import type { CustomNodeJsGlobal } from '../../types/CustomNodeJsGlobal';
import type { Server } from '../../types/Server';

declare const global: CustomNodeJsGlobal;

export const PREFIX = 'volume';
export const VOLUME_STEP = 0.1;

export const VOLUME_MUTE_ID = 'volume_mute';
export const VOLUME_DOWN_ID = 'volume_down';
export const VOLUME_CURRENT_ID = 'volume_current';
export const VOLUME_UP_ID = 'volume_up';
export const VOLUME_RESET_ID = 'volume_reset';
export const VOLUME_MODAL_ID = 'volume_set_modal';
export const VOLUME_INPUT_ID = 'volume_set_input';

export type VolumePayload = {
    content: string;
    components: ActionRowBuilder<ButtonBuilder>[];
};

type VolumeOriginInteraction = ChatInputCommandInteraction | ButtonInteraction | ModalSubmitInteraction;

interface ActiveVolumeSession {
    messageId: string;
    guildId: string;
    ownerKey: string;
    originInteraction: VolumeOriginInteraction;
    latestInteraction?: VolumeOriginInteraction;
    maxExpiresAt: number;
    timer: ReturnType<typeof setTimeout>;
}

export function roundVolume(value: number): number {
    return Math.round((value + Number.EPSILON) * 1000) / 1000;
}

export function formatVolumePercent(value: number): string {
    const pct = Math.round((value * 100 + Number.EPSILON) * 10) / 10;
    return `${Number.isInteger(pct) ? pct : pct.toFixed(1)}%`;
}

export function parseVolumeInput(raw: string, maxVolume: number): { value?: number; error?: string } {
    const match = raw.match(/^\s*([+-]?\d*\.?\d+)\s*(%?)\s*$/);
    if (!match) {
        return { error: 'Please enter a valid number from 0-1 or 0-100.' };
    }

    const num = Number.parseFloat(match[1]);
    if (!Number.isFinite(num)) {
        return { error: 'Please enter a valid number from 0-1 or 0-100.' };
    }

    const hasPercent = match[2] === '%';
    const rawVol = hasPercent || num > 1 ? num / 100 : num;
    const reqVol = roundVolume(rawVol);

    if (reqVol < 0) {
        return { error: `Your request for a volume of ${formatVolumePercent(reqVol)} is physically impossible, No.` };
    }
    if (reqVol > maxVolume) {
        return {
            error: `Your request for a volume of ${formatVolumePercent(reqVol)} is higher than the server's max volume of ${formatVolumePercent(maxVolume)}.`,
        };
    }

    return { value: reqVol };
}

export function setServerVolume(server: Server, newVolume: number): number {
    const clamped = roundVolume(Math.min(server.max_volume, Math.max(0, newVolume)));
    if (clamped === 0 && server.volume > 0) {
        server.pre_mute_volume = server.volume;
    } else if (clamped > 0) {
        server.pre_mute_volume = null;
    }

    server.volume = clamped;
    UTIL.applyServerVolume(server);
    return server.volume;
}

export function toggleServerMute(server: Server): number {
    if (server.volume > 0) {
        return setServerVolume(server, 0);
    }
    const restored =
        server.pre_mute_volume !== null && server.pre_mute_volume > 0
            ? server.pre_mute_volume
            : server.default_volume;
    return setServerVolume(server, restored);
}

export function buildVolumeRow(server: Server): ActionRowBuilder<ButtonBuilder> {
    const isMuted = server.volume <= 0;
    const isAtDefault = Math.abs(server.volume - server.default_volume) < 0.0005;

    return buildButtonRow([
        {
            customId: VOLUME_MUTE_ID,
            label: isMuted ? '🔊 Unmute' : '🔇 Mute',
            style: isMuted ? ButtonStyle.Danger : ButtonStyle.Secondary,
        },
        {
            customId: VOLUME_DOWN_ID,
            label: '🔉 -10%',
            style: ButtonStyle.Secondary,
            disabled: server.volume <= 0,
        },
        {
            customId: VOLUME_CURRENT_ID,
            label: formatVolumePercent(server.volume),
            style: ButtonStyle.Primary,
        },
        {
            customId: VOLUME_UP_ID,
            label: '🔊 +10%',
            style: ButtonStyle.Secondary,
            disabled: server.volume >= server.max_volume,
        },
        {
            customId: VOLUME_RESET_ID,
            label: '↺ Reset',
            style: ButtonStyle.Secondary,
            disabled: isAtDefault,
        },
    ]);
}

export function buildVolumeMessage(server: Server): VolumePayload {
    const isMuted = server.volume <= 0;
    const content = isMuted
        ? '🔇 **Volume:** Muted (0%)'
        : `🔊 **Volume:** ${formatVolumePercent(server.volume)}`;

    return {
        content,
        components: [buildVolumeRow(server)],
    };
}

export function buildVolumeModal(server: Server): ModalBuilder {
    const initialValue =
        Math.abs(server.volume - 0.01) < 0.0005
            ? '1%'
            : String(Math.round((server.volume * 100 + Number.EPSILON) * 10) / 10);

    const input = new TextInputBuilder()
        .setCustomId(VOLUME_INPUT_ID)
        .setPlaceholder('e.g. 0.5 or 50')
        .setValue(initialValue)
        .setStyle(TextInputStyle.Short)
        .setRequired(true);

    const label = new LabelBuilder()
        .setLabel('Volume (0-1 or 0-100)')
        .setTextInputComponent(input);

    return new ModalBuilder()
        .setCustomId(VOLUME_MODAL_ID)
        .setTitle('Set Volume')
        .addLabelComponents(label);
}

async function deleteSessionMessage(session: ActiveVolumeSession): Promise<void> {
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

export class VolumeSessionStore {
    private readonly sessionsByMessageId = new Map<string, ActiveVolumeSession>();
    private readonly activeMessageIdByOwner = new Map<string, string>();
    private readonly timeoutMs: number;

    constructor(timeoutMs: number = DEFAULT_TABLE_TIMEOUT_MS) {
        this.timeoutMs = timeoutMs;
    }

    get size(): number {
        return this.sessionsByMessageId.size;
    }

    getSession(interaction: ButtonInteraction | ModalSubmitInteraction): ActiveVolumeSession | undefined {
        const messageId = interaction.message?.id;
        if (messageId) {
            return this.sessionsByMessageId.get(messageId);
        }
        const activeMessageId = this.activeMessageIdByOwner.get(getFallbackKey(interaction));
        return activeMessageId ? this.sessionsByMessageId.get(activeMessageId) : undefined;
    }

    private scheduleExpiration(session: ActiveVolumeSession): void {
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
        ownerKey: string,
        interaction: VolumeOriginInteraction
    ): ActiveVolumeSession {
        const existing = this.sessionsByMessageId.get(messageId);
        if (existing) {
            clearTimeout(existing.timer);
        }

        const session: ActiveVolumeSession = {
            messageId,
            guildId,
            ownerKey,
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

    touchSession(session: ActiveVolumeSession, interaction: VolumeOriginInteraction): void {
        session.latestInteraction = interaction;
        this.scheduleExpiration(session);
    }

    detachForOwner(ownerKey: string): ActiveVolumeSession | undefined {
        const messageId = this.activeMessageIdByOwner.get(ownerKey);
        if (!messageId) return undefined;
        return this.detachByMessageId(messageId);
    }

    detachByMessageId(messageId: string): ActiveVolumeSession | undefined {
        const session = this.sessionsByMessageId.get(messageId);
        if (!session) return undefined;

        clearTimeout(session.timer);
        this.sessionsByMessageId.delete(session.messageId);
        if (this.activeMessageIdByOwner.get(session.ownerKey) === session.messageId) {
            this.activeMessageIdByOwner.delete(session.ownerKey);
        }
        return session;
    }

    async broadcastUpdate(
        guildId: string,
        payload: VolumePayload,
        excludeMessageId?: string
    ): Promise<void> {
        const targets: ActiveVolumeSession[] = [];
        for (const session of this.sessionsByMessageId.values()) {
            if (session.guildId === guildId && session.messageId !== excludeMessageId) {
                targets.push(session);
            }
        }

        await Promise.all(
            targets.map(async session => {
                try {
                    await session.originInteraction.editReply(payload);
                } catch {
                    if (session.latestInteraction && session.latestInteraction !== session.originInteraction) {
                        try {
                            await session.latestInteraction.editReply(payload);
                            return;
                        } catch {
                            // Fall through to detach stale session.
                        }
                    }
                    this.detachByMessageId(session.messageId);
                }
            })
        );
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

export function getOrCreateVolumeStore(timeoutMs: number = DEFAULT_TABLE_TIMEOUT_MS): VolumeSessionStore {
    const globalObj = globalThis as any;
    if (!globalObj.__volumeSessionStore) {
        globalObj.__volumeSessionStore = new VolumeSessionStore(timeoutMs);
    }
    return globalObj.__volumeSessionStore;
}

const volumeStore = getOrCreateVolumeStore();

export async function dismissExpiredVolume(
    interaction: ButtonInteraction | ModalSubmitInteraction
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
            .reply({ content: 'This volume control has expired.', flags: MessageFlags.Ephemeral })
            .catch(() => {});
    }
}

export const data = new SlashCommandBuilder()
    .setName('volume')
    .setDescription('Display or set the volume of the bot. Accepts input as 0-1 or 0-100.')
    .addNumberOption(opt =>
        opt
            .setName('level')
            .setDescription('Volume level (0-1 or 0-100)')
            .setRequired(false)
    );

export async function execute(interaction: ChatInputCommandInteraction) {
    const server = interaction.guildId ? global.servers.get(interaction.guildId) : undefined;
    if (!server) {
        return interaction.reply({ content: 'This command can only be used in a server.', flags: MessageFlags.Ephemeral });
    }

    const vc = (interaction.member as GuildMember | null)?.voice?.channel;
    if (!vc) {
        return interaction.reply({ content: 'You must be in a Voice Channel to change the volume.', flags: MessageFlags.Ephemeral });
    }

    const level = interaction.options.getNumber('level');
    if (level !== null) {
        const parsed = parseVolumeInput(String(level), server.max_volume);
        if (parsed.error || parsed.value === undefined) {
            return interaction.reply({
                content: parsed.error ?? 'Invalid volume level.',
                flags: MessageFlags.Ephemeral,
            });
        }
        setServerVolume(server, parsed.value);
    }

    const payload = buildVolumeMessage(server);
    const ownerKey = getFallbackKey(interaction);
    const oldSession = volumeStore.detachForOwner(ownerKey);

    const [response] = await Promise.all([
        interaction.reply({
            ...payload,
            flags: MessageFlags.Ephemeral,
            withResponse: true,
        }),
        oldSession ? deleteSessionMessage(oldSession) : Promise.resolve(),
    ]);

    const messageId = response.resource?.message?.id || ownerKey;
    volumeStore.setSession(messageId, interaction.guildId!, ownerKey, interaction);

    if (level !== null) {
        await volumeStore.broadcastUpdate(interaction.guildId!, payload, messageId);
        UTIL.notifyGuildAudioStateChange(interaction.guildId!);
    }
}

export async function handleVolumeButton(interaction: ButtonInteraction) {
    const session = volumeStore.getSession(interaction);
    if (!session) {
        await dismissExpiredVolume(interaction);
        return;
    }

    const server = interaction.guildId ? global.servers.get(interaction.guildId) : undefined;
    if (!server) {
        return interaction.reply({ content: 'This command can only be used in a server.', flags: MessageFlags.Ephemeral });
    }

    const vc = (interaction.member as GuildMember | null)?.voice?.channel;
    if (!vc) {
        return interaction.reply({ content: 'You must be in a Voice Channel to change the volume.', flags: MessageFlags.Ephemeral });
    }

    switch (interaction.customId) {
        case VOLUME_CURRENT_ID:
            await interaction.showModal(buildVolumeModal(server));
            return;
        case VOLUME_MUTE_ID:
            toggleServerMute(server);
            break;
        case VOLUME_DOWN_ID:
            setServerVolume(server, server.volume - VOLUME_STEP);
            break;
        case VOLUME_UP_ID:
            setServerVolume(server, server.volume + VOLUME_STEP);
            break;
        case VOLUME_RESET_ID:
            setServerVolume(server, server.default_volume);
            break;
        default:
            return;
    }

    const payload = buildVolumeMessage(server);
    await interaction.update(payload);
    volumeStore.touchSession(session, interaction);
    await volumeStore.broadcastUpdate(interaction.guildId!, payload, interaction.message.id);
    UTIL.notifyGuildAudioStateChange(interaction.guildId!);
}

export async function handleVolumeModal(interaction: ModalSubmitInteraction) {
    if (interaction.customId !== VOLUME_MODAL_ID) return;

    const session = volumeStore.getSession(interaction);
    if (!session) {
        await dismissExpiredVolume(interaction);
        return;
    }

    const server = interaction.guildId ? global.servers.get(interaction.guildId) : undefined;
    if (!server) {
        return interaction.reply({ content: 'This command can only be used in a server.', flags: MessageFlags.Ephemeral });
    }

    const vc = (interaction.member as GuildMember | null)?.voice?.channel;
    if (!vc) {
        return interaction.reply({ content: 'You must be in a Voice Channel to change the volume.', flags: MessageFlags.Ephemeral });
    }

    const rawInput = interaction.fields.getTextInputValue(VOLUME_INPUT_ID);
    const parsed = parseVolumeInput(rawInput, server.max_volume);
    if (parsed.error || parsed.value === undefined) {
        return interaction.reply({
            content: parsed.error ?? 'Invalid volume level.',
            flags: MessageFlags.Ephemeral,
        });
    }

    setServerVolume(server, parsed.value);
    const payload = buildVolumeMessage(server);

    if (interaction.isFromMessage()) {
        await interaction.update(payload);
        volumeStore.touchSession(session, interaction);
        await volumeStore.broadcastUpdate(interaction.guildId!, payload, interaction.message.id);
        UTIL.notifyGuildAudioStateChange(interaction.guildId!);
    } else {
        await interaction.reply({
            content: `Set volume to ${formatVolumePercent(server.volume)}.`,
            flags: MessageFlags.Ephemeral,
        });
        await volumeStore.broadcastUpdate(interaction.guildId!, payload);
        UTIL.notifyGuildAudioStateChange(interaction.guildId!);
    }
}
