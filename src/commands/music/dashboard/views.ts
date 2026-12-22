import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ContainerBuilder,
    escapeMarkdown,
    MessageFlags,
    SectionBuilder,
    SeparatorBuilder,
    SeparatorSpacingSize,
    StringSelectMenuBuilder,
    StringSelectMenuOptionBuilder,
    TextDisplayBuilder,
} from 'discord.js';
import { AudioPlayerStatus } from '@discordjs/voice';
import * as DAL from '../../../dal';
import { formatDuration, truncateText } from '../../../table_ui';
import type { Server } from '../../../types/Server';
import { formatVolumePercent } from '../volume';
import {
    DASH_IDS,
    DASHBOARD_PAGE_SIZE,
    type DashboardNavTab,
    type DashboardState,
    type DashboardView,
    type PlaylistDetailRowMode,
    type PlaylistRowMode,
    type PlaylistSortField,
    type QueueRowMode,
    type SongRowMode,
    type SongSortField,
} from './types';

export interface DashboardMessagePayload {
    components: [ContainerBuilder];
    flags: MessageFlags.IsComponentsV2;
}

const ACCENT_PLAYING = 0x2ecc71;
const ACCENT_PAUSED = 0xf39c12;
const ACCENT_IDLE = 0x5301b6;

const SONG_SORT_LABELS: Record<SongSortField, string> = {
    song_id: 'ID',
    name: 'Name',
    duration: 'Duration',
    num_plays: 'Plays',
};

const PLAYLIST_SORT_LABELS: Record<PlaylistSortField, string> = {
    playlist_id: 'ID',
    name: 'Name',
    num_songs: '# Songs',
};

const QUEUE_MODE_LABELS: Record<QueueRowMode, string> = {
    play: '▶ Play',
    remove: '✖ Remove',
};

const SONG_MODE_LABELS: Record<SongRowMode, string> = {
    play: '▶ Play',
    queue: '➕ Queue',
    manage: '⚙️ Info',
};

const PLAYLIST_MODE_LABELS: Record<PlaylistRowMode, string> = {
    open: '📂 Open',
    play: '▶ Play',
    queue: '➕ Queue',
    shuffle: '🔀 Shuffle',
};

const PLAYLIST_DETAIL_MODE_LABELS: Record<PlaylistDetailRowMode, string> = {
    play: '▶ Play',
    queue: '➕ Queue',
    remove: '✖ Remove',
};

export function escapeText(raw?: string | null, maxLen = 65): string {
    const trimmed = (raw || 'Unknown').trim() || 'Unknown';
    const truncated = truncateText(trimmed, maxLen);
    return escapeMarkdown(truncated, {
        bulletedList: true,
        heading: true,
        maskedLink: true,
        numberedList: true,
    }).replace(/^>/, '\\>');
}

export function getPlaybackStatus(server: Server): 'playing' | 'paused' | 'idle' {
    const status = server.audioPlayer?.state?.status;
    if (
        server.current_song &&
        (status === AudioPlayerStatus.Playing || status === AudioPlayerStatus.Buffering)
    ) {
        return 'playing';
    }
    if (
        server.current_song &&
        (status === AudioPlayerStatus.Paused || status === AudioPlayerStatus.AutoPaused)
    ) {
        return 'paused';
    }
    return 'idle';
}

function getAccentColor(server: Server): number {
    const playback = getPlaybackStatus(server);
    if (playback === 'playing') return ACCENT_PLAYING;
    if (playback === 'paused') return ACCENT_PAUSED;
    return ACCENT_IDLE;
}

function buildVolumeBar(volume: number, maxVolume: number): string {
    const ratio = maxVolume > 0 ? Math.min(1, Math.max(0, volume / maxVolume)) : 0;
    const filled = Math.round(ratio * 10);
    return `${'▓'.repeat(filled)}${'░'.repeat(10 - filled)}`;
}

function buildDivider(): SeparatorBuilder {
    return new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);
}

function formatSongMeta(song: {
    song_id?: number | string;
    duration?: number | null;
    num_plays?: number | null;
}): string {
    const plays = song.num_plays ?? 0;
    return `ID: ${song.song_id ?? '?'} • ${formatDuration(song.duration)} • ${plays} ${plays === 1 ? 'play' : 'plays'}`;
}

function formatStatusLine(statusMessage?: string | null): string {
    if (!statusMessage || !statusMessage.trim()) return '';
    return `\n-# ${truncateText(statusMessage.trim(), 220)}`;
}

export function getActiveNavTab(state: DashboardState): DashboardNavTab {
    const resolve = (view: DashboardView): DashboardNavTab => {
        switch (view) {
            case 'home':
            case 'recent':
                return 'home';
            case 'queue':
                return 'queue';
            case 'search':
                return 'search';
            case 'playlists':
            case 'playlist_detail':
            case 'confirm_delete_playlist':
                return 'playlists';
            case 'tools':
            case 'top':
                return 'tools';
            case 'song_detail':
            case 'confirm_delete_song':
                return state.previousView && state.previousView !== 'song_detail' && state.previousView !== 'confirm_delete_song'
                    ? resolve(state.previousView)
                    : 'search';
        }
    };
    return resolve(state.view);
}

function buildNavRow(activeTab: DashboardNavTab): ActionRowBuilder<ButtonBuilder> {
    const tabs: Array<{ id: string; label: string; tab: DashboardNavTab }> = [
        { id: DASH_IDS.NAV_HOME, label: '🏠 Home', tab: 'home' },
        { id: DASH_IDS.NAV_QUEUE, label: '📜 Queue', tab: 'queue' },
        { id: DASH_IDS.NAV_SEARCH, label: '🔍 Search', tab: 'search' },
        { id: DASH_IDS.NAV_PLAYLISTS, label: '📁 Playlists', tab: 'playlists' },
        { id: DASH_IDS.NAV_TOOLS, label: '🎛️ Tools', tab: 'tools' },
    ];

    return new ActionRowBuilder<ButtonBuilder>().addComponents(
        ...tabs.map(({ id, label, tab }) =>
            new ButtonBuilder()
                .setCustomId(id)
                .setLabel(label)
                .setStyle(activeTab === tab ? ButtonStyle.Primary : ButtonStyle.Secondary)
        )
    );
}

