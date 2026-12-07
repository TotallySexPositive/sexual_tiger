import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ContainerBuilder,
    escapeMarkdown,
    LabelBuilder,
    MessageFlags,
    ModalBuilder,
    SectionBuilder,
    StringSelectMenuBuilder,
    StringSelectMenuOptionBuilder,
    TextDisplayBuilder,
    TextInputBuilder,
    TextInputStyle,
} from 'discord.js';
import type {
    ButtonInteraction,
    ChatInputCommandInteraction,
    MessageActionRowComponentBuilder,
    ModalSubmitInteraction,
    StringSelectMenuInteraction,
} from 'discord.js';
import asciitable from 'asciitable';

export type SortDirection = 'ASC' | 'DESC';

export interface SortButtonConfig<TField extends string> {
    customId: string;
    field: TField;
    label: string;
}

export interface ActionButtonConfig {
    customId: string;
    label: string;
    style: ButtonStyle;
    disabled?: boolean;
}

export interface TableState<TField extends string = string, TMeta = Record<string, any>> {
    searchTerm: string | null;
    page: number;
    totalPages: number;
    sortField?: TField;
    sortDirection?: SortDirection;
    meta?: TMeta;
}

export type PaginatedInteraction = ChatInputCommandInteraction | ButtonInteraction | ModalSubmitInteraction;
export type TableComponentInteraction = ButtonInteraction | ModalSubmitInteraction | StringSelectMenuInteraction;

export interface BuildV2TableContainerOptions<TItem> {
    prefix: string;
    getRowLabel: (item: TItem, index: number) => string;
    getRowValue: (item: TItem, index: number) => string;
    getRowDetails?: (item: TItem, index: number) => string | null | undefined;
    playButtonLabel?: string;
    header?: string;
    pageSize?: number;
}

export interface RenderPaginatedTableOptions<
    TItem,
    TField extends string = string,
    TMeta = Record<string, any>
> {
    interaction: PaginatedInteraction;
    store: TableSessionStore<TField, TMeta>;
    prefix: string;
    items: TItem[];
    page: number;
    getRowLabel: (item: TItem, index: number) => string;
    getRowValue: (item: TItem, index: number) => string;
    getRowDetails?: (item: TItem, index: number) => string | null | undefined;
    playButtonLabel?: string;
    hideControlsOnSinglePage?: boolean;
    buildExtraRows?: (
        displayedItems: TItem[],
        page: number,
        totalPages: number
    ) => ActionRowBuilder<MessageActionRowComponentBuilder>[];
    stateExtras?: {
        searchTerm?: string | null;
        sortField?: TField;
        sortDirection?: SortDirection;
        meta?: TMeta;
    };
    header?: string;
    emptyContent?: string;
    emptyUpdateContent?: string;
    pageSize?: number;
}

export const DEFAULT_PAGE_SIZE = 12;
export const DISCORD_MAX_CHARS = 2000;
export const NAME_MAX_LEN = 45;
export const BRAILLE_WIDTH_RATIO = 0.7;
// Keep below Discord's 15-minute interaction webhook token lifetime so deleteReply/editReply succeed.
export const DEFAULT_TABLE_TIMEOUT_MS = 14 * 60 * 1000;

interface ActiveTableSession<TField extends string, TMeta = Record<string, any>> {
    tableMessageId: string;
    controlsMessageId?: string;
    ownerKey: string;
    state: TableState<TField, TMeta>;
    originInteraction: PaginatedInteraction;
    latestTableInteraction?: PaginatedInteraction;
    latestControlsInteraction?: PaginatedInteraction;
    maxExpiresAt: number;
    timer: ReturnType<typeof setTimeout>;
}

