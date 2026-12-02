import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    LabelBuilder,
    MessageFlags,
    ModalBuilder,
    StringSelectMenuBuilder,
    StringSelectMenuOptionBuilder,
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

export interface TableState<TField extends string = string> {
    searchTerm: string | null;
    page: number;
    totalPages: number;
    sortField?: TField;
    sortDirection?: SortDirection;
}

export type PaginatedInteraction = ChatInputCommandInteraction | ButtonInteraction | ModalSubmitInteraction;
export type TableComponentInteraction = ButtonInteraction | ModalSubmitInteraction | StringSelectMenuInteraction;

export interface RenderPaginatedTableOptions<TItem, TField extends string = string> {
    interaction: PaginatedInteraction;
    store: TableSessionStore<TField>;
    prefix: string;
    items: TItem[];
    page: number;
    tableOptions: any;
    mapRow: (item: TItem, index: number) => Record<string, any>;
    buildExtraRows?: (
        displayedItems: TItem[],
        page: number,
        totalPages: number
    ) => ActionRowBuilder<MessageActionRowComponentBuilder>[];
    stateExtras?: {
        searchTerm?: string | null;
        sortField?: TField;
        sortDirection?: SortDirection;
    };
    emptyContent?: string;
    emptyUpdateContent?: string;
    pageSize?: number;
}

export const DEFAULT_PAGE_SIZE = 20;
export const DISCORD_MAX_CHARS = 2000;
export const NAME_MAX_LEN = 45;
// Keep below Discord's 15-minute interaction webhook token lifetime so deleteReply succeeds.
export const DEFAULT_TABLE_TIMEOUT_MS = 14 * 60 * 1000;

interface ActiveTableSession<TField extends string> {
    messageId: string;
    ownerKey: string;
    state: TableState<TField>;
    originInteraction: PaginatedInteraction;
    latestInteraction: PaginatedInteraction;
    timer: ReturnType<typeof setTimeout>;
}

async function deleteSessionMessage<TField extends string>(session: ActiveTableSession<TField>): Promise<void> {
    try {
        await session.latestInteraction.deleteReply();
    } catch {
        if (session.originInteraction !== session.latestInteraction) {
            try {
                await session.originInteraction.deleteReply();
            } catch {
                // Ignore if already dismissed or token expired.
            }
        }
    }
}

export class TableSessionStore<TField extends string = string> {
    private readonly sessionsByMessageId = new Map<string, ActiveTableSession<TField>>();
    private readonly activeMessageIdByOwner = new Map<string, string>();
    private readonly timeoutMs: number;

    constructor(timeoutMs: number = DEFAULT_TABLE_TIMEOUT_MS) {
        this.timeoutMs = timeoutMs;
    }

    get size(): number {
        return this.sessionsByMessageId.size;
    }

    getState(interaction: TableComponentInteraction): TableState<TField> | undefined {
        const messageId = interaction.message?.id;
        if (messageId) {
            return this.sessionsByMessageId.get(messageId)?.state;
        }
        const activeMessageId = this.activeMessageIdByOwner.get(getFallbackKey(interaction));
        return activeMessageId ? this.sessionsByMessageId.get(activeMessageId)?.state : undefined;
    }

    setSession(
        messageId: string,
        ownerKey: string,
        state: TableState<TField>,
        interaction: PaginatedInteraction
    ): void {
        const existing = this.sessionsByMessageId.get(messageId);
        if (existing) {
            clearTimeout(existing.timer);
        }

        const timer = setTimeout(() => {
            void this.expireSession(messageId);
        }, this.timeoutMs);
        timer.unref?.();

        const session: ActiveTableSession<TField> = {
            messageId,
            ownerKey,
            state,
            originInteraction: existing?.originInteraction ?? interaction,
            latestInteraction: interaction,
            timer,
        };

        this.sessionsByMessageId.set(messageId, session);
        this.activeMessageIdByOwner.set(ownerKey, messageId);
    }

    detachForOwner(ownerKey: string): ActiveTableSession<TField> | undefined {
        const messageId = this.activeMessageIdByOwner.get(ownerKey);
        if (!messageId) return undefined;
        return this.detachByMessageId(messageId);
    }

    detachByMessageId(messageId: string): ActiveTableSession<TField> | undefined {
        const session = this.sessionsByMessageId.get(messageId);
        if (!session) return undefined;

        clearTimeout(session.timer);
        this.sessionsByMessageId.delete(messageId);
        if (this.activeMessageIdByOwner.get(session.ownerKey) === messageId) {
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
            await deleteSessionMessage(session);
        }
    }