function buildPaginationRow(page: number, totalPages: number): ActionRowBuilder<ButtonBuilder> {
    return new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
            .setCustomId(DASH_IDS.PG_FIRST)
            .setLabel('<<')
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(page <= 1),
        new ButtonBuilder()
            .setCustomId(DASH_IDS.PG_PREV)
            .setLabel('<')
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(page <= 1),
        new ButtonBuilder()
            .setCustomId(DASH_IDS.PG_INFO)
            .setLabel(`${page}/${totalPages}`)
            .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
            .setCustomId(DASH_IDS.PG_NEXT)
            .setLabel('>')
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(page >= totalPages),
        new ButtonBuilder()
            .setCustomId(DASH_IDS.PG_LAST)
            .setLabel('>>')
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(page >= totalPages)
    );
}

function paginateItems<T>(items: T[], requestedPage: number, pageSize = DASHBOARD_PAGE_SIZE): {
    displayed: T[];
    page: number;
    totalPages: number;
    startIdx: number;
} {
    const totalPages = Math.max(1, Math.ceil(items.length / pageSize));
    const page = Math.min(Math.max(1, requestedPage), totalPages);
    const startIdx = (page - 1) * pageSize;
    return {
        displayed: items.slice(startIdx, startIdx + pageSize),
        page,
        totalPages,
        startIdx,
    };
}

function buildHomeView(server: Server, state: DashboardState): ContainerBuilder {
    const playback = getPlaybackStatus(server);
    const statusBadge =
        playback === 'playing'
            ? '🟢 Playing'
            : playback === 'paused'
              ? '🟡 Paused'
              : '⚪ Idle';
    const presenceBadge = server.maintain_presence ? '📌 Stay in VC: On' : '📌 Stay in VC: Off';

    const container = new ContainerBuilder().setAccentColor(getAccentColor(server));

    // Header
    container.addSectionComponents(
        new SectionBuilder()
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    `## 🎵 Audio Dashboard\n-# ${statusBadge} • ${presenceBadge}${formatStatusLine(state.statusMessage)}`
                )
            )
            .setButtonAccessory(
                new ButtonBuilder()
                    .setCustomId(DASH_IDS.HOME_REFRESH)
                    .setLabel('🔄 Refresh')
                    .setStyle(ButtonStyle.Secondary)
            )
    );

    container.addSeparatorComponents(buildDivider());

    // Now Playing
    if (playback !== 'idle' && server.current_song) {
        const song = server.current_song;
        container.addSectionComponents(
            new SectionBuilder()
                .addTextDisplayComponents(
                    new TextDisplayBuilder().setContent(
                        `### 🎶 Now Playing\n**${escapeText(song.name, 75)}**\n-# ${formatSongMeta(song)}`
                    )
                )
                .setButtonAccessory(
                    new ButtonBuilder()
                        .setCustomId(DASH_IDS.HOME_SONG_INFO)
                        .setLabel('⚙️ Info')
                        .setStyle(ButtonStyle.Secondary)
                        .setDisabled(song.song_id === undefined)
                )
        );
    } else {
        container.addSectionComponents(
            new SectionBuilder()
                .addTextDisplayComponents(
                    new TextDisplayBuilder().setContent(
                        '### 🎶 Now Playing\n*Nothing is currently playing.*\n-# Pick a track from Search, Playlists, or click Quick Play.'
                    )
                )
                .setButtonAccessory(
                    new ButtonBuilder()
                        .setCustomId(DASH_IDS.HOME_QUICKPLAY)
                        .setLabel('▶ Quick Play')
                        .setStyle(ButtonStyle.Success)
                )
        );
    }

    // Up Next
    const queueCount = server.song_queue.length;
    if (queueCount > 0) {
        const next = server.song_queue[0];
        container.addSectionComponents(
            new SectionBuilder()
                .addTextDisplayComponents(
                    new TextDisplayBuilder().setContent(
                        `### ⏭️ Up Next  *(${queueCount} in queue)*\n**${escapeText(next.name, 75)}**\n-# ${formatSongMeta(next)}`
                    )
                )
                .setButtonAccessory(
                    new ButtonBuilder()
                        .setCustomId(DASH_IDS.HOME_OPEN_QUEUE)
                        .setLabel('📜 Queue')
                        .setStyle(ButtonStyle.Primary)
                )
        );
    } else {
        container.addSectionComponents(
            new SectionBuilder()
                .addTextDisplayComponents(
                    new TextDisplayBuilder().setContent(
                        '### ⏭️ Up Next\n*Queue is empty.*\n-# Add songs from Search or queue a Playlist.'
                    )
                )
                .setButtonAccessory(
                    new ButtonBuilder()
                        .setCustomId(DASH_IDS.HOME_QUICKQUEUE)
                        .setLabel('➕ Queue Song')
                        .setStyle(ButtonStyle.Secondary)
                )
        );
    }

    container.addSeparatorComponents(buildDivider());

    // Volume section
    const isMuted = server.volume <= 0;
    const volTitle = isMuted
        ? '### 🔇 Volume — Muted (0%)'
        : `### 🔊 Volume — ${formatVolumePercent(server.volume)}`;
    const bar = buildVolumeBar(server.volume, server.max_volume);
    container.addSectionComponents(
        new SectionBuilder()
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    `${volTitle}\n\`${bar}\`  -# Default: ${formatVolumePercent(server.default_volume)} • Max: ${formatVolumePercent(server.max_volume)}`
                )
            )
            .setButtonAccessory(
                new ButtonBuilder()
                    .setCustomId(DASH_IDS.HOME_VOL_MODAL)
                    .setLabel('🎚️ Set %')
                    .setStyle(ButtonStyle.Primary)
            )
    );

    // Transport Row
    const playPauseLabel =
        playback === 'playing' ? '⏸ Pause' : playback === 'paused' ? '▶ Resume' : '▶ Play';
    const playPauseStyle =
        playback === 'playing' ? ButtonStyle.Primary : ButtonStyle.Success;
    const playPauseDisabled = playback === 'idle' && queueCount === 0;

    container.addActionRowComponents(
        new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
                .setCustomId(DASH_IDS.ACT_PLAYPAUSE)
                .setLabel(playPauseLabel)
                .setStyle(playPauseStyle)
                .setDisabled(playPauseDisabled),
            new ButtonBuilder()
                .setCustomId(DASH_IDS.ACT_SKIP)
                .setLabel('⏭ Skip')
                .setStyle(ButtonStyle.Secondary)
                .setDisabled(playback === 'idle'),
            new ButtonBuilder()
                .setCustomId(DASH_IDS.ACT_STOP)
                .setLabel('⏹ Stop')
                .setStyle(ButtonStyle.Danger)
                .setDisabled(playback === 'idle' && !server.voiceConnection),
            new ButtonBuilder()
                .setCustomId(DASH_IDS.ACT_SHUFFLE)
                .setLabel('🔀 Shuffle')
                .setStyle(ButtonStyle.Secondary)
                .setDisabled(queueCount < 2),
            new ButtonBuilder()
                .setCustomId(DASH_IDS.HOME_RECENT)
                .setLabel('🕒 Recent')
                .setStyle(ButtonStyle.Secondary)
        )
    );

    // Volume & Presence Row
    const isAtDefault = Math.abs(server.volume - server.default_volume) < 0.0005;
    container.addActionRowComponents(
        new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
                .setCustomId(DASH_IDS.VOL_MUTE)
                .setLabel(isMuted ? '🔊 Unmute' : '🔇 Mute')
                .setStyle(isMuted ? ButtonStyle.Danger : ButtonStyle.Secondary),
            new ButtonBuilder()
                .setCustomId(DASH_IDS.VOL_DOWN)
                .setLabel('🔉 -10%')
                .setStyle(ButtonStyle.Secondary)
                .setDisabled(server.volume <= 0),
            new ButtonBuilder()
                .setCustomId(DASH_IDS.VOL_UP)
                .setLabel('🔊 +10%')
                .setStyle(ButtonStyle.Secondary)
                .setDisabled(server.volume >= server.max_volume),
            new ButtonBuilder()
                .setCustomId(DASH_IDS.VOL_RESET)
                .setLabel('↺ Reset')
                .setStyle(ButtonStyle.Secondary)
                .setDisabled(isAtDefault),
            new ButtonBuilder()
                .setCustomId(DASH_IDS.ACT_PRESENCE)
                .setLabel(server.maintain_presence ? '📌 Stay: On' : '📌 Stay: Off')
                .setStyle(server.maintain_presence ? ButtonStyle.Success : ButtonStyle.Secondary)
        )
    );

    container.addSeparatorComponents(buildDivider());
    container.addActionRowComponents(buildNavRow('home'));

    return container;
}