async function deleteSessionMessages<TField extends string, TMeta = Record<string, any>>(
    session: ActiveTableSession<TField, TMeta>
): Promise<void> {
    const deleteTable = async () => {
        try {
            await session.originInteraction.deleteReply();
        } catch {
            if (session.latestTableInteraction && session.latestTableInteraction !== session.originInteraction) {
                try {
                    await session.latestTableInteraction.deleteReply();
                } catch {
                    // Ignore if already dismissed or token expired.
                }
            }
        }
    };

    const deleteControls = async () => {
        if (!session.controlsMessageId) return;
        try {
            await session.originInteraction.deleteReply(session.controlsMessageId);
        } catch {
            if (session.latestControlsInteraction) {
                try {
                    await session.latestControlsInteraction.deleteReply();
                } catch {
                    // Ignore if already dismissed or token expired.
                }
            }
        }
    };

    await Promise.all([deleteTable(), deleteControls()]);
}

export class TableSessionStore<TField extends string = string, TMeta = Record<string, any>> {
    private readonly sessionsByMessageId = new Map<string, ActiveTableSession<TField, TMeta>>();
    private readonly activeMessageIdByOwner = new Map<string, string>();
    private readonly timeoutMs: number;

    constructor(timeoutMs: number = DEFAULT_TABLE_TIMEOUT_MS) {
        this.timeoutMs = timeoutMs;
    }

    get size(): number {
        const unique = new Set<ActiveTableSession<TField, TMeta>>();
        for (const session of this.sessionsByMessageId.values()) {
            unique.add(session);
        }
        return unique.size;
    }

    getSession(interaction: TableComponentInteraction): ActiveTableSession<TField, TMeta> | undefined {
        const messageId = interaction.message?.id;
        if (messageId) {
            return this.sessionsByMessageId.get(messageId);
        }
        const activeMessageId = this.activeMessageIdByOwner.get(getFallbackKey(interaction));
        return activeMessageId ? this.sessionsByMessageId.get(activeMessageId) : undefined;
    }

    getState(interaction: TableComponentInteraction): TableState<TField, TMeta> | undefined {
        return this.getSession(interaction)?.state;
    }

    private scheduleExpiration(session: ActiveTableSession<TField, TMeta>): void {
        clearTimeout(session.timer);
        const remainingMs = Math.max(0, Math.min(this.timeoutMs, session.maxExpiresAt - Date.now()));
        const timer = setTimeout(() => {
            void this.expireSession(session.tableMessageId);
        }, remainingMs);
        timer.unref?.();
        session.timer = timer;
    }

    setSession(
        tableMessageId: string,
        ownerKey: string,
        state: TableState<TField, TMeta>,
        interaction: PaginatedInteraction,
        controlsMessageId?: string
    ): void {
        const existing = this.sessionsByMessageId.get(tableMessageId);
        if (existing) {
            clearTimeout(existing.timer);
            if (existing.controlsMessageId && existing.controlsMessageId !== controlsMessageId) {
                this.sessionsByMessageId.delete(existing.controlsMessageId);
            }
        }

        const resolvedControlsId = controlsMessageId ?? existing?.controlsMessageId;
        const session: ActiveTableSession<TField, TMeta> = {
            tableMessageId,
            ...(resolvedControlsId ? { controlsMessageId: resolvedControlsId } : {}),
            ownerKey,
            state,
            originInteraction: existing?.originInteraction ?? interaction,
            latestTableInteraction: existing ? interaction : interaction,
            ...(existing?.latestControlsInteraction
                ? { latestControlsInteraction: existing.latestControlsInteraction }
                : {}),
            maxExpiresAt: existing?.maxExpiresAt ?? (Date.now() + this.timeoutMs),
            timer: undefined as unknown as ReturnType<typeof setTimeout>,
        };

        this.scheduleExpiration(session);

        this.sessionsByMessageId.set(tableMessageId, session);
        if (session.controlsMessageId) {
            this.sessionsByMessageId.set(session.controlsMessageId, session);
        }
        this.activeMessageIdByOwner.set(ownerKey, tableMessageId);
    }

    updateSession(
        session: ActiveTableSession<TField, TMeta>,
        state: TableState<TField, TMeta>,
        interaction: PaginatedInteraction
    ): void {
        session.state = state;
        const msgId = interaction.isButton() || (interaction.isModalSubmit() && interaction.isFromMessage())
            ? interaction.message?.id
            : undefined;
        if (msgId && session.controlsMessageId && msgId === session.controlsMessageId) {
            session.latestControlsInteraction = interaction;
        } else {
            session.latestTableInteraction = interaction;
        }
        this.scheduleExpiration(session);
    }

