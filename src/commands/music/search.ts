import { ActionRowBuilder, SlashCommandBuilder } from 'discord.js';
import type {
    ChatInputCommandInteraction,
    ButtonInteraction,
    ModalSubmitInteraction,
    StringSelectMenuInteraction,
    MessageActionRowComponentBuilder,
} from 'discord.js';
import * as DAL from "../../dal";
import {
    buildSearchModal,
    buildSelectRow,
    buildSortRow,
    dismissExpiredTable,
    getOrCreateTableStore,
    handlePageJumpModal,
    handlePaginationButton,
    renderPaginatedTable,
    truncateText,
} from "../../table_ui";
import type { PaginatedInteraction, SortButtonConfig, SortDirection } from "../../table_ui";
import { playSongByIdentifier } from "./play";

const PREFIX = 'search';

type SortField = 'song_id' | 'name' | 'duration' | 'num_plays';

const searchStore = getOrCreateTableStore<SortField>(PREFIX);

const DEFAULT_SORT_DIRECTION: Record<SortField, SortDirection> = {
    song_id: 'ASC',
    name: 'ASC',
    duration: 'ASC',
    num_plays: 'DESC',
};

const SORT_BUTTONS: SortButtonConfig<SortField>[] = [
    { customId: 'search_sort_id', field: 'song_id', label: 'Sort by ID' },
    { customId: 'search_sort_name', field: 'name', label: 'Sort by Name' },
    { customId: 'search_sort_duration', field: 'duration', label: 'Sort by Duration' },
    { customId: 'search_sort_plays', field: 'num_plays', label: 'Sort by Plays' },
];

const SORT_BUTTON_MAP = new Map<string, SortField>(
    SORT_BUTTONS.map(({ customId, field }) => [customId, field])
);

const TABLE_OPTIONS = {
    skinny: true,
    intersectionCharacter: "+",
    columns: [
        { field: "song_id", name: "ID" },
        { field: "name", name: "Name" },
        { field: "duration", name: "Duration" },
        { field: "num_plays", name: "Plays" }
    ],
};

function getSearchResults(searchTerm: string | null, sortField: SortField, sortDirection: SortDirection): any[] {
    if (searchTerm && searchTerm.trim() !== "") {
        const result = (DAL.searchForSongs as any)(searchTerm, null, sortField, sortDirection);
        if (result.err) {
            console.log(result.err);
            return [];
        }
        return result.songs || [];
    }

    const result = (DAL.getAllSongs as any)(sortField, sortDirection);
    if (result.err) {
        console.log(result.err);
        return [];
    }
    return result.songs || [];
}

async function renderSearch(
    interaction: PaginatedInteraction,
    searchTerm: string | null,
    page: number,
    sortField: SortField,
    sortDirection: SortDirection
) {
    const songs = getSearchResults(searchTerm, sortField, sortDirection);

    await renderPaginatedTable<any, SortField>({
        interaction,
        store: searchStore,
        prefix: PREFIX,
        items: songs,
        page,
        tableOptions: TABLE_OPTIONS,
        mapRow: song => ({
            song_id: song.song_id,
            name: truncateText(song.name ?? ""),
            duration: song.duration ?? 0,
            num_plays: song.num_plays ?? 0,
        }),
        buildExtraRows: displayedItems => {
            const extraRows: ActionRowBuilder<MessageActionRowComponentBuilder>[] = [
                buildSortRow(SORT_BUTTONS, 'search_open_modal', sortField, sortDirection),
            ];

            if (displayedItems.length > 0) {
                extraRows.push(
                    buildSelectRow(
                        'search_select',
                        'Select a song to play...',
                        displayedItems.map(song => ({
                            label: song.name || `Song ${song.song_id}`,
                            description: `ID: ${song.song_id} | ${song.duration ?? 0}s | ${song.num_plays ?? 0} plays`,
                            value: String(song.song_id),
                        }))
                    )
                );
            }

            return extraRows;
        },
        stateExtras: {
            searchTerm,
            sortField,
            sortDirection,
        },
    });
}

export const data = new SlashCommandBuilder()
    .setName('search')
    .setDescription("Search for songs in the database.")
    .addStringOption(opt => opt.setName('song').setDescription('Song name to search for (partial match)').setRequired(false));

export async function execute(interaction: ChatInputCommandInteraction) {
    const searchTerm = interaction.options.getString('song');
    await renderSearch(interaction, searchTerm, 1, 'song_id', 'ASC');
}

export async function handleSearchButton(interaction: ButtonInteraction) {
    const state = searchStore.getState(interaction);
    if (!state) {
        await dismissExpiredTable(interaction);
        return;
    }

    const currentSortField = state.sortField ?? 'song_id';
    const currentSortDirection = state.sortDirection ?? 'ASC';

    const targetSortField = SORT_BUTTON_MAP.get(interaction.customId);
    if (targetSortField) {
        let newSortField = currentSortField;
        let newSortDirection = currentSortDirection;
        if (currentSortField === targetSortField) {
            newSortDirection = currentSortDirection === 'ASC' ? 'DESC' : 'ASC';
        } else {
            newSortField = targetSortField;
            newSortDirection = DEFAULT_SORT_DIRECTION[targetSortField];
        }
        await renderSearch(interaction, state.searchTerm, 1, newSortField, newSortDirection);
        return;
    }

    if (interaction.customId === 'search_open_modal') {
        await interaction.showModal(
            buildSearchModal(
                'search_modal',
                'Search Songs',
                'search_input',
                'Song Name',
                'Enter a partial song name...'
            )
        );
        return;
    }

    const pageResult = await handlePaginationButton(interaction, PREFIX, state);
    if (pageResult.handled && pageResult.page !== undefined) {
        await renderSearch(interaction, state.searchTerm, pageResult.page, currentSortField, currentSortDirection);
    }
}

export async function handleSearchSelect(interaction: StringSelectMenuInteraction) {
    if (!searchStore.getState(interaction)) {
        await dismissExpiredTable(interaction);
        return;
    }

    const selectedSongId = interaction.values[0];
    if (!selectedSongId) return;
    await playSongByIdentifier(interaction, selectedSongId);
}

export async function handleSearchModal(interaction: ModalSubmitInteraction) {
    const state = searchStore.getState(interaction);
    if (!state) {
        await dismissExpiredTable(interaction);
        return;
    }

    const sortField = state.sortField ?? 'song_id';
    const sortDirection = state.sortDirection ?? 'ASC';

    const modalResult = await handlePageJumpModal(interaction, PREFIX, state);
    if (modalResult.handled) {
        if (modalResult.page !== undefined) {
            await renderSearch(interaction, state.searchTerm, modalResult.page, sortField, sortDirection);
        }
        return;
    }

    const searchTerm = interaction.fields.getTextInputValue('search_input').trim() || null;
    await renderSearch(interaction, searchTerm, 1, sortField, sortDirection);
}