function buildQueueView(server: Server, state: DashboardState): ContainerBuilder {
    const queue = server.song_queue;
    const { displayed, page, totalPages, startIdx } = paginateItems(queue, state.queuePage);
    state.queuePage = page;

    const playback = getPlaybackStatus(server);
    const nowPlayingSummary =
        playback !== 'idle' && server.current_song
            ? `Now Playing: **${escapeText(server.current_song.name, 45)}**`
            : 'Nothing currently playing';

    const container = new ContainerBuilder().setAccentColor(getAccentColor(server));

    container.addTextDisplayComponents(
        new TextDisplayBuilder().setContent(
            `## 📜 Queue — ${queue.length} ${queue.length === 1 ? 'song' : 'songs'} *(Page ${page}/${totalPages})*\n-# ${nowPlayingSummary} • Tap Mode: ${QUEUE_MODE_LABELS[state.queueRowMode]}${formatStatusLine(state.statusMessage)}`
        )
    );

    container.addSeparatorComponents(buildDivider());

    if (displayed.length === 0) {
        container.addTextDisplayComponents(
            new TextDisplayBuilder().setContent(
                '*The queue is currently empty.*\n-# Use **➕ Add Song** below or browse **Search** and **Playlists**.'
            )
        );
    } else {
        displayed.forEach((song, idx) => {
            const globalIdx = startIdx + idx;
            const isRemove = state.queueRowMode === 'remove';
            container.addSectionComponents(
                new SectionBuilder()
                    .addTextDisplayComponents(
                        new TextDisplayBuilder().setContent(
                            `**${globalIdx + 1}. ${escapeText(song.name, 55)}**\n-# ${formatSongMeta(song)}`
                        )
                    )
                    .setButtonAccessory(
                        new ButtonBuilder()
                            .setCustomId(`${DASH_IDS.Q_ROW_PREFIX}${globalIdx}`)
                            .setLabel(isRemove ? '✖ Remove' : '▶ Play')
                            .setStyle(isRemove ? ButtonStyle.Danger : ButtonStyle.Success)
                    )
            );
        });
    }

    container.addSeparatorComponents(buildDivider());
    container.addActionRowComponents(buildPaginationRow(page, totalPages));

    container.addActionRowComponents(
        new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
                .setCustomId(DASH_IDS.Q_ADD_MODAL)
                .setLabel('➕ Add Song')
                .setStyle(ButtonStyle.Success),
            new ButtonBuilder()
                .setCustomId(DASH_IDS.Q_SHUFFLE)
                .setLabel('🔀 Shuffle')
                .setStyle(ButtonStyle.Primary)
                .setDisabled(queue.length < 2),
            new ButtonBuilder()
                .setCustomId(DASH_IDS.Q_SKIP)
                .setLabel('⏭ Skip')
                .setStyle(ButtonStyle.Secondary)
                .setDisabled(playback === 'idle'),
            new ButtonBuilder()
                .setCustomId(DASH_IDS.Q_MODE)
                .setLabel(`Tap: ${QUEUE_MODE_LABELS[state.queueRowMode]}`)
                .setStyle(ButtonStyle.Secondary),
            new ButtonBuilder()
                .setCustomId(DASH_IDS.Q_CLEAR)
                .setLabel('🗑 Clear')
                .setStyle(ButtonStyle.Danger)
                .setDisabled(queue.length === 0)
        )
    );

    container.addActionRowComponents(buildNavRow('queue'));
    return container;
}

