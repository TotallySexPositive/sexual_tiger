import { ActionRowBuilder } from 'discord.js';
import type {
    ChatInputCommandInteraction,
    ButtonInteraction,
    ModalSubmitInteraction,
    StringSelectMenuInteraction,
    MessageActionRowComponentBuilder,
} from 'discord.js';
import * as DAL from "../../../dal";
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
} from "../../../table_ui";
import type { PaginatedInteraction, SortButtonConfig, SortDirection } from "../../../table_ui";
import { playPlaylistByIdentifier } from "./play";

const PREFIX = 'playlist_list';

type PlaylistSortField = 'playlist_id' | 'name' | 'num_songs';

const playlistListStore = getOrCreateTableStore<PlaylistSortField>(PREFIX);

const DEFAULT_SORT_DIRECTION: Record<PlaylistSortField, SortDirection> = {
    playlist_id: 'ASC',
    name: 'ASC',
    num_songs: 'DESC',
};

const SORT_BUTTONS: SortButtonConfig<PlaylistSortField>[] = [
    { customId: 'playlist_list_sort_id', field: 'playlist_id', label: 'Sort by ID' },
    { customId: 'playlist_list_sort_name', field: 'name', label: 'Sort by Name' },
    { customId: 'playlist_list_sort_songs', field: 'num_songs', label: 'Sort by # Songs' },
];

const SORT_BUTTON_MAP = new Map<string, PlaylistSortField>(
    SORT_BUTTONS.map(({ customId, field }) => [customId, field])
);

const PLAYLIST_TABLE_OPTIONS = {
    skinny: true,
    intersectionCharacter: "+",
    columns: [
        { field: "playlist_id", name: "ID" },
        { field: "name", name: "Name" },
        { field: "num_songs", name: "# Songs" }
    ],
};

function getPlaylistResults(searchTerm: string | null, sortField: PlaylistSortField, sortDirection: SortDirection): any[] {
    if (searchTerm && searchTerm.trim() !== "") {
        const result = (DAL.searchForPlaylists as any)(searchTerm, null, sortField, sortDirection);
        if (result.err) {
            console.log(result.err);
            return [];
        }
        return result.playlists || [];
    }

    const result = (DAL.getPlaylists as any)(sortField, sortDirection);
    if (result.err) {
        console.log(result.err);
        return [];
    }
    return result.playlists || [];
}

async function renderPlaylistList(
    interaction: PaginatedInteraction,
    searchTerm: string | null,
    page: number,
    sortField: PlaylistSortField,
    sortDirection: SortDirection
) {
    const playlists = getPlaylistResults(searchTerm, sortField, sortDirection);

    await renderPaginatedTable<any, PlaylistSortField>({
        interaction,
        store: playlistListStore,
        prefix: PREFIX,
        items: playlists,
        page,
        tableOptions: PLAYLIST_TABLE_OPTIONS,
        mapRow: playlist => ({
            playlist_id: playlist.playlist_id,
            name: truncateText(playlist.name ?? ""),
            num_songs: playlist.num_songs ?? 0,
        }),
        buildExtraRows: displayedItems => {
            const extraRows: ActionRowBuilder<MessageActionRowComponentBuilder>[] = [
                buildSortRow(SORT_BUTTONS, 'playlist_list_open_modal', sortField, sortDirection),
            ];

            if (displayedItems.length > 0) {
                extraRows.push(
                    buildSelectRow(
                        'playlist_list_select',
                        'Select a playlist to play...',
                        displayedItems.map(playlist => ({
                            label: playlist.name || `Playlist ${playlist.playlist_id}`,
                            description: `ID: ${playlist.playlist_id} | ${playlist.num_songs ?? 0} songs`,
                            value: String(playlist.playlist_id),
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

export async function execute(interaction: ChatInputCommandInteraction) {
    const searchTerm = interaction.options.getString('playlist');
    await renderPlaylistList(interaction, searchTerm, 1, 'playlist_id', 'ASC');
}

export async function handlePlaylistListButton(interaction: ButtonInteraction) {
    const state = playlistListStore.getState(interaction);
    if (!state) {
        await dismissExpiredTable(interaction);
        return;
    }

    const currentSortField = state.sortField ?? 'playlist_id';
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
        await renderPlaylistList(interaction, state.searchTerm, 1, newSortField, newSortDirection);
        return;
    }

    if (interaction.customId === 'playlist_list_open_modal') {
        await interaction.showModal(
            buildSearchModal(
                'playlist_list_modal',
                'Search Playlists',
                'playlist_list_search_input',
                'Playlist Name',
                'Enter a partial playlist name...'
            )
        );
        return;
    }

    const pageResult = await handlePaginationButton(interaction, PREFIX, state);
    if (pageResult.handled && pageResult.page !== undefined) {
        await renderPlaylistList(interaction, state.searchTerm, pageResult.page, currentSortField, currentSortDirection);
    }
}

export async function handlePlaylistListSelect(interaction: StringSelectMenuInteraction) {
    if (!playlistListStore.getState(interaction)) {
        await dismissExpiredTable(interaction);
        return;
    }

    const selectedPlaylistId = interaction.values[0];
    if (!selectedPlaylistId) return;
    await playPlaylistByIdentifier(interaction, selectedPlaylistId);
}

export async function handlePlaylistListModal(interaction: ModalSubmitInteraction) {
    const state = playlistListStore.getState(interaction);
    if (!state) {
        await dismissExpiredTable(interaction);
        return;
    }

    const sortField = state.sortField ?? 'playlist_id';
    const sortDirection = state.sortDirection ?? 'ASC';

    const modalResult = await handlePageJumpModal(interaction, PREFIX, state);
    if (modalResult.handled) {
        if (modalResult.page !== undefined) {
            await renderPlaylistList(interaction, state.searchTerm, modalResult.page, sortField, sortDirection);
        }
        return;
    }

    const searchTerm = interaction.fields.getTextInputValue('playlist_list_search_input').trim() || null;
    await renderPlaylistList(interaction, searchTerm, 1, sortField, sortDirection);
}