    detachForOwner(ownerKey: string): ActiveTableSession<TField, TMeta> | undefined {
        const tableMessageId = this.activeMessageIdByOwner.get(ownerKey);
        if (!tableMessageId) return undefined;
        return this.detachByMessageId(tableMessageId);
    }

    detachByMessageId(messageId: string): ActiveTableSession<TField, TMeta> | undefined {
        const session = this.sessionsByMessageId.get(messageId);
        if (!session) return undefined;

        clearTimeout(session.timer);
        this.sessionsByMessageId.delete(session.tableMessageId);
        if (session.controlsMessageId) {
            this.sessionsByMessageId.delete(session.controlsMessageId);
        }
        if (this.activeMessageIdByOwner.get(session.ownerKey) === session.tableMessageId) {
            this.activeMessageIdByOwner.delete(session.ownerKey);
        }
        return session;
    }

    clearByMessageId(messageId: string): void {
        this.detachByMessageId(messageId);
    }

    async dismissForOwner(ownerKey: string): Promise<void> {
        const session = this.detachForOwner(ownerKey);
        if (session) {
            await deleteSessionMessages(session);
        }
    }

    async dismissByMessageId(messageId: string): Promise<void> {
        const session = this.detachByMessageId(messageId);
        if (session) {
            await deleteSessionMessages(session);
        }
    }