export function getSearchSongs(state: DashboardState): DAL.Song[] {
    if (state.searchTerm && state.searchTerm.trim() !== '') {
        const res = DAL.searchForSongs(
            state.searchTerm,
            null,
            state.searchSortField,
            state.searchSortDir
        );
        return res.err || !res.songs ? [] : res.songs;
    }
    const res = DAL.getAllSongs(state.searchSortField, state.searchSortDir);
    return res.err || !res.songs ? [] : res.songs;
}

function songRowButtonLabel(mode: SongRowMode): { label: string; style: ButtonStyle } {
    switch (mode) {
        case 'play':
            return { label: '▶ Play', style: ButtonStyle.Success };
        case 'queue':
            return { label: '➕ Queue', style: ButtonStyle.Primary };
        case 'manage':
            return { label: '⚙️ Info', style: ButtonStyle.Secondary };
    }
}

function buildSearchView(server: Server, state: DashboardState): ContainerBuilder {
    const songs = getSearchSongs(state);
    const { displayed, page, totalPages, startIdx } = paginateItems(songs, state.searchPage);
    state.searchPage = page;

    const filterLabel = state.searchTerm ? `"${escapeText(state.searchTerm, 30)}"` : 'All Songs';
    const dirIcon = state.searchSortDir === 'ASC' ? '▲' : '▼';
    const sortLabel = `${SONG_SORT_LABELS[state.searchSortField]} ${dirIcon}`;

    const container = new ContainerBuilder().setAccentColor(getAccentColor(server));

    container.addTextDisplayComponents(
        new TextDisplayBuilder().setContent(
            `## 🔍 Song Library — ${songs.length} ${songs.length === 1 ? 'song' : 'songs'} *(Page ${page}/${totalPages})*\n-# Filter: ${filterLabel} • Sort: ${sortLabel} • Tap: ${SONG_MODE_LABELS[state.searchRowMode]}${formatStatusLine(state.statusMessage)}`
        )
    );

    container.addSeparatorComponents(buildDivider());

    if (displayed.length === 0) {
        container.addTextDisplayComponents(
            new TextDisplayBuilder().setContent(
                '*No songs matched your filter.*\n-# Click **🔍 Filter** to search again or **✖ Clear** to show all songs.'
            )
        );
    } else {
        const btnSpec = songRowButtonLabel(state.searchRowMode);
        displayed.forEach((song, idx) => {
            const globalIdx = startIdx + idx;
            container.addSectionComponents(
                new SectionBuilder()
                    .addTextDisplayComponents(
                        new TextDisplayBuilder().setContent(
                            `**${escapeText(song.name, 60)}**\n-# ${formatSongMeta(song)}`
                        )
                    )
                    .setButtonAccessory(
                        new ButtonBuilder()
                            .setCustomId(`${DASH_IDS.S_ROW_PREFIX}${globalIdx}_${song.song_id}`)
                            .setLabel(btnSpec.label)
                            .setStyle(btnSpec.style)
                    )
            );
        });
    }

    container.addSeparatorComponents(buildDivider());
    container.addActionRowComponents(buildPaginationRow(page, totalPages));

    container.addActionRowComponents(
        new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
                .setCustomId(DASH_IDS.S_FILTER_MODAL)
                .setLabel('🔍 Filter')
                .setStyle(ButtonStyle.Primary),
            new ButtonBuilder()
                .setCustomId(DASH_IDS.S_SORT_FIELD)
                .setLabel(`↕ ${SONG_SORT_LABELS[state.searchSortField]}`)
                .setStyle(ButtonStyle.Secondary),
            new ButtonBuilder()
                .setCustomId(DASH_IDS.S_SORT_DIR)
                .setLabel(state.searchSortDir === 'ASC' ? '▲ ASC' : '▼ DESC')
                .setStyle(ButtonStyle.Secondary),
            new ButtonBuilder()
                .setCustomId(DASH_IDS.S_MODE)
                .setLabel(`Tap: ${SONG_MODE_LABELS[state.searchRowMode]}`)
                .setStyle(ButtonStyle.Secondary),
            new ButtonBuilder()
                .setCustomId(DASH_IDS.S_CLEAR)
                .setLabel('✖ Clear')
                .setStyle(ButtonStyle.Secondary)
                .setDisabled(!state.searchTerm)
        )
    );

    container.addActionRowComponents(buildNavRow('search'));
    return container;
}

export function getPlaylistsList(state: DashboardState): DAL.Playlist[] {
    if (state.playlistSearchTerm && state.playlistSearchTerm.trim() !== '') {
        const res = DAL.searchForPlaylists(
            state.playlistSearchTerm,
            null,
            state.playlistSortField,
            state.playlistSortDir
        );
        return res.err || !res.playlists ? [] : res.playlists;
    }
    const res = DAL.getPlaylists(state.playlistSortField, state.playlistSortDir);
    return res.err || !res.playlists ? [] : res.playlists;
}

function playlistRowButtonLabel(mode: PlaylistRowMode): { label: string; style: ButtonStyle } {
    switch (mode) {
        case 'open':
            return { label: '📂 Open', style: ButtonStyle.Primary };
        case 'play':
            return { label: '▶ Play', style: ButtonStyle.Success };
        case 'queue':
            return { label: '➕ Queue', style: ButtonStyle.Secondary };
        case 'shuffle':
            return { label: '🔀 Shuffle', style: ButtonStyle.Primary };
    }
}