    async dismissByMessageId(messageId: string): Promise<void> {
        const session = this.detachByMessageId(messageId);
        if (session) {
            await deleteSessionMessage(session);
        }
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

export function getOrCreateTableStore<TField extends string = string>(
    name: string,
    timeoutMs: number = DEFAULT_TABLE_TIMEOUT_MS
): TableSessionStore<TField> {
    const globalObj = globalThis as any;
    if (!globalObj.__tableSessionStores) {
        globalObj.__tableSessionStores = new Map<string, TableSessionStore<any>>();
    }
    const stores: Map<string, TableSessionStore<any>> = globalObj.__tableSessionStores;
    let store = stores.get(name);
    if (!store) {
        store = new TableSessionStore<TField>(timeoutMs);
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

export function buildTableContent<TItem>(
    items: TItem[],
    page: number,
    tableOptions: any,
    mapRow: (item: TItem, index: number) => Record<string, any>,
    pageSize: number = DEFAULT_PAGE_SIZE
): { content: string; page: number; totalPages: number; displayedItems: TItem[] } {
    const totalPages = Math.max(1, Math.ceil(items.length / pageSize));
    const clampedPage = Math.min(Math.max(1, page), totalPages);
    const startIdx = (clampedPage - 1) * pageSize;
    const displayedItems = items.slice(startIdx, startIdx + pageSize);
    const pageRows = displayedItems.map((item, idx) => mapRow(item, startIdx + idx));

    let table = asciitable(tableOptions, pageRows);
    while (table.length + 6 > DISCORD_MAX_CHARS && pageRows.length > 1) {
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

export async function handlePaginationButton<TField extends string>(
    interaction: ButtonInteraction,
    prefix: string,
    state: TableState<TField>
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

export async function handlePageJumpModal<TField extends string>(
    interaction: ModalSubmitInteraction,
    prefix: string,
    _state: TableState<TField>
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

export function getState<TField extends string>(
    store: TableSessionStore<TField>,
    interaction: TableComponentInteraction
): TableState<TField> | undefined {
    return store.getState(interaction);
}

export async function sendOrUpdatePaginatedMessage<TField extends string>(
    interaction: PaginatedInteraction,
    store: TableSessionStore<TField>,
    state: TableState<TField>,
    content: string,
    components: ActionRowBuilder<MessageActionRowComponentBuilder>[]
): Promise<void> {
    const ownerKey = getFallbackKey(interaction);

    if (interaction.isButton() || (interaction.isModalSubmit() && interaction.isFromMessage())) {
        await interaction.update({ content, components });
        store.setSession(interaction.message.id, ownerKey, state, interaction);
        return;
    }

    const oldSession = store.detachForOwner(ownerKey);
    const [response] = await Promise.all([
        interaction.reply({
            content,
            components,
            flags: MessageFlags.Ephemeral,
            withResponse: true,
        }),
        oldSession ? deleteSessionMessage(oldSession) : Promise.resolve(),
    ]);

    const messageId = response.resource?.message?.id || ownerKey;
    store.setSession(messageId, ownerKey, state, interaction);
}

export async function renderPaginatedTable<TItem, TField extends string = string>(
    options: RenderPaginatedTableOptions<TItem, TField>
): Promise<void> {
    const {
        interaction,
        store,
        prefix,
        items,
        page,
        tableOptions,
        mapRow,
        buildExtraRows,
        stateExtras,
        emptyContent,
        emptyUpdateContent,
        pageSize = DEFAULT_PAGE_SIZE,
    } = options;

    if (items.length === 0 && (emptyContent !== undefined || emptyUpdateContent !== undefined)) {
        if (interaction.isButton() || (interaction.isModalSubmit() && interaction.isFromMessage())) {
            store.clearByMessageId(interaction.message.id);
            await interaction.update({
                content: emptyUpdateContent ?? emptyContent!,
                components: [],
            });
            return;
        }

        const ownerKey = getFallbackKey(interaction);
        const oldSession = store.detachForOwner(ownerKey);
        await Promise.all([
            interaction.reply({
                content: emptyContent ?? emptyUpdateContent!,
                flags: MessageFlags.Ephemeral,
            }),
            oldSession ? deleteSessionMessage(oldSession) : Promise.resolve(),
        ]);
        return;
    }

    const { content, page: clampedPage, totalPages, displayedItems } = buildTableContent(
        items,
        page,
        tableOptions,
        mapRow,
        pageSize
    );

    const components: ActionRowBuilder<MessageActionRowComponentBuilder>[] = [
        buildPaginationRow(prefix, clampedPage, totalPages),
        ...(buildExtraRows ? buildExtraRows(displayedItems, clampedPage, totalPages) : []),
    ];

    const state: TableState<TField> = {
        searchTerm: stateExtras?.searchTerm ?? null,
        page: clampedPage,
        totalPages,
        ...(stateExtras?.sortField !== undefined ? { sortField: stateExtras.sortField } : {}),
        ...(stateExtras?.sortDirection !== undefined ? { sortDirection: stateExtras.sortDirection } : {}),
    };

    await sendOrUpdatePaginatedMessage(interaction, store, state, content, components);
}