    private async expireSession(messageId: string): Promise<void> {
        const session = this.detachByMessageId(messageId);
        if (session) {
            await deleteSessionMessages(session);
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

export function getOrCreateTableStore<TField extends string = string, TMeta = Record<string, any>>(
    name: string,
    timeoutMs: number = DEFAULT_TABLE_TIMEOUT_MS
): TableSessionStore<TField, TMeta> {
    const globalObj = globalThis as any;
    if (!globalObj.__tableSessionStores) {
        globalObj.__tableSessionStores = new Map<string, TableSessionStore<any, any>>();
    }
    const stores: Map<string, TableSessionStore<any, any>> = globalObj.__tableSessionStores;
    let store = stores.get(name);
    if (!store) {
        store = new TableSessionStore<TField, TMeta>(timeoutMs);
        stores.set(name, store);
    }
    return store;
}

export async function dismissExpiredTable(interaction: TableComponentInteraction): Promise<void> {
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
        await interaction.reply({ content: "This table has expired.", flags: MessageFlags.Ephemeral }).catch(() => {});
    }
}

export function truncateText(text: string, maxLen: number = NAME_MAX_LEN): string {
    if (text.length > maxLen) {
        return text.substring(0, maxLen - 3) + "...";
    }
    return text;
}

export function formatFixedRowLabel(text?: string, maxWidth: number = NAME_MAX_LEN): string {
    const trimmed = (text || "Unknown").trim() || "Unknown";
    const truncated = truncateText(trimmed, maxWidth);
    const escaped = escapeMarkdown(truncated, {
        bulletedList: true,
        heading: true,
        maskedLink: true,
        numberedList: true,
    }).replace(/^>/, '\\>');
    const padCount = Math.max(0, Math.round((maxWidth - truncated.length) * BRAILLE_WIDTH_RATIO));
    return `**${escaped}**${'\u2800'.repeat(padCount)}`;
}

export function buildRowPlayCustomId(prefix: string, index: number, value: string): string {
    return `${prefix}_play_${index}_${value}`;
}

export function parseRowPlayButton(
    interaction: ButtonInteraction,
    prefix: string
): { index: number; value: string } | null {
    const escapedPrefix = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = interaction.customId.match(new RegExp(`^${escapedPrefix}_play_(\\d+)_(.+)$`));
    if (!match) return null;
    return {
        index: Number.parseInt(match[1], 10),
        value: match[2],
    };
}

export function formatDuration(seconds?: number | null): string {
    if (seconds === undefined || seconds === null || !Number.isFinite(seconds) || seconds < 0) {
        return '0:00';
    }
    const totalSeconds = Math.floor(seconds);
    const mins = Math.floor(totalSeconds / 60);
    const secs = totalSeconds % 60;
    return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function formatSongDetails(song: {
    song_id?: number;
    duration?: number | null;
    num_plays?: number | null;
}): string {
    const plays = song.num_plays ?? 0;
    return `ID: ${song.song_id ?? '?'} • ${formatDuration(song.duration)} • ${plays} ${plays === 1 ? 'play' : 'plays'}`;
}

export function buildV2TableContainer<TItem>(
    items: TItem[],
    page: number,
    options: BuildV2TableContainerOptions<TItem>
): { container: ContainerBuilder; page: number; totalPages: number; displayedItems: TItem[] } {
    const {
        prefix,
        getRowLabel,
        getRowValue,
        getRowDetails,
        playButtonLabel = '▶ Play',
        header,
        pageSize = DEFAULT_PAGE_SIZE,
    } = options;

    const totalPages = Math.max(1, Math.ceil(items.length / pageSize));
    const clampedPage = Math.min(Math.max(1, page), totalPages);
    const startIdx = (clampedPage - 1) * pageSize;
    const displayedItems = items.slice(startIdx, startIdx + pageSize);

    const container = new ContainerBuilder().setAccentColor(0x5301b6);

    if (header) {
        container.addTextDisplayComponents(new TextDisplayBuilder().setContent(header));
    }

    if (displayedItems.length === 0) {
        container.addTextDisplayComponents(new TextDisplayBuilder().setContent('*No results found.*'));
    } else {
        displayedItems.forEach((item, idx) => {
            const globalIndex = startIdx + idx;
            const labelText = formatFixedRowLabel(getRowLabel(item, globalIndex));
            const rawDetails = getRowDetails ? getRowDetails(item, globalIndex) : null;
            const trimmedDetails = rawDetails ? rawDetails.trim() : '';
            const escapedDetails = trimmedDetails
                ? escapeMarkdown(trimmedDetails, {
                      bulletedList: true,
                      heading: true,
                      maskedLink: true,
                      numberedList: true,
                  }).replace(/^>/, '\\>')
                : '';
            const displayText = escapedDetails ? `${labelText}\n-# ${escapedDetails}` : labelText;
            const valueStr = getRowValue(item, globalIndex);

            const section = new SectionBuilder()
                .addTextDisplayComponents(new TextDisplayBuilder().setContent(displayText))
                .setButtonAccessory(
                    new ButtonBuilder()
                        .setCustomId(buildRowPlayCustomId(prefix, globalIndex, valueStr))
                        .setLabel(playButtonLabel)
                        .setStyle(ButtonStyle.Success)
                );

            container.addSectionComponents(section);
        });
    }

    return {
        container,
        page: clampedPage,
        totalPages,
        displayedItems,
    };
}

export function buildTableContent<TItem>(
    items: TItem[],
    page: number,
    tableOptions: any,
    mapRow: (item: TItem, index: number) => Record<string, any>,
    pageSize: number = DEFAULT_PAGE_SIZE,
    maxChars: number = DISCORD_MAX_CHARS
): { content: string; page: number; totalPages: number; displayedItems: TItem[] } {
    const totalPages = Math.max(1, Math.ceil(items.length / pageSize));
    const clampedPage = Math.min(Math.max(1, page), totalPages);
    const startIdx = (clampedPage - 1) * pageSize;
    const displayedItems = items.slice(startIdx, startIdx + pageSize);
    const pageRows = displayedItems.map((item, idx) => mapRow(item, startIdx + idx));

    let table = asciitable(tableOptions, pageRows);
    while (table.length + 6 > maxChars && pageRows.length > 1) {
        pageRows.pop();
        displayedItems.pop();
        table = asciitable(tableOptions, pageRows);
    }

    return {
        content: "```" + table + "```",
        page: clampedPage,
        totalPages,
        displayedItems,
    };
}

export function buildButtonRow(buttons: ActionButtonConfig[]): ActionRowBuilder<ButtonBuilder> {
    const builders = buttons.map(({ customId, label, style, disabled }) => {
        const btn = new ButtonBuilder()
            .setCustomId(customId)
            .setLabel(label)
            .setStyle(style);
        if (disabled !== undefined) {
            btn.setDisabled(disabled);
        }
        return btn;
    });

    return new ActionRowBuilder<ButtonBuilder>().addComponents(...builders);
}

export function buildPaginationRow(prefix: string, page: number, totalPages: number): ActionRowBuilder<ButtonBuilder> {
    return buildButtonRow([
        { customId: `${prefix}_first`, label: '<<', style: ButtonStyle.Secondary, disabled: page <= 1 },
        { customId: `${prefix}_prev`, label: '<', style: ButtonStyle.Secondary, disabled: page <= 1 },
        { customId: `${prefix}_pageinfo`, label: `${page}/${totalPages}`, style: ButtonStyle.Primary },
        { customId: `${prefix}_next`, label: '>', style: ButtonStyle.Secondary, disabled: page >= totalPages },
        { customId: `${prefix}_last`, label: '>>', style: ButtonStyle.Secondary, disabled: page >= totalPages },
    ]);
}

export function buildSortRow<TField extends string>(
    sortButtonsConfig: SortButtonConfig<TField>[],
    openModalCustomId: string,
    sortField: TField,
    sortDirection: SortDirection
): ActionRowBuilder<ButtonBuilder> {
    const dirIcon = sortDirection === 'ASC' ? '▲' : '▼';

    const buttons: ActionButtonConfig[] = sortButtonsConfig.map(({ customId, field, label }) => {
        const isActive = sortField === field;
        return {
            customId,
            label: isActive ? `${label} ${dirIcon}` : label,
            style: isActive ? ButtonStyle.Success : ButtonStyle.Secondary,
        };
    });

    buttons.push({
        customId: openModalCustomId,
        label: 'Search',
        style: ButtonStyle.Primary,
    });

    return buildButtonRow(buttons);
}

export function buildSearchModal(
    customId: string,
    title: string,
    inputCustomId: string,
    labelText: string,
    placeholder: string
): ModalBuilder {
    const input = new TextInputBuilder()
        .setCustomId(inputCustomId)
        .setPlaceholder(placeholder)
        .setStyle(TextInputStyle.Short)
        .setRequired(false);

    const label = new LabelBuilder()
        .setLabel(labelText)
        .setTextInputComponent(input);

    return new ModalBuilder()
        .setCustomId(customId)
        .setTitle(title)
        .addLabelComponents(label);
}

export function buildPageJumpModal(
    customId: string,
    inputCustomId: string,
    currentPage: number,
    totalPages: number
): ModalBuilder {
    const input = new TextInputBuilder()
        .setCustomId(inputCustomId)
        .setPlaceholder(`1 - ${totalPages}`)
        .setValue(String(currentPage))
        .setStyle(TextInputStyle.Short)
        .setRequired(true);

    const label = new LabelBuilder()
        .setLabel(`Page Number (1-${totalPages})`)
        .setTextInputComponent(input);

    return new ModalBuilder()
        .setCustomId(customId)
        .setTitle('Jump to Page')
        .addLabelComponents(label);
}

export function getPageJumpModalIds(prefix: string): { modalId: string; inputId: string } {
    return {
        modalId: `${prefix}_page_modal`,
        inputId: `${prefix}_page_input`,
    };
}

export async function handlePaginationButton<TField extends string, TMeta = Record<string, any>>(
    interaction: ButtonInteraction,
    prefix: string,
    state: TableState<TField, TMeta>
): Promise<{ handled: boolean; page?: number }> {
    switch (interaction.customId) {
        case `${prefix}_first`:
            return { handled: true, page: 1 };
        case `${prefix}_prev`:
            return { handled: true, page: Math.max(1, state.page - 1) };
        case `${prefix}_next`:
            return { handled: true, page: state.page + 1 };
        case `${prefix}_last`:
            return { handled: true, page: Number.MAX_SAFE_INTEGER };
        case `${prefix}_pageinfo`: {
            const { modalId, inputId } = getPageJumpModalIds(prefix);
            await interaction.showModal(
                buildPageJumpModal(modalId, inputId, state.page, state.totalPages)
            );
            return { handled: true };
        }
        default:
            return { handled: false };
    }
}

export async function handlePageJumpModal<TField extends string, TMeta = Record<string, any>>(
    interaction: ModalSubmitInteraction,
    prefix: string,
    _state: TableState<TField, TMeta>
): Promise<{ handled: boolean; page?: number }> {
    const { modalId, inputId } = getPageJumpModalIds(prefix);
    if (interaction.customId !== modalId) {
        return { handled: false };
    }

    const rawPage = interaction.fields.getTextInputValue(inputId).trim();
    if (!/^\d+$/.test(rawPage)) {
        await interaction.reply({ content: "Please enter a valid positive page number.", flags: MessageFlags.Ephemeral });
        return { handled: true };
    }

    const targetPage = Number.parseInt(rawPage, 10);
    if (targetPage < 1) {
        await interaction.reply({ content: "Please enter a valid positive page number.", flags: MessageFlags.Ephemeral });
        return { handled: true };
    }

    return { handled: true, page: targetPage };
}

export interface SelectOptionInput {
    label: string;
    description?: string;
    value: string;
}

export function buildSelectRow(
    customId: string,
    placeholder: string,
    items: SelectOptionInput[]
): ActionRowBuilder<StringSelectMenuBuilder> {
    const options = items.map(item => {
        const option = new StringSelectMenuOptionBuilder()
            .setLabel(truncateText(item.label, 100))
            .setValue(item.value);
        if (item.description) {
            option.setDescription(truncateText(item.description, 100));
        }
        return option;
    });

    const selectMenu = new StringSelectMenuBuilder()
        .setCustomId(customId)
        .setPlaceholder(placeholder)
        .addOptions(options);

    return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(selectMenu);
}

export function getFallbackKey(interaction: PaginatedInteraction | TableComponentInteraction): string {
    return `${interaction.guildId}:${interaction.user.id}`;
}

export function getState<TField extends string, TMeta = Record<string, any>>(
    store: TableSessionStore<TField, TMeta>,
    interaction: TableComponentInteraction
): TableState<TField, TMeta> | undefined {
    return store.getState(interaction);
}

export async function updateSessionToTextAndCloseControls<
    TField extends string = string,
    TMeta = Record<string, any>
>(
    interaction: PaginatedInteraction,
    store: TableSessionStore<TField, TMeta>,
    content: string
): Promise<void> {
    if (interaction.isButton() || (interaction.isModalSubmit() && interaction.isFromMessage())) {
        const session = store.getSession(interaction);
        store.detachByMessageId(interaction.message.id);

        const textContainer = new ContainerBuilder()
            .setAccentColor(0x5301b6)
            .addTextDisplayComponents(new TextDisplayBuilder().setContent(content));

        if (session && session.controlsMessageId && interaction.message.id === session.controlsMessageId) {
            await Promise.all([
                session.originInteraction
                    .editReply({
                        components: [textContainer],
                        flags: MessageFlags.IsComponentsV2,
                    })
                    .catch(() => {}),
                (async () => {
                    await interaction.deferUpdate();
                    await interaction.deleteReply().catch(() => {});
                })(),
            ]);
            return;
        }

        await interaction.update({
            components: [textContainer],
            flags: MessageFlags.IsComponentsV2,
        });
        if (session?.controlsMessageId) {
            await session.originInteraction.deleteReply(session.controlsMessageId).catch(() => {});
        }
        return;
    }

    const ownerKey = getFallbackKey(interaction);
    await Promise.all([
        interaction.reply({
            content,
            flags: MessageFlags.Ephemeral,
        }),
        store.dismissForOwner(ownerKey),
    ]);
}

export async function renderPaginatedTable<
    TItem,
    TField extends string = string,
    TMeta = Record<string, any>
>(
    options: RenderPaginatedTableOptions<TItem, TField, TMeta>
): Promise<void> {
    const {
        interaction,
        store,
        prefix,
        items,
        page,
        getRowLabel,
        getRowValue,
        getRowDetails,
        playButtonLabel,
        hideControlsOnSinglePage = false,
        buildExtraRows,
        stateExtras,
        header,
        emptyContent,
        emptyUpdateContent,
        pageSize = DEFAULT_PAGE_SIZE,
    } = options;

    const isUpdate = interaction.isButton() || (interaction.isModalSubmit() && interaction.isFromMessage());

    if (items.length === 0 && (emptyContent !== undefined || emptyUpdateContent !== undefined)) {
        const messageText = isUpdate
            ? (emptyUpdateContent ?? emptyContent!)
            : (emptyContent ?? emptyUpdateContent!);
        await updateSessionToTextAndCloseControls(interaction, store, messageText);
        return;
    }

    const { container, page: clampedPage, totalPages, displayedItems } = buildV2TableContainer(items, page, {
        prefix,
        getRowLabel,
        getRowValue,
        getRowDetails,
        playButtonLabel,
        header,
        pageSize,
    });

    const controlRows: ActionRowBuilder<MessageActionRowComponentBuilder>[] =
        hideControlsOnSinglePage && totalPages <= 1
            ? []
            : [
                  buildPaginationRow(prefix, clampedPage, totalPages),
                  ...(buildExtraRows ? buildExtraRows(displayedItems, clampedPage, totalPages) : []),
              ];

    const state: TableState<TField, TMeta> = {
        searchTerm: stateExtras?.searchTerm ?? null,
        page: clampedPage,
        totalPages,
        ...(stateExtras?.sortField !== undefined ? { sortField: stateExtras.sortField } : {}),
        ...(stateExtras?.sortDirection !== undefined ? { sortDirection: stateExtras.sortDirection } : {}),
        ...(stateExtras?.meta !== undefined ? { meta: stateExtras.meta } : {}),
    };

    if (isUpdate) {
        const session = store.getSession(interaction);
        if (session && session.controlsMessageId && interaction.message.id === session.controlsMessageId) {
            if (controlRows.length > 0) {
                await Promise.all([
                    interaction.update({
                        components: controlRows,
                        flags: MessageFlags.IsComponentsV2,
                    }),
                    session.originInteraction.editReply({
                        components: [container],
                        flags: MessageFlags.IsComponentsV2,
                    }),
                ]);
                store.updateSession(session, state, interaction);
            } else {
                const oldControlsId = session.controlsMessageId;
                delete session.controlsMessageId;
                store.detachByMessageId(oldControlsId);
                await Promise.all([
                    session.originInteraction.editReply({
                        components: [container],
                        flags: MessageFlags.IsComponentsV2,
                    }),
                    (async () => {
                        await interaction.deferUpdate();
                        await interaction.deleteReply().catch(() => {});
                    })(),
                ]);
                store.setSession(session.tableMessageId, session.ownerKey, state, session.originInteraction);
            }
            return;
        }

        await interaction.update({
            components: [container],
            flags: MessageFlags.IsComponentsV2,
        });
        if (session) {
            store.updateSession(session, state, interaction);
        }
        return;
    }

    const ownerKey = getFallbackKey(interaction);
    const oldSession = store.detachForOwner(ownerKey);

    const [response] = await Promise.all([
        interaction.reply({
            components: [container],
            flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
            withResponse: true,
        }),
        oldSession ? deleteSessionMessages(oldSession) : Promise.resolve(),
    ]);

    const tableMessageId = response.resource?.message?.id || ownerKey;
    let controlsMessageId: string | undefined;

    if (controlRows.length > 0) {
        const controlsMsg = await interaction.followUp({
            components: controlRows,
            flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
        });
        controlsMessageId = controlsMsg?.id;
    }

    store.setSession(tableMessageId, ownerKey, state, interaction, controlsMessageId);
}