function buildPlaylistsView(server: Server, state: DashboardState): ContainerBuilder {
    const playlists = getPlaylistsList(state);
    const { displayed, page, totalPages, startIdx } = paginateItems(playlists, state.playlistPage);
    state.playlistPage = page;

    const filterLabel = state.playlistSearchTerm
        ? `"${escapeText(state.playlistSearchTerm, 30)}"`
        : 'All Playlists';
    const dirIcon = state.playlistSortDir === 'ASC' ? '▲' : '▼';
    const sortLabel = `${PLAYLIST_SORT_LABELS[state.playlistSortField]} ${dirIcon}`;

    const container = new ContainerBuilder().setAccentColor(getAccentColor(server));

    container.addTextDisplayComponents(
        new TextDisplayBuilder().setContent(
            `## 📁 Playlists — ${playlists.length} ${playlists.length === 1 ? 'playlist' : 'playlists'} *(Page ${page}/${totalPages})*\n-# Filter: ${filterLabel} • Sort: ${sortLabel} • Tap: ${PLAYLIST_MODE_LABELS[state.playlistRowMode]}${formatStatusLine(state.statusMessage)}`
        )
    );

    container.addSeparatorComponents(buildDivider());

    if (displayed.length === 0) {
        container.addTextDisplayComponents(
            new TextDisplayBuilder().setContent(
                '*No playlists found.*\n-# Click **➕ New** to create a playlist or **🔍 Filter** to clear/change your filter.'
            )
        );
    } else {
        const btnSpec = playlistRowButtonLabel(state.playlistRowMode);
        displayed.forEach((playlist, idx) => {
            const globalIdx = startIdx + idx;
            const count = playlist.num_songs ?? 0;
            container.addSectionComponents(
                new SectionBuilder()
                    .addTextDisplayComponents(
                        new TextDisplayBuilder().setContent(
                            `**${escapeText(playlist.name, 60)}**\n-# ID: ${playlist.playlist_id} • ${count} ${count === 1 ? 'song' : 'songs'}`
                        )
                    )
                    .setButtonAccessory(
                        new ButtonBuilder()
                            .setCustomId(`${DASH_IDS.P_ROW_PREFIX}${globalIdx}_${playlist.playlist_id}`)
                            .setLabel(btnSpec.label)
                            .setStyle(btnSpec.style)
                    )
            );
        });
    }

    container.addSeparatorComponents(buildDivider());
    container.addActionRowComponents(buildPaginationRow(page, totalPages));

    container.addActionRowComponents(
        new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
                .setCustomId(DASH_IDS.P_FILTER_MODAL)
                .setLabel('🔍 Filter')
                .setStyle(ButtonStyle.Primary),
            new ButtonBuilder()
                .setCustomId(DASH_IDS.P_SORT_FIELD)
                .setLabel(`↕ ${PLAYLIST_SORT_LABELS[state.playlistSortField]}`)
                .setStyle(ButtonStyle.Secondary),
            new ButtonBuilder()
                .setCustomId(DASH_IDS.P_SORT_DIR)
                .setLabel(state.playlistSortDir === 'ASC' ? '▲ ASC' : '▼ DESC')
                .setStyle(ButtonStyle.Secondary),
            new ButtonBuilder()
                .setCustomId(DASH_IDS.P_MODE)
                .setLabel(`Tap: ${PLAYLIST_MODE_LABELS[state.playlistRowMode]}`)
                .setStyle(ButtonStyle.Secondary),
            new ButtonBuilder()
                .setCustomId(DASH_IDS.P_CREATE_MODAL)
                .setLabel('➕ New')
                .setStyle(ButtonStyle.Success)
        )
    );

    container.addActionRowComponents(buildNavRow('playlists'));
    return container;
}

function playlistDetailRowButtonLabel(mode: PlaylistDetailRowMode): {
    label: string;
    style: ButtonStyle;
} {
    switch (mode) {
        case 'play':
            return { label: '▶ Play', style: ButtonStyle.Success };
        case 'queue':
            return { label: '➕ Queue', style: ButtonStyle.Primary };
        case 'remove':
            return { label: '✖ Remove', style: ButtonStyle.Danger };
    }
}

function buildPlaylistDetailView(server: Server, state: DashboardState): ContainerBuilder {
    const playlistId = state.selectedPlaylistId;
    const pResult = playlistId !== null ? DAL.findPlaylistById(playlistId) : { playlist: undefined };

    if (!pResult.playlist) {
        state.view = 'playlists';
        state.selectedPlaylistId = null;
        state.statusMessage = 'Playlist not found.';
        return buildPlaylistsView(server, state);
    }

    const playlist = pResult.playlist;
    const sResult = DAL.getSongsByPlaylistIdentifier(playlist.playlist_id);
    const songs = sResult.err || !sResult.songs ? [] : sResult.songs;

    const { displayed, page, totalPages, startIdx } = paginateItems(songs, state.playlistDetailPage);
    state.playlistDetailPage = page;

    const container = new ContainerBuilder().setAccentColor(getAccentColor(server));

    container.addSectionComponents(
        new SectionBuilder()
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    `## 📂 Playlist: ${escapeText(playlist.name, 55)} *(ID: ${playlist.playlist_id})*\n-# ${songs.length} ${songs.length === 1 ? 'song' : 'songs'} • Page ${page}/${totalPages} • Tap: ${PLAYLIST_DETAIL_MODE_LABELS[state.playlistDetailRowMode]}${formatStatusLine(state.statusMessage)}`
                )
            )
            .setButtonAccessory(
                new ButtonBuilder()
                    .setCustomId(DASH_IDS.PD_DELETE_CONFIRM)
                    .setLabel('🗑 Delete')
                    .setStyle(ButtonStyle.Danger)
            )
    );

    container.addSeparatorComponents(buildDivider());

    if (displayed.length === 0) {
        container.addTextDisplayComponents(
            new TextDisplayBuilder().setContent(
                '*This playlist has no songs yet.*\n-# Click **➕ Add Songs** below to add tracks by ID or name.'
            )
        );
    } else {
        const btnSpec = playlistDetailRowButtonLabel(state.playlistDetailRowMode);
        displayed.forEach((song, idx) => {
            const globalIdx = startIdx + idx;
            container.addSectionComponents(
                new SectionBuilder()
                    .addTextDisplayComponents(
                        new TextDisplayBuilder().setContent(
                            `**${globalIdx + 1}. ${escapeText(song.name, 55)}**\n-# ${formatSongMeta(song)}`
                        )
                    )
                    .setButtonAccessory(
                        new ButtonBuilder()
                            .setCustomId(`${DASH_IDS.PD_ROW_PREFIX}${globalIdx}_${song.song_id}`)
                            .setLabel(btnSpec.label)
                            .setStyle(btnSpec.style)
                    )
            );
        });
    }

    container.addSeparatorComponents(buildDivider());
    container.addActionRowComponents(buildPaginationRow(page, totalPages));

    container.addActionRowComponents(
        new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
                .setCustomId(DASH_IDS.PD_PLAY)
                .setLabel('▶ Play All')
                .setStyle(ButtonStyle.Success)
                .setDisabled(songs.length === 0),
            new ButtonBuilder()
                .setCustomId(DASH_IDS.PD_SHUFFLE)
                .setLabel('🔀 Shuffle')
                .setStyle(ButtonStyle.Primary)
                .setDisabled(songs.length === 0),
            new ButtonBuilder()
                .setCustomId(DASH_IDS.PD_QUEUE)
                .setLabel('➕ Queue All')
                .setStyle(ButtonStyle.Secondary)
                .setDisabled(songs.length === 0),
            new ButtonBuilder()
                .setCustomId(DASH_IDS.PD_ADD_MODAL)
                .setLabel('➕ Add Songs')
                .setStyle(ButtonStyle.Secondary),
            new ButtonBuilder()
                .setCustomId(DASH_IDS.PD_MODE)
                .setLabel(`Tap: ${PLAYLIST_DETAIL_MODE_LABELS[state.playlistDetailRowMode]}`)
                .setStyle(ButtonStyle.Secondary)
        )
    );

    container.addActionRowComponents(buildNavRow('playlists'));
    return container;
}

