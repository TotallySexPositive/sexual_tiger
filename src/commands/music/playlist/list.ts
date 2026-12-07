import { ButtonStyle, escapeMarkdown } from 'discord.js';
import type {
    ChatInputCommandInteraction,
    ButtonInteraction,
    ModalSubmitInteraction,
    StringSelectMenuInteraction,
} from 'discord.js';
import * as DAL from "../../../dal";
import {
    buildButtonRow,
    buildSearchModal,
    buildSortRow,
    dismissExpiredTable,
    formatSongDetails,
    getOrCreateTableStore,
    handlePageJumpModal,
    handlePaginationButton,
    parseRowPlayButton,
    renderPaginatedTable,
    updateSessionToTextAndCloseControls,
} from "../../../table_ui";
import type { PaginatedInteraction, SortButtonConfig, SortDirection } from "../../../table_ui";
import { playSongByIdentifier } from "../play";
import { shufflePlaylistByIdentifier } from "../shuffle";
import { playPlaylistByIdentifier } from "./play";

const PREFIX = 'playlist_list';

type PlaylistSortField = 'playlist_id' | 'name' | 'num_songs';
type PlaylistListMeta = { mode: 'playlists' } | { mode: 'songs'; playlistId: string };

const playlistListStore = getOrCreateTableStore<PlaylistSortField, PlaylistListMeta>(PREFIX);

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

async function renderPlaylistSongs(
    interaction: PaginatedInteraction,
    playlistId: string,
    page: number
) {
    const pResult = DAL.findPlaylistById(playlistId) as { err?: Error; playlist?: any } | null;
    if (!pResult || pResult.err) {
        await updateSessionToTextAndCloseControls(
            interaction,
            playlistListStore,
            "Unknown error occurred while fetching playlist."
        );
        return;
    }

    const playlist = pResult.playlist;
    if (!playlist) {
        await updateSessionToTextAndCloseControls(
            interaction,
            playlistListStore,
            `No playlist found with ID ${playlistId}.`
        );
        return;
    }

    const sResult = DAL.getSongsByPlaylistIdentifier(playlistId) as { err?: Error; songs?: any[] };
    if (sResult.err) {
        await updateSessionToTextAndCloseControls(
            interaction,
            playlistListStore,
            "Unknown error occurred while fetching playlist songs."
        );
        return;
    }

    const escapedPlaylistName = escapeMarkdown(playlist.name ?? "Unknown", {
        bulletedList: true,
        heading: true,
        maskedLink: true,
        numberedList: true,
    }).replace(/^>/, '\\>');
    const emptyMessage = `Playlist **${escapedPlaylistName}** (ID: ${playlist.playlist_id}) has no songs.`;

    await renderPaginatedTable<any, PlaylistSortField, PlaylistListMeta>({
        interaction,
        store: playlistListStore,
        prefix: PREFIX,
        header: `**Playlist: ${escapedPlaylistName} (ID: ${playlist.playlist_id})**`,
        items: sResult.songs || [],
        page,
        getRowLabel: song => song.name ?? "Unknown",
        getRowValue: song => String(song.song_id),
        getRowDetails: formatSongDetails,
        buildExtraRows: () => [
            buildButtonRow([
                { customId: 'playlist_list_play_all', label: '▶ Play', style: ButtonStyle.Success },
                { customId: 'playlist_list_shuffle', label: '🔀 Shuffle', style: ButtonStyle.Primary },
            ]),
        ],
        emptyContent: emptyMessage,
        emptyUpdateContent: emptyMessage,
        stateExtras: {
            searchTerm: null,
            meta: { mode: 'songs', playlistId },
        },
    });
}

async function renderPlaylistList(
    interaction: PaginatedInteraction,
    searchTerm: string | null,
    page: number,
    sortField: PlaylistSortField,
    sortDirection: SortDirection
) {
    const playlists = getPlaylistResults(searchTerm, sortField, sortDirection);

    await renderPaginatedTable<any, PlaylistSortField, PlaylistListMeta>({
        interaction,
        store: playlistListStore,
        prefix: PREFIX,
        items: playlists,
        page,
        getRowLabel: playlist => playlist.name ?? "Unknown",
        getRowValue: playlist => String(playlist.playlist_id),
        getRowDetails: playlist => {
            const count = playlist.num_songs ?? 0;
            return `ID: ${playlist.playlist_id} • ${count} ${count === 1 ? 'song' : 'songs'}`;
        },
        buildExtraRows: () => [
            buildSortRow(SORT_BUTTONS, 'playlist_list_open_modal', sortField, sortDirection),
        ],
        stateExtras: {
            searchTerm,
            sortField,
            sortDirection,
            meta: { mode: 'playlists' },
        },
    });
}

export async function execute(interaction: ChatInputCommandInteraction) {
    const playlistInput = interaction.options.getString('playlist')?.trim() || null;
    if (playlistInput && DAL.isInt(playlistInput)) {
        await renderPlaylistSongs(interaction, playlistInput, 1);
        return;
    }

    await renderPlaylistList(interaction, playlistInput, 1, 'playlist_id', 'ASC');
}

export async function handlePlaylistListButton(interaction: ButtonInteraction) {
    const state = playlistListStore.getState(interaction);
    if (!state) {
        await dismissExpiredTable(interaction);
        return;
    }

    const rowPlay = parseRowPlayButton(interaction, PREFIX);
    if (rowPlay) {
        if (state.meta?.mode === 'songs') {
            await playSongByIdentifier(interaction, rowPlay.value);
        } else {
            await playPlaylistByIdentifier(interaction, rowPlay.value);
        }
        return;
    }

    if (state.meta?.mode === 'songs') {
        if (interaction.customId === 'playlist_list_play_all') {
            await playPlaylistByIdentifier(interaction, state.meta.playlistId);
            return;
        }
        if (interaction.customId === 'playlist_list_shuffle') {
            await shufflePlaylistByIdentifier(interaction, state.meta.playlistId);
            return;
        }

        const pageResult = await handlePaginationButton(interaction, PREFIX, state);
        if (pageResult.handled && pageResult.page !== undefined) {
            await renderPlaylistSongs(interaction, state.meta.playlistId, pageResult.page);
        }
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
    await dismissExpiredTable(interaction);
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
            if (state.meta?.mode === 'songs') {
                await renderPlaylistSongs(interaction, state.meta.playlistId, modalResult.page);
            } else {
                await renderPlaylistList(interaction, state.searchTerm, modalResult.page, sortField, sortDirection);
            }
        }
        return;
    }

    const searchTerm = interaction.fields.getTextInputValue('playlist_list_search_input').trim() || null;
    if (searchTerm && DAL.isInt(searchTerm)) {
        await renderPlaylistSongs(interaction, searchTerm, 1);
        return;
    }

    await renderPlaylistList(interaction, searchTerm, 1, sortField, sortDirection);
}