function buildSongDetailView(server: Server, state: DashboardState, userId: string): ContainerBuilder {
    const songId = state.selectedSongId;
    const sResult = songId !== null ? DAL.findSongById(songId) : { song: undefined };

    if (!sResult.song) {
        const fallbackView: DashboardView =
            state.previousView && state.previousView !== 'song_detail' && state.previousView !== 'confirm_delete_song'
                ? state.previousView
                : 'search';
        state.view = fallbackView;
        state.selectedSongId = null;
        state.statusMessage = 'Song not found.';
        return buildViewContainer(server, state, userId);
    }

    const song = sResult.song;
    const playlistsRes = DAL.getPlaylistsWithSong(song.song_id);
    const memberPlaylists = playlistsRes.err || !playlistsRes.playlists ? [] : playlistsRes.playlists;
    const playlistNames =
        memberPlaylists.length > 0
            ? memberPlaylists.map((p) => `${escapeText(p.name, 25)} (#${p.playlist_id})`).join(', ')
            : 'None';

    const canDelete =
        String(song.added_by) === userId || server.super_admins.includes(userId);
    const clipLabel = song.is_clip ? 'Yes (≤30s)' : 'No';
    const sourceLine = song.url ? `\n-# Source: ${truncateText(song.url, 90)}` : '';

    const container = new ContainerBuilder().setAccentColor(getAccentColor(server));

    container.addSectionComponents(
        new SectionBuilder()
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    `## 🎵 Song Details\n**${escapeText(song.name, 80)}**\n-# ID: ${song.song_id} • Duration: ${formatDuration(song.duration)} • ${song.num_plays ?? 0} ${song.num_plays === 1 ? 'play' : 'plays'} • Clip: ${clipLabel}\n-# Playlists: ${truncateText(playlistNames, 160)}${sourceLine}${formatStatusLine(state.statusMessage)}`
                )
            )
            .setButtonAccessory(
                new ButtonBuilder()
                    .setCustomId(DASH_IDS.SD_BACK)
                    .setLabel('← Back')
                    .setStyle(ButtonStyle.Secondary)
            )
    );

    container.addSeparatorComponents(buildDivider());

    container.addActionRowComponents(
        new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
                .setCustomId(DASH_IDS.SD_PLAY)
                .setLabel('▶ Play Now')
                .setStyle(ButtonStyle.Success),
            new ButtonBuilder()
                .setCustomId(DASH_IDS.SD_QUEUE)
                .setLabel('➕ Queue')
                .setStyle(ButtonStyle.Primary),
            new ButtonBuilder()
                .setCustomId(DASH_IDS.SD_RENAME_MODAL)
                .setLabel('✏️ Rename')
                .setStyle(ButtonStyle.Secondary),
            new ButtonBuilder()
                .setCustomId(DASH_IDS.SD_DELETE_CONFIRM)
                .setLabel('🗑 Delete')
                .setStyle(ButtonStyle.Danger)
                .setDisabled(!canDelete)
        )
    );

    const allPlaylistsRes = DAL.getPlaylists('name', 'ASC');
    const allPlaylists = (allPlaylistsRes.err || !allPlaylistsRes.playlists ? [] : allPlaylistsRes.playlists).slice(0, 25);

    if (allPlaylists.length > 0) {
        const selectMenu = new StringSelectMenuBuilder()
            .setCustomId(DASH_IDS.SD_ADD_PLAYLIST)
            .setPlaceholder('Add this song to a playlist...')
            .addOptions(
                allPlaylists.map((p) =>
                    new StringSelectMenuOptionBuilder()
                        .setLabel(truncateText((p.name || `Playlist ${p.playlist_id}`).trim() || 'Playlist', 100))
                        .setDescription(`ID: ${p.playlist_id} • ${p.num_songs ?? 0} songs`)
                        .setValue(String(p.playlist_id))
                )
            );
        container.addActionRowComponents(
            new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(selectMenu)
        );
    }

    container.addSeparatorComponents(buildDivider());
    container.addActionRowComponents(buildNavRow(getActiveNavTab(state)));
    return container;
}

function buildToolsView(server: Server, state: DashboardState): ContainerBuilder {
    const container = new ContainerBuilder().setAccentColor(getAccentColor(server));

    container.addTextDisplayComponents(
        new TextDisplayBuilder().setContent(
            `## 🎛️ Audio Tools & Extras\n-# Manage songs, download audio, upload clips, or speak in VC${formatStatusLine(state.statusMessage)}`
        )
    );

    container.addSeparatorComponents(buildDivider());

    const toolRows: Array<{
        title: string;
        desc: string;
        customId: string;
        label: string;
        style: ButtonStyle;
    }> = [
        {
            title: '🏆 Top Played Songs',
            desc: 'Browse the most played tracks on the server',
            customId: DASH_IDS.TOOLS_TOP,
            label: 'Open',
            style: ButtonStyle.Primary,
        },
        {
            title: '⬇️ Download Audio from URL',
            desc: 'Grab audio from YouTube or supported video URLs (max 10m)',
            customId: DASH_IDS.TOOLS_DOWNLOAD,
            label: 'Download',
            style: ButtonStyle.Primary,
        },
        {
            title: '📤 Upload Audio File',
            desc: 'Upload an audio clip directly from your device',
            customId: DASH_IDS.TOOLS_UPLOAD,
            label: 'Upload',
            style: ButtonStyle.Primary,
        },
        {
            title: '✂️ Audio Clipper',
            desc: 'Clip an audio/video file or URL down to 0.01s with live preview',
            customId: DASH_IDS.TOOLS_CLIP,
            label: 'Clip',
            style: ButtonStyle.Primary,
        },
        {
            title: '🗣️ Text-to-Speech (TTS)',
            desc: 'Speak in your voice channel with voices, pitch, speed & chaos',
            customId: DASH_IDS.TOOLS_TTS,
            label: 'Speak',
            style: ButtonStyle.Primary,
        },
        {
            title: '🎮 Wii Anxiety',
            desc: 'Play a random Wii track without changing the bot presence',
            customId: DASH_IDS.TOOLS_WII,
            label: '▶ Play Wii',
            style: ButtonStyle.Success,
        },
    ];

    for (const row of toolRows) {
        container.addSectionComponents(
            new SectionBuilder()
                .addTextDisplayComponents(
                    new TextDisplayBuilder().setContent(`**${row.title}**\n-# ${row.desc}`)
                )
                .setButtonAccessory(
                    new ButtonBuilder()
                        .setCustomId(row.customId)
                        .setLabel(row.label)
                        .setStyle(row.style)
                )
        );
    }

    container.addSeparatorComponents(buildDivider());

    container.addActionRowComponents(
        new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
                .setCustomId(DASH_IDS.TOOLS_QUICKPLAY)
                .setLabel('▶ Quick Play')
                .setStyle(ButtonStyle.Success),
            new ButtonBuilder()
                .setCustomId(DASH_IDS.TOOLS_QUICKQUEUE)
                .setLabel('➕ Quick Queue')
                .setStyle(ButtonStyle.Secondary),
            new ButtonBuilder()
                .setCustomId(DASH_IDS.TOOLS_NEW_PLAYLIST)
                .setLabel('📁 New Playlist')
                .setStyle(ButtonStyle.Secondary),
            new ButtonBuilder()
                .setCustomId(DASH_IDS.TOOLS_VOL_MODAL)
                .setLabel('🔊 Set Volume')
                .setStyle(ButtonStyle.Secondary)
        )
    );

    container.addSeparatorComponents(buildDivider());
    container.addActionRowComponents(buildNavRow('tools'));
    return container;
}

export function getTopSongsList(): DAL.Song[] {
    const res = DAL.getTopSongs(25);
    return res.err || !res.songs ? [] : res.songs;
}

export function getRecentSongsList(): DAL.Song[] {
    const res = DAL.getRecentSongs(50);
    return res.err || !res.songs ? [] : res.songs;
}

function buildRecentView(server: Server, state: DashboardState): ContainerBuilder {
    const songs = getRecentSongsList();
    const { displayed, page, totalPages, startIdx } = paginateItems(songs, state.recentPage);
    state.recentPage = page;

    const container = new ContainerBuilder().setAccentColor(getAccentColor(server));

    container.addSectionComponents(
        new SectionBuilder()
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    `## 🕒 Recently Added Audio *(Page ${page}/${totalPages})*\n-# Tap Mode: ${SONG_MODE_LABELS[state.recentRowMode]}${formatStatusLine(state.statusMessage)}`
                )
            )
            .setButtonAccessory(
                new ButtonBuilder()
                    .setCustomId(DASH_IDS.RECENT_BACK_HOME)
                    .setLabel('← Home')
                    .setStyle(ButtonStyle.Secondary)
            )
    );

    container.addSeparatorComponents(buildDivider());

    if (displayed.length === 0) {
        container.addTextDisplayComponents(
            new TextDisplayBuilder().setContent('*No songs found in the database yet.*')
        );
    } else {
        const btnSpec = songRowButtonLabel(state.recentRowMode);
        displayed.forEach((song, idx) => {
            const globalIdx = startIdx + idx;
            container.addSectionComponents(
                new SectionBuilder()
                    .addTextDisplayComponents(
                        new TextDisplayBuilder().setContent(
                            `**${escapeText(song.name, 55)}**\n-# ${formatSongMeta(song)}`
                        )
                    )
                    .setButtonAccessory(
                        new ButtonBuilder()
                            .setCustomId(`${DASH_IDS.RECENT_ROW_PREFIX}${globalIdx}_${song.song_id}`)
                            .setLabel(btnSpec.label)
                            .setStyle(btnSpec.style)
                    )
            );
        });
    }

    container.addSeparatorComponents(buildDivider());
    container.addActionRowComponents(buildPaginationRow(page, totalPages));

    container.addActionRowComponents(
        new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
                .setCustomId(DASH_IDS.RECENT_MODE)
                .setLabel(`Tap: ${SONG_MODE_LABELS[state.recentRowMode]}`)
                .setStyle(ButtonStyle.Secondary),
            new ButtonBuilder()
                .setCustomId(DASH_IDS.RECENT_OPEN_SEARCH)
                .setLabel('🔍 Full Library')
                .setStyle(ButtonStyle.Primary)
        )
    );

    container.addActionRowComponents(buildNavRow('home'));
    return container;
}

function buildTopView(server: Server, state: DashboardState): ContainerBuilder {
    const songs = getTopSongsList();
    const { displayed, page, totalPages, startIdx } = paginateItems(songs, state.topPage);
    state.topPage = page;

    const container = new ContainerBuilder().setAccentColor(getAccentColor(server));

    container.addSectionComponents(
        new SectionBuilder()
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    `## 🏆 Top Played Songs *(Page ${page}/${totalPages})*\n-# Tap Mode: ${SONG_MODE_LABELS[state.topRowMode]}${formatStatusLine(state.statusMessage)}`
                )
            )
            .setButtonAccessory(
                new ButtonBuilder()
                    .setCustomId(DASH_IDS.TOP_BACK_TOOLS)
                    .setLabel('← Tools')
                    .setStyle(ButtonStyle.Secondary)
            )
    );

    container.addSeparatorComponents(buildDivider());

    if (displayed.length === 0) {
        container.addTextDisplayComponents(
            new TextDisplayBuilder().setContent('*No songs found in the database yet.*')
        );
    } else {
        const btnSpec = songRowButtonLabel(state.topRowMode);
        displayed.forEach((song, idx) => {
            const globalIdx = startIdx + idx;
            const rank =
                globalIdx === 0
                    ? '🥇'
                    : globalIdx === 1
                      ? '🥈'
                      : globalIdx === 2
                        ? '🥉'
                        : `#${globalIdx + 1}`;
            container.addSectionComponents(
                new SectionBuilder()
                    .addTextDisplayComponents(
                        new TextDisplayBuilder().setContent(
                            `**${rank} ${escapeText(song.name, 55)}**\n-# ${formatSongMeta(song)}`
                        )
                    )
                    .setButtonAccessory(
                        new ButtonBuilder()
                            .setCustomId(`${DASH_IDS.TOP_ROW_PREFIX}${globalIdx}_${song.song_id}`)
                            .setLabel(btnSpec.label)
                            .setStyle(btnSpec.style)
                    )
            );
        });
    }

    container.addSeparatorComponents(buildDivider());
    container.addActionRowComponents(buildPaginationRow(page, totalPages));

    container.addActionRowComponents(
        new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
                .setCustomId(DASH_IDS.TOP_MODE)
                .setLabel(`Tap: ${SONG_MODE_LABELS[state.topRowMode]}`)
                .setStyle(ButtonStyle.Secondary),
            new ButtonBuilder()
                .setCustomId(DASH_IDS.TOP_OPEN_SEARCH)
                .setLabel('🔍 Full Library')
                .setStyle(ButtonStyle.Primary)
        )
    );

    container.addActionRowComponents(buildNavRow('tools'));
    return container;
}

function buildConfirmDeletePlaylistView(server: Server, state: DashboardState): ContainerBuilder {
    const playlistId = state.selectedPlaylistId;
    const pResult = playlistId !== null ? DAL.findPlaylistById(playlistId) : { playlist: undefined };

    if (!pResult.playlist) {
        state.view = 'playlists';
        state.selectedPlaylistId = null;
        state.statusMessage = 'Playlist not found.';
        return buildPlaylistsView(server, state);
    }

    const playlist = pResult.playlist;
    const container = new ContainerBuilder().setAccentColor(0xe74c3c);

    container.addTextDisplayComponents(
        new TextDisplayBuilder().setContent('## ⚠️ Confirm Playlist Deletion')
    );

    container.addSeparatorComponents(buildDivider());

    container.addTextDisplayComponents(
        new TextDisplayBuilder().setContent(
            `Are you sure you want to permanently delete playlist **${escapeText(playlist.name, 70)}** *(ID: ${playlist.playlist_id})*?\n-# This removes the playlist (${playlist.num_songs ?? 0} song entries), though the songs themselves remain in the library.`
        )
    );

    container.addActionRowComponents(
        new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
                .setCustomId(DASH_IDS.PD_DELETE_EXECUTE)
                .setLabel('🗑 Confirm Delete')
                .setStyle(ButtonStyle.Danger),
            new ButtonBuilder()
                .setCustomId(DASH_IDS.PD_DELETE_CANCEL)
                .setLabel('Cancel')
                .setStyle(ButtonStyle.Secondary)
        )
    );

    container.addSeparatorComponents(buildDivider());
    container.addActionRowComponents(buildNavRow('playlists'));
    return container;
}

function buildConfirmDeleteSongView(server: Server, state: DashboardState, userId: string): ContainerBuilder {
    const songId = state.selectedSongId;
    const sResult = songId !== null ? DAL.findSongById(songId) : { song: undefined };

    if (!sResult.song) {
        state.view = 'search';
        state.selectedSongId = null;
        state.statusMessage = 'Song not found.';
        return buildSearchView(server, state);
    }

    const song = sResult.song;
    const container = new ContainerBuilder().setAccentColor(0xe74c3c);

    container.addTextDisplayComponents(
        new TextDisplayBuilder().setContent('## ⚠️ Confirm Song Deletion')
    );

    container.addSeparatorComponents(buildDivider());

    container.addTextDisplayComponents(
        new TextDisplayBuilder().setContent(
            `Are you sure you want to permanently delete **${escapeText(song.name, 70)}** *(ID: ${song.song_id})*?\n-# This removes the song from the database and deletes its stored audio files. Songs currently on playlists cannot be deleted until removed from those playlists.`
        )
    );

    container.addActionRowComponents(
        new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
                .setCustomId(DASH_IDS.SD_DELETE_EXECUTE)
                .setLabel('🗑 Confirm Delete')
                .setStyle(ButtonStyle.Danger),
            new ButtonBuilder()
                .setCustomId(DASH_IDS.SD_DELETE_CANCEL)
                .setLabel('Cancel')
                .setStyle(ButtonStyle.Secondary)
        )
    );

    container.addSeparatorComponents(buildDivider());
    container.addActionRowComponents(buildNavRow(getActiveNavTab(state)));
    void userId;
    return container;
}

function buildViewContainer(server: Server, state: DashboardState, userId: string): ContainerBuilder {
    switch (state.view) {
        case 'home':
            return buildHomeView(server, state);
        case 'queue':
            return buildQueueView(server, state);
        case 'search':
            return buildSearchView(server, state);
        case 'playlists':
            return buildPlaylistsView(server, state);
        case 'playlist_detail':
            return buildPlaylistDetailView(server, state);
        case 'song_detail':
            return buildSongDetailView(server, state, userId);
        case 'tools':
            return buildToolsView(server, state);
        case 'top':
            return buildTopView(server, state);
        case 'recent':
            return buildRecentView(server, state);
        case 'confirm_delete_playlist':
            return buildConfirmDeletePlaylistView(server, state);
        case 'confirm_delete_song':
            return buildConfirmDeleteSongView(server, state, userId);
    }
}

export function buildDashboardPayload(
    server: Server,
    state: DashboardState,
    userId: string
): DashboardMessagePayload {
    const container = buildViewContainer(server, state, userId);
    return {
        components: [container],
        flags: MessageFlags.IsComponentsV2,
    };
}
