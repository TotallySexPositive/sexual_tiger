import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import {
    MessageFlags,
    SlashCommandBuilder,
    type ButtonInteraction,
    type ChatInputCommandInteraction,
    type GuildMember,
    type ModalSubmitInteraction,
    type StringSelectMenuInteraction,
    type VoiceBasedChannel,
} from 'discord.js';
import { AudioPlayerStatus, VoiceConnectionStatus } from '@discordjs/voice';
import extractDomain from 'extract-domain';
import sanitize from 'sanitize-filename';
import validator from 'validator';
import youtubedl, { type Payload } from 'youtube-dl-exec';
import * as DAL from '../../dal';
import * as UTIL from '../../utils';
import { getFallbackKey, type SortDirection } from '../../table_ui';
import type { CustomNodeJsGlobal } from '../../types/CustomNodeJsGlobal';
import type { Server } from '../../types/Server';
import { playTtsAudio } from '../fun/tts';
import { launchClipStudioFromSourceModal } from './clip';
import { buildClipSourceModal } from './clip/modals';
import { shuffleQueue } from './shuffle';
import {
    formatVolumePercent,
    getOrCreateVolumeStore,
    parseVolumeInput,
    setServerVolume,
    toggleServerMute,
    VOLUME_STEP,
    buildVolumeMessage,
} from './volume';
import {
    buildCreatePlaylistModal,
    buildDashboardPageJumpModal,
    buildDashboardVolumeModal,
    buildDownloadUrlModal,
    buildPlaylistAddSongsModal,
    buildPlaylistFilterModal,
    buildQuickPlayModal,
    buildQuickQueueModal,
    buildRenameSongModal,
    buildSearchFilterModal,
    buildTtsModal,
    buildUploadAudioModal,
} from './dashboard/modals';
import {
    deleteSessionMessage,
    dismissExpiredDashboard,
    getOrCreateDashboardStore,
    type ActiveDashboardSession,
} from './dashboard/session';
import {
    createInitialDashboardState,
    DASH_IDS,
    DASHBOARD_PAGE_SIZE,
    type DashboardComponentInteraction,
    type DashboardOriginInteraction,
    type DashboardState,
    type DashboardView,
    type PlaylistDetailRowMode,
    type PlaylistRowMode,
    type PlaylistSortField,
    type QueueRowMode,
    type SongRowMode,
    type SongSortField,
} from './dashboard/types';
import {
    buildDashboardPayload,
    escapeText,
    getPlaybackStatus,
    getPlaylistsList,
    getRecentSongsList,
    getSearchSongs,
    getTopSongsList,
} from './dashboard/views';

declare const global: CustomNodeJsGlobal;

const WII_ANXIETY_IDS = [2058, 2059, 2117, 2328, 2329, 2331, 2332, 2333, 2334];

const SONG_SORT_ORDER: SongSortField[] = ['song_id', 'name', 'duration', 'num_plays'];
const DEFAULT_SONG_SORT_DIR: Record<SongSortField, SortDirection> = {
    song_id: 'ASC',
    name: 'ASC',
    duration: 'ASC',
    num_plays: 'DESC',
};

const PLAYLIST_SORT_ORDER: PlaylistSortField[] = ['playlist_id', 'name', 'num_songs'];
const DEFAULT_PLAYLIST_SORT_DIR: Record<PlaylistSortField, SortDirection> = {
    playlist_id: 'ASC',
    name: 'ASC',
    num_songs: 'DESC',
};

const SONG_ROW_MODES: SongRowMode[] = ['play', 'queue', 'manage'];
const PLAYLIST_ROW_MODES: PlaylistRowMode[] = ['open', 'play', 'queue', 'shuffle'];
const PLAYLIST_DETAIL_ROW_MODES: PlaylistDetailRowMode[] = ['play', 'queue', 'remove'];

const dashboardStore = getOrCreateDashboardStore();

async function refreshGuildDashboards(guildId: string, excludeMessageId?: string): Promise<void> {
    const server = global.servers.get(guildId);
    if (!server) return;

    const sessions = dashboardStore.getSessionsForGuild(guildId, excludeMessageId);
    if (sessions.length === 0) return;

    await Promise.all(
        sessions.map(async (session) => {
            if (session.state.view !== 'home' && session.state.view !== 'queue') return;
            const payload = buildDashboardPayload(server, session.state, session.userId);
            try {
                await session.originInteraction.editReply(payload);
            } catch {
                if (session.latestInteraction && session.latestInteraction !== session.originInteraction) {
                    try {
                        await session.latestInteraction.editReply(payload);
                        return;
                    } catch {
                        // Fall through and detach stale session.
                    }
                }
                dashboardStore.detachByMessageId(session.messageId);
            }
        })
    );
}

// Register a single global audio-state listener that survives require.cache reloads.
{
    const globalObj = globalThis as { __dashboardAudioListenerUnsub?: () => void };
    if (globalObj.__dashboardAudioListenerUnsub) {
        globalObj.__dashboardAudioListenerUnsub();
    }
    globalObj.__dashboardAudioListenerUnsub = UTIL.onGuildAudioStateChange((guildId) => {
        void refreshGuildDashboards(guildId);
    });
}

function getMemberVoiceChannel(
    interaction: DashboardOriginInteraction
): VoiceBasedChannel | null {
    return (interaction.member as GuildMember | null)?.voice?.channel ?? null;
}

function cycleArray<T>(items: readonly T[], current: T): T {
    const idx = items.indexOf(current);
    return items[(idx + 1) % items.length];
}

function getCurrentPageForView(state: DashboardState): { page: number; totalPages: number } {
    switch (state.view) {
        case 'queue':
            return { page: state.queuePage, totalPages: Math.max(1, state.queuePage) };
        case 'search':
            return { page: state.searchPage, totalPages: Math.max(1, state.searchPage) };
        case 'playlists':
            return { page: state.playlistPage, totalPages: Math.max(1, state.playlistPage) };
        case 'playlist_detail':
            return { page: state.playlistDetailPage, totalPages: Math.max(1, state.playlistDetailPage) };
        case 'top':
            return { page: state.topPage, totalPages: Math.max(1, state.topPage) };
        case 'recent':
            return { page: state.recentPage, totalPages: Math.max(1, state.recentPage) };
        default:
            return { page: 1, totalPages: 1 };
    }
}

function getTotalPagesForView(server: Server, state: DashboardState): number {
    let totalItems = 0;
    switch (state.view) {
        case 'queue':
            totalItems = server.song_queue.length;
            break;
        case 'search':
            totalItems = getSearchSongs(state).length;
            break;
        case 'playlists':
            totalItems = getPlaylistsList(state).length;
            break;
        case 'playlist_detail': {
            if (state.selectedPlaylistId !== null) {
                const res = DAL.getSongsByPlaylistIdentifier(state.selectedPlaylistId);
                totalItems = !res.err && res.songs ? res.songs.length : 0;
            }
            break;
        }
        case 'top':
            totalItems = getTopSongsList().length;
            break;
        case 'recent':
            totalItems = getRecentSongsList().length;
            break;
        default:
            totalItems = 0;
    }
    return Math.max(1, Math.ceil(totalItems / DASHBOARD_PAGE_SIZE));
}

function setPageForView(state: DashboardState, page: number): void {
    const target = Math.max(1, page);
    switch (state.view) {
        case 'queue':
            state.queuePage = target;
            break;
        case 'search':
            state.searchPage = target;
            break;
        case 'playlists':
            state.playlistPage = target;
            break;
        case 'playlist_detail':
            state.playlistDetailPage = target;
            break;
        case 'top':
            state.topPage = target;
            break;
        case 'recent':
            state.recentPage = target;
            break;
    }
}

function openSongDetail(state: DashboardState, songId: number, fromView: DashboardView): void {
    state.previousView = fromView;
    state.selectedSongId = songId;
    state.view = 'song_detail';
    state.statusMessage = null;
}

async function renderSessionUpdate(
    interaction: DashboardComponentInteraction,
    session: ActiveDashboardSession,
    server: Server
): Promise<void> {
    const payload = buildDashboardPayload(server, session.state, session.userId);
    if (interaction.isMessageComponent()) {
        if (interaction.deferred || interaction.replied) {
            await interaction.editReply(payload);
        } else {
            await interaction.update(payload);
        }
        dashboardStore.touchSession(session, interaction);
        return;
    }

    if (interaction.isFromMessage()) {
        if (interaction.deferred || interaction.replied) {
            await interaction.editReply(payload);
        } else {
            await interaction.update(payload);
        }
        dashboardStore.touchSession(session, interaction);
        return;
    }

    await interaction.reply({
        ...payload,
        flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
    });
}

async function playSongNowFromDashboard(
    interaction: ButtonInteraction | ModalSubmitInteraction,
    session: ActiveDashboardSession,
    server: Server,
    song: DAL.Song
): Promise<void> {
    const vc = getMemberVoiceChannel(interaction);
    if (!vc) {
        session.state.statusMessage = '❌ Join a voice channel first to play audio.';
        await renderSessionUpdate(interaction, session, server);
        return;
    }

    server.song_queue = [song];
    if (!interaction.deferred && !interaction.replied) {
        await interaction.deferUpdate();
    }
    session.state.statusMessage = `▶ Playing **${escapeText(song.name, 45)}**.`;
    await UTIL.playAudio(interaction, vc, server);
    await renderSessionUpdate(interaction, session, server);
    await refreshGuildDashboards(session.guildId, session.messageId);
}

function queueSongFromDashboard(
    session: ActiveDashboardSession,
    server: Server,
    song: DAL.Song
): void {
    server.song_queue.push(song);
    const pos = server.song_queue.length;
    session.state.statusMessage = `➕ Queued **${escapeText(song.name, 45)}** (position #${pos}).`;
}

async function playPlaylistFromDashboard(
    interaction: ButtonInteraction,
    session: ActiveDashboardSession,
    server: Server,
    playlistId: number | string,
    shuffle: boolean
): Promise<void> {
    const vc = getMemberVoiceChannel(interaction);
    if (!vc) {
        session.state.statusMessage = '❌ Join a voice channel first to play audio.';
        await renderSessionUpdate(interaction, session, server);
        return;
    }

    const res = DAL.getSongsByPlaylistIdentifier(playlistId);
    if (res.err) {
        session.state.statusMessage = '❌ Failed to load playlist songs.';
        await renderSessionUpdate(interaction, session, server);
        return;
    }
    if (!res.songs || res.songs.length === 0) {
        session.state.statusMessage = '⚠️ That playlist has no songs.';
        await renderSessionUpdate(interaction, session, server);
        return;
    }

    server.song_queue = [...res.songs];
    if (shuffle) {
        shuffleQueue(server);
    }

    await interaction.deferUpdate();
    session.state.statusMessage = shuffle
        ? `🔀 Shuffled and playing ${res.songs.length} playlist songs.`
        : `▶ Playing ${res.songs.length} playlist songs.`;
    await UTIL.playAudio(interaction, vc, server);
    await renderSessionUpdate(interaction, session, server);
    await refreshGuildDashboards(session.guildId, session.messageId);
}

function queuePlaylistFromDashboard(
    session: ActiveDashboardSession,
    server: Server,
    playlistId: number | string
): void {
    const res = DAL.getSongsByPlaylistIdentifier(playlistId);
    if (res.err) {
        session.state.statusMessage = '❌ Failed to load playlist songs.';
        return;
    }
    if (!res.songs || res.songs.length === 0) {
        session.state.statusMessage = '⚠️ That playlist has no songs.';
        return;
    }
    server.song_queue = server.song_queue.concat(res.songs);
    session.state.statusMessage = `➕ Added ${res.songs.length} ${res.songs.length === 1 ? 'song' : 'songs'} to the queue.`;
}

function processAudioAsync(
    filePath: string,
    url: string | null,
    user: ChatInputCommandInteraction['user'] | ButtonInteraction['user']
): Promise<{ success?: string; songInfo?: UTIL.ProcessedSongInfo }> {
    return new Promise((resolve, reject) => {
        UTIL.processAudioFile(
            filePath,
            url,
            { channel: { send: () => {} }, author: user },
            (err, success, songInfo) => {
                if (err) reject(err);
                else resolve({ success, songInfo });
            }
        );
    });
}

export const data = new SlashCommandBuilder()
    .setName('dashboard')
    .setDescription('Open the interactive audio & music dashboard.');

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    if (!interaction.guildId) {
        await interaction.reply({
            content: 'This command can only be used inside a server.',
            flags: MessageFlags.Ephemeral,
        });
        return;
    }

    const server = global.servers.get(interaction.guildId);
    if (!server) {
        await interaction.reply({
            content: 'Server audio state is not initialized.',
            flags: MessageFlags.Ephemeral,
        });
        return;
    }

    const state = createInitialDashboardState();
    const payload = buildDashboardPayload(server, state, interaction.user.id);
    const ownerKey = getFallbackKey(interaction);
    const oldSession = dashboardStore.detachForOwner(ownerKey);

    const [response] = await Promise.all([
        interaction.reply({
            ...payload,
            flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
            withResponse: true,
        }),
        oldSession ? deleteSessionMessage(oldSession) : Promise.resolve(),
    ]);

    const messageId = response.resource?.message?.id || ownerKey;
    dashboardStore.setSession(
        messageId,
        interaction.guildId,
        interaction.user.id,
        ownerKey,
        state,
        interaction
    );
}

export async function handleDashboardButton(interaction: ButtonInteraction): Promise<void> {
    const session = dashboardStore.getSession(interaction);
    if (!session) {
        await dismissExpiredDashboard(interaction);
        return;
    }

    const server = interaction.guildId ? global.servers.get(interaction.guildId) : undefined;
    if (!server) {
        await interaction.reply({
            content: 'Server audio state is not initialized.',
            flags: MessageFlags.Ephemeral,
        });
        return;
    }

    const state = session.state;
    const customId = interaction.customId;

    // ── Modals (must respond immediately without deferring) ──────────────────
    switch (customId) {
        case DASH_IDS.HOME_VOL_MODAL:
        case DASH_IDS.TOOLS_VOL_MODAL:
            await interaction.showModal(buildDashboardVolumeModal(server));
            return;
        case DASH_IDS.HOME_QUICKPLAY:
        case DASH_IDS.TOOLS_QUICKPLAY:
            await interaction.showModal(buildQuickPlayModal());
            return;
        case DASH_IDS.HOME_QUICKQUEUE:
        case DASH_IDS.TOOLS_QUICKQUEUE:
        case DASH_IDS.Q_ADD_MODAL:
            await interaction.showModal(buildQuickQueueModal());
            return;
        case DASH_IDS.S_FILTER_MODAL:
            await interaction.showModal(buildSearchFilterModal(state.searchTerm));
            return;
        case DASH_IDS.P_FILTER_MODAL:
            await interaction.showModal(buildPlaylistFilterModal(state.playlistSearchTerm));
            return;
        case DASH_IDS.P_CREATE_MODAL:
        case DASH_IDS.TOOLS_NEW_PLAYLIST:
            await interaction.showModal(buildCreatePlaylistModal());
            return;
        case DASH_IDS.PD_ADD_MODAL: {
            const pRes =
                state.selectedPlaylistId !== null
                    ? DAL.findPlaylistById(state.selectedPlaylistId)
                    : { playlist: undefined };
            const pName = pRes.playlist?.name ?? `Playlist ${state.selectedPlaylistId ?? ''}`;
            await interaction.showModal(buildPlaylistAddSongsModal(pName));
            return;
        }
        case DASH_IDS.SD_RENAME_MODAL: {
            const sRes =
                state.selectedSongId !== null
                    ? DAL.findSongById(state.selectedSongId)
                    : { song: undefined };
            await interaction.showModal(buildRenameSongModal(sRes.song?.name));
            return;
        }
        case DASH_IDS.TOOLS_DOWNLOAD:
            await interaction.showModal(buildDownloadUrlModal());
            return;
        case DASH_IDS.TOOLS_UPLOAD:
            await interaction.showModal(buildUploadAudioModal());
            return;
        case DASH_IDS.TOOLS_CLIP:
            await interaction.showModal(buildClipSourceModal(DASH_IDS.MODAL_CLIP_SOURCE));
            return;
        case DASH_IDS.TOOLS_TTS:
            await interaction.showModal(buildTtsModal());
            return;
        case DASH_IDS.PG_INFO: {
            const totalPages = getTotalPagesForView(server, state);
            const current = Math.min(getCurrentPageForView(state).page, totalPages);
            await interaction.showModal(buildDashboardPageJumpModal(current, totalPages));
            return;
        }
    }

    // ── Persistent Navigation & View Transitions ─────────────────────────────
    switch (customId) {
        case DASH_IDS.NAV_HOME:
        case DASH_IDS.RECENT_BACK_HOME:
            state.view = 'home';
            state.statusMessage = null;
            await renderSessionUpdate(interaction, session, server);
            return;
        case DASH_IDS.HOME_RECENT:
            state.view = 'recent';
            state.recentPage = 1;
            state.statusMessage = null;
            await renderSessionUpdate(interaction, session, server);
            return;
        case DASH_IDS.NAV_QUEUE:
        case DASH_IDS.HOME_OPEN_QUEUE:
            state.view = 'queue';
            state.statusMessage = null;
            await renderSessionUpdate(interaction, session, server);
            return;
        case DASH_IDS.NAV_SEARCH:
        case DASH_IDS.TOP_OPEN_SEARCH:
        case DASH_IDS.RECENT_OPEN_SEARCH:
            state.view = 'search';
            state.statusMessage = null;
            await renderSessionUpdate(interaction, session, server);
            return;
        case DASH_IDS.NAV_PLAYLISTS:
            state.view = 'playlists';
            state.statusMessage = null;
            await renderSessionUpdate(interaction, session, server);
            return;
        case DASH_IDS.NAV_TOOLS:
        case DASH_IDS.TOP_BACK_TOOLS:
            state.view = 'tools';
            state.statusMessage = null;
            await renderSessionUpdate(interaction, session, server);
            return;
        case DASH_IDS.TOOLS_TOP:
            state.view = 'top';
            state.topPage = 1;
            state.statusMessage = null;
            await renderSessionUpdate(interaction, session, server);
            return;
        case DASH_IDS.HOME_REFRESH:
            state.statusMessage = null;
            await renderSessionUpdate(interaction, session, server);
            return;
        case DASH_IDS.HOME_SONG_INFO: {
            const currentId =
                server.current_song?.song_id !== undefined
                    ? Number(server.current_song.song_id)
                    : Number.NaN;
            if (Number.isFinite(currentId)) {
                openSongDetail(state, currentId, 'home');
            } else {
                state.statusMessage = 'ℹ️ No database song is currently playing.';
            }
            await renderSessionUpdate(interaction, session, server);
            return;
        }
        case DASH_IDS.SD_BACK:
            state.view =
                state.previousView && state.previousView !== 'song_detail' && state.previousView !== 'confirm_delete_song'
                    ? state.previousView
                    : 'search';
            state.statusMessage = null;
            await renderSessionUpdate(interaction, session, server);
            return;
    }

    // ── Pagination Buttons ───────────────────────────────────────────────────
    if (
        customId === DASH_IDS.PG_FIRST ||
        customId === DASH_IDS.PG_PREV ||
        customId === DASH_IDS.PG_NEXT ||
        customId === DASH_IDS.PG_LAST
    ) {
        const currentPage = getCurrentPageForView(state).page;
        const nextPage =
            customId === DASH_IDS.PG_FIRST
                ? 1
                : customId === DASH_IDS.PG_PREV
                  ? Math.max(1, currentPage - 1)
                  : customId === DASH_IDS.PG_NEXT
                    ? currentPage + 1
                    : Number.MAX_SAFE_INTEGER;
        setPageForView(state, nextPage);
        state.statusMessage = null;
        await renderSessionUpdate(interaction, session, server);
        return;
    }

    // ── Transport & Playback Controls ────────────────────────────────────────
    if (customId === DASH_IDS.ACT_PLAYPAUSE) {
        const playback = getPlaybackStatus(server);
        if (playback === 'playing') {
            server.audioPlayer?.pause();
            state.statusMessage = '⏸ Paused playback.';
            await renderSessionUpdate(interaction, session, server);
            await refreshGuildDashboards(session.guildId, session.messageId);
            return;
        }
        if (playback === 'paused') {
            server.audioPlayer?.unpause();
            state.statusMessage = '▶ Resumed playback.';
            await renderSessionUpdate(interaction, session, server);
            await refreshGuildDashboards(session.guildId, session.messageId);
            return;
        }

        if (server.song_queue.length === 0) {
            state.statusMessage = '⚠️ Queue is empty. Pick a song to play.';
            await renderSessionUpdate(interaction, session, server);
            return;
        }

        const vc = getMemberVoiceChannel(interaction);
        if (!vc) {
            state.statusMessage = '❌ Join a voice channel first to start playback.';
            await renderSessionUpdate(interaction, session, server);
            return;
        }

        await interaction.deferUpdate();
        state.statusMessage = '▶ Started playback.';
        await UTIL.playAudio(interaction, vc, server);
        await renderSessionUpdate(interaction, session, server);
        await refreshGuildDashboards(session.guildId, session.messageId);
        return;
    }

    if (customId === DASH_IDS.ACT_SKIP || customId === DASH_IDS.Q_SKIP) {
        const vc = getMemberVoiceChannel(interaction);
        if (!vc) {
            state.statusMessage = '❌ Join a voice channel first to skip tracks.';
            await renderSessionUpdate(interaction, session, server);
            return;
        }
        if (!server.audioPlayer || getPlaybackStatus(server) === 'idle') {
            state.statusMessage = 'ℹ️ No audio is currently playing.';
            await renderSessionUpdate(interaction, session, server);
            return;
        }
        server.audioPlayer.stop(true);
        state.statusMessage = '⏭ Skipped track.';
        await renderSessionUpdate(interaction, session, server);
        await refreshGuildDashboards(session.guildId, session.messageId);
        return;
    }

    if (customId === DASH_IDS.ACT_STOP) {
        const vc = getMemberVoiceChannel(interaction);
        if (!vc) {
            state.statusMessage = '❌ Join a voice channel first to stop playback.';
            await renderSessionUpdate(interaction, session, server);
            return;
        }
        server.song_queue.length = 0;
        server.current_song = null;
        if (server.audioPlayer) {
            server.audioPlayer.removeAllListeners();
            server.audioPlayer.stop(true);
            server.audioPlayer = undefined;
        }
        if (
            server.voiceConnection &&
            server.voiceConnection.state?.status !== VoiceConnectionStatus.Destroyed
        ) {
            server.voiceConnection.destroy();
        }
        server.voiceConnection = undefined;
        UTIL.resetPresence(interaction.client);
        state.statusMessage = '⏹ Stopped playback and cleared queue.';
        await renderSessionUpdate(interaction, session, server);
        await refreshGuildDashboards(session.guildId, session.messageId);
        return;
    }

    if (customId === DASH_IDS.ACT_SHUFFLE || customId === DASH_IDS.Q_SHUFFLE) {
        shuffleQueue(server);
        if (customId === DASH_IDS.Q_SHUFFLE) {
            state.queuePage = 1;
        }
        state.statusMessage = '🔀 Shuffled the queue.';
        await renderSessionUpdate(interaction, session, server);
        await refreshGuildDashboards(session.guildId, session.messageId);
        return;
    }

    if (customId === DASH_IDS.ACT_PRESENCE) {
        server.maintain_presence = !server.maintain_presence;
        state.statusMessage = server.maintain_presence
            ? '📌 Bot will stay in voice channel when idle.'
            : '📌 Bot will leave voice channel when finished.';
        await renderSessionUpdate(interaction, session, server);
        await refreshGuildDashboards(session.guildId, session.messageId);
        return;
    }

    // ── Volume Controls ──────────────────────────────────────────────────────
    if (
        customId === DASH_IDS.VOL_MUTE ||
        customId === DASH_IDS.VOL_DOWN ||
        customId === DASH_IDS.VOL_UP ||
        customId === DASH_IDS.VOL_RESET
    ) {
        const vc = getMemberVoiceChannel(interaction);
        if (!vc) {
            state.statusMessage = '❌ Join a voice channel first to adjust volume.';
            await renderSessionUpdate(interaction, session, server);
            return;
        }

        if (customId === DASH_IDS.VOL_MUTE) {
            toggleServerMute(server);
        } else if (customId === DASH_IDS.VOL_DOWN) {
            setServerVolume(server, server.volume - VOLUME_STEP);
        } else if (customId === DASH_IDS.VOL_UP) {
            setServerVolume(server, server.volume + VOLUME_STEP);
        } else {
            setServerVolume(server, server.default_volume);
        }

        state.statusMessage =
            server.volume <= 0
                ? '🔇 Volume muted (0%).'
                : `🔊 Volume set to ${formatVolumePercent(server.volume)}.`;
        await renderSessionUpdate(interaction, session, server);
        await getOrCreateVolumeStore().broadcastUpdate(session.guildId, buildVolumeMessage(server));
        await refreshGuildDashboards(session.guildId, session.messageId);
        return;
    }

    // ── Queue View Controls & Rows ───────────────────────────────────────────
    if (customId === DASH_IDS.Q_MODE) {
        const nextMode: QueueRowMode = state.queueRowMode === 'play' ? 'remove' : 'play';
        state.queueRowMode = nextMode;
        state.statusMessage = null;
        await renderSessionUpdate(interaction, session, server);
        return;
    }

    if (customId === DASH_IDS.Q_CLEAR) {
        server.song_queue.length = 0;
        state.queuePage = 1;
        state.statusMessage = '🗑 Cleared the queue.';
        await renderSessionUpdate(interaction, session, server);
        await refreshGuildDashboards(session.guildId, session.messageId);
        return;
    }

    if (customId.startsWith(DASH_IDS.Q_ROW_PREFIX)) {
        const idx = Number.parseInt(customId.slice(DASH_IDS.Q_ROW_PREFIX.length), 10);
        if (!Number.isFinite(idx) || idx < 0 || idx >= server.song_queue.length) {
            state.statusMessage = '⚠️ Queue changed; refreshed list.';
            await renderSessionUpdate(interaction, session, server);
            return;
        }

        if (state.queueRowMode === 'remove') {
            const [removed] = server.song_queue.splice(idx, 1);
            state.statusMessage = `✖ Removed **${escapeText(removed?.name, 45)}** from queue.`;
            await renderSessionUpdate(interaction, session, server);
            await refreshGuildDashboards(session.guildId, session.messageId);
            return;
        }

        const vc = getMemberVoiceChannel(interaction);
        if (!vc) {
            state.statusMessage = '❌ Join a voice channel first to play audio.';
            await renderSessionUpdate(interaction, session, server);
            return;
        }
        const selected = server.song_queue[idx];
        server.song_queue = server.song_queue.slice(idx);
        await interaction.deferUpdate();
        state.statusMessage = `▶ Playing **${escapeText(selected?.name, 45)}** from queue.`;
        await UTIL.playAudio(interaction, vc, server);
        await renderSessionUpdate(interaction, session, server);
        await refreshGuildDashboards(session.guildId, session.messageId);
        return;
    }

    // ── Search View Controls & Rows ──────────────────────────────────────────
    if (customId === DASH_IDS.S_SORT_FIELD) {
        const nextField = cycleArray(SONG_SORT_ORDER, state.searchSortField);
        state.searchSortField = nextField;
        state.searchSortDir = DEFAULT_SONG_SORT_DIR[nextField];
        state.searchPage = 1;
        state.statusMessage = null;
        await renderSessionUpdate(interaction, session, server);
        return;
    }

    if (customId === DASH_IDS.S_SORT_DIR) {
        state.searchSortDir = state.searchSortDir === 'ASC' ? 'DESC' : 'ASC';
        state.searchPage = 1;
        state.statusMessage = null;
        await renderSessionUpdate(interaction, session, server);
        return;
    }

    if (customId === DASH_IDS.S_MODE) {
        state.searchRowMode = cycleArray(SONG_ROW_MODES, state.searchRowMode);
        state.statusMessage = null;
        await renderSessionUpdate(interaction, session, server);
        return;
    }

    if (customId === DASH_IDS.S_CLEAR) {
        state.searchTerm = null;
        state.searchPage = 1;
        state.statusMessage = null;
        await renderSessionUpdate(interaction, session, server);
        return;
    }

    if (customId.startsWith(DASH_IDS.S_ROW_PREFIX)) {
        const match = customId.match(/^dash_s_row_\d+_(\d+)$/);
        if (match) {
            const songId = Number.parseInt(match[1], 10);
            const sRes = DAL.findSongById(songId);
            if (sRes.err || !sRes.song) {
                state.statusMessage = '❌ Song not found.';
                await renderSessionUpdate(interaction, session, server);
                return;
            }
            if (state.searchRowMode === 'play') {
                await playSongNowFromDashboard(interaction, session, server, sRes.song);
            } else if (state.searchRowMode === 'queue') {
                queueSongFromDashboard(session, server, sRes.song);
                await renderSessionUpdate(interaction, session, server);
                await refreshGuildDashboards(session.guildId, session.messageId);
            } else {
                openSongDetail(state, sRes.song.song_id, 'search');
                await renderSessionUpdate(interaction, session, server);
            }
            return;
        }
    }

    // ── Playlists View Controls & Rows ───────────────────────────────────────
    if (customId === DASH_IDS.P_SORT_FIELD) {
        const nextField = cycleArray(PLAYLIST_SORT_ORDER, state.playlistSortField);
        state.playlistSortField = nextField;
        state.playlistSortDir = DEFAULT_PLAYLIST_SORT_DIR[nextField];
        state.playlistPage = 1;
        state.statusMessage = null;
        await renderSessionUpdate(interaction, session, server);
        return;
    }

    if (customId === DASH_IDS.P_SORT_DIR) {
        state.playlistSortDir = state.playlistSortDir === 'ASC' ? 'DESC' : 'ASC';
        state.playlistPage = 1;
        state.statusMessage = null;
        await renderSessionUpdate(interaction, session, server);
        return;
    }

    if (customId === DASH_IDS.P_MODE) {
        state.playlistRowMode = cycleArray(PLAYLIST_ROW_MODES, state.playlistRowMode);
        state.statusMessage = null;
        await renderSessionUpdate(interaction, session, server);
        return;
    }

    if (customId.startsWith(DASH_IDS.P_ROW_PREFIX)) {
        const match = customId.match(/^dash_p_row_\d+_(\d+)$/);
        if (match) {
            const playlistId = Number.parseInt(match[1], 10);
            if (state.playlistRowMode === 'open') {
                state.selectedPlaylistId = playlistId;
                state.playlistDetailPage = 1;
                state.view = 'playlist_detail';
                state.statusMessage = null;
                await renderSessionUpdate(interaction, session, server);
                return;
            }
            if (state.playlistRowMode === 'play') {
                await playPlaylistFromDashboard(interaction, session, server, playlistId, false);
                return;
            }
            if (state.playlistRowMode === 'shuffle') {
                await playPlaylistFromDashboard(interaction, session, server, playlistId, true);
                return;
            }
            queuePlaylistFromDashboard(session, server, playlistId);
            await renderSessionUpdate(interaction, session, server);
            await refreshGuildDashboards(session.guildId, session.messageId);
            return;
        }
    }

    // ── Playlist Detail Actions & Rows ───────────────────────────────────────
    if (customId === DASH_IDS.PD_MODE) {
        state.playlistDetailRowMode = cycleArray(
            PLAYLIST_DETAIL_ROW_MODES,
            state.playlistDetailRowMode
        );
        state.statusMessage = null;
        await renderSessionUpdate(interaction, session, server);
        return;
    }

    if (customId === DASH_IDS.PD_PLAY && state.selectedPlaylistId !== null) {
        await playPlaylistFromDashboard(interaction, session, server, state.selectedPlaylistId, false);
        return;
    }

    if (customId === DASH_IDS.PD_SHUFFLE && state.selectedPlaylistId !== null) {
        await playPlaylistFromDashboard(interaction, session, server, state.selectedPlaylistId, true);
        return;
    }

    if (customId === DASH_IDS.PD_QUEUE && state.selectedPlaylistId !== null) {
        queuePlaylistFromDashboard(session, server, state.selectedPlaylistId);
        await renderSessionUpdate(interaction, session, server);
        await refreshGuildDashboards(session.guildId, session.messageId);
        return;
    }

    if (customId === DASH_IDS.PD_DELETE_CONFIRM && state.selectedPlaylistId !== null) {
        state.view = 'confirm_delete_playlist';
        state.statusMessage = null;
        await renderSessionUpdate(interaction, session, server);
        return;
    }

    if (customId === DASH_IDS.PD_DELETE_CANCEL) {
        state.view = 'playlist_detail';
        state.statusMessage = null;
        await renderSessionUpdate(interaction, session, server);
        return;
    }

    if (customId === DASH_IDS.PD_DELETE_EXECUTE && state.selectedPlaylistId !== null) {
        const pRes = DAL.findPlaylistById(state.selectedPlaylistId);
        const name = pRes.playlist?.name ?? `ID ${state.selectedPlaylistId}`;
        const dRes = DAL.deletePlaylistById(state.selectedPlaylistId);
        if (dRes.err || !dRes.info || dRes.info.changes === 0) {
            state.view = 'playlist_detail';
            state.statusMessage = '❌ Failed to delete playlist.';
        } else {
            state.selectedPlaylistId = null;
            state.view = 'playlists';
            state.playlistPage = 1;
            state.statusMessage = `🗑 Deleted playlist **${escapeText(name, 45)}**.`;
        }
        await renderSessionUpdate(interaction, session, server);
        return;
    }

    if (customId.startsWith(DASH_IDS.PD_ROW_PREFIX) && state.selectedPlaylistId !== null) {
        const match = customId.match(/^dash_pd_row_\d+_(\d+)$/);
        if (match) {
            const songId = Number.parseInt(match[1], 10);
            if (state.playlistDetailRowMode === 'remove') {
                const rRes = DAL.removeFromPlaylist(state.selectedPlaylistId, songId);
                if (rRes.err || !rRes.info || rRes.info.changes === 0) {
                    state.statusMessage = '❌ Failed to remove song from playlist.';
                } else {
                    state.statusMessage = `✖ Removed song #${songId} from playlist.`;
                }
                await renderSessionUpdate(interaction, session, server);
                return;
            }

            const sRes = DAL.findSongById(songId);
            if (sRes.err || !sRes.song) {
                state.statusMessage = '❌ Song not found.';
                await renderSessionUpdate(interaction, session, server);
                return;
            }
            if (state.playlistDetailRowMode === 'play') {
                await playSongNowFromDashboard(interaction, session, server, sRes.song);
            } else {
                queueSongFromDashboard(session, server, sRes.song);
                await renderSessionUpdate(interaction, session, server);
                await refreshGuildDashboards(session.guildId, session.messageId);
            }
            return;
        }
    }

    // ── Song Detail Actions ──────────────────────────────────────────────────
    if (customId === DASH_IDS.SD_PLAY && state.selectedSongId !== null) {
        const sRes = DAL.findSongById(state.selectedSongId);
        if (sRes.err || !sRes.song) {
            state.statusMessage = '❌ Song not found.';
            await renderSessionUpdate(interaction, session, server);
            return;
        }
        await playSongNowFromDashboard(interaction, session, server, sRes.song);
        return;
    }

    if (customId === DASH_IDS.SD_QUEUE && state.selectedSongId !== null) {
        const sRes = DAL.findSongById(state.selectedSongId);
        if (sRes.err || !sRes.song) {
            state.statusMessage = '❌ Song not found.';
            await renderSessionUpdate(interaction, session, server);
            return;
        }
        queueSongFromDashboard(session, server, sRes.song);
        await renderSessionUpdate(interaction, session, server);
        await refreshGuildDashboards(session.guildId, session.messageId);
        return;
    }

    if (customId === DASH_IDS.SD_DELETE_CONFIRM && state.selectedSongId !== null) {
        state.view = 'confirm_delete_song';
        state.statusMessage = null;
        await renderSessionUpdate(interaction, session, server);
        return;
    }

    if (customId === DASH_IDS.SD_DELETE_CANCEL) {
        state.view = 'song_detail';
        state.statusMessage = null;
        await renderSessionUpdate(interaction, session, server);
        return;
    }

    if (customId === DASH_IDS.SD_DELETE_EXECUTE && state.selectedSongId !== null) {
        const sRes = DAL.findSongById(state.selectedSongId);
        if (sRes.err || !sRes.song) {
            state.view = 'search';
            state.selectedSongId = null;
            state.statusMessage = '❌ Song no longer exists.';
            await renderSessionUpdate(interaction, session, server);
            return;
        }

        const song = sRes.song;
        const isSuperAdmin = server.super_admins.includes(interaction.user.id);
        if (interaction.user.id !== String(song.added_by) && !isSuperAdmin) {
            state.view = 'song_detail';
            state.statusMessage = '❌ You can only delete songs that you added.';
            await renderSessionUpdate(interaction, session, server);
            return;
        }

        const dRes = DAL.deleteSongById(song.song_id);
        if (dRes.err) {
            if (dRes.err.message.includes('FOREIGN KEY')) {
                const plRes = DAL.getPlaylistsWithSong(song.song_id);
                const plList =
                    !plRes.err && plRes.playlists
                        ? plRes.playlists.map((p) => `${p.name} (#${p.playlist_id})`).join(', ')
                        : 'one or more playlists';
                state.view = 'song_detail';
                state.statusMessage = `❌ Remove from playlists first: ${plList}`;
            } else {
                state.view = 'song_detail';
                state.statusMessage = '❌ Failed to delete song from database.';
            }
            await renderSessionUpdate(interaction, session, server);
            return;
        }

        const hashedDir = global.audio_dirs.get('hashed');
        const storedDir = global.audio_dirs.get('stored');
        if (hashedDir) {
            fs.unlink(path.resolve(hashedDir, `${song.hash_id}.mp3`), () => {});
        }
        if (storedDir && song.source) {
            fs.unlink(path.resolve(storedDir, song.source), () => {});
        }

        state.selectedSongId = null;
        state.view =
            state.previousView && state.previousView !== 'song_detail' && state.previousView !== 'confirm_delete_song'
                ? state.previousView
                : 'search';
        state.statusMessage = `🗑 Deleted **${escapeText(song.name, 45)}**.`;
        await renderSessionUpdate(interaction, session, server);
        return;
    }

    // ── Recent Songs View Controls & Rows ────────────────────────────────────
    if (customId === DASH_IDS.RECENT_MODE) {
        state.recentRowMode = cycleArray(SONG_ROW_MODES, state.recentRowMode);
        state.statusMessage = null;
        await renderSessionUpdate(interaction, session, server);
        return;
    }

    if (customId.startsWith(DASH_IDS.RECENT_ROW_PREFIX)) {
        const match = customId.match(/^dash_recent_row_\d+_(\d+)$/);
        if (match) {
            const songId = Number.parseInt(match[1], 10);
            const sRes = DAL.findSongById(songId);
            if (sRes.err || !sRes.song) {
                state.statusMessage = '❌ Song not found.';
                await renderSessionUpdate(interaction, session, server);
                return;
            }
            if (state.recentRowMode === 'play') {
                await playSongNowFromDashboard(interaction, session, server, sRes.song);
            } else if (state.recentRowMode === 'queue') {
                queueSongFromDashboard(session, server, sRes.song);
                await renderSessionUpdate(interaction, session, server);
                await refreshGuildDashboards(session.guildId, session.messageId);
            } else {
                openSongDetail(state, sRes.song.song_id, 'recent');
                await renderSessionUpdate(interaction, session, server);
            }
            return;
        }
    }

    // ── Top Songs View Controls & Rows ───────────────────────────────────────
    if (customId === DASH_IDS.TOP_MODE) {
        state.topRowMode = cycleArray(SONG_ROW_MODES, state.topRowMode);
        state.statusMessage = null;
        await renderSessionUpdate(interaction, session, server);
        return;
    }

    if (customId.startsWith(DASH_IDS.TOP_ROW_PREFIX)) {
        const match = customId.match(/^dash_top_row_\d+_(\d+)$/);
        if (match) {
            const songId = Number.parseInt(match[1], 10);
            const sRes = DAL.findSongById(songId);
            if (sRes.err || !sRes.song) {
                state.statusMessage = '❌ Song not found.';
                await renderSessionUpdate(interaction, session, server);
                return;
            }
            if (state.topRowMode === 'play') {
                await playSongNowFromDashboard(interaction, session, server, sRes.song);
            } else if (state.topRowMode === 'queue') {
                queueSongFromDashboard(session, server, sRes.song);
                await renderSessionUpdate(interaction, session, server);
                await refreshGuildDashboards(session.guildId, session.messageId);
            } else {
                openSongDetail(state, sRes.song.song_id, 'top');
                await renderSessionUpdate(interaction, session, server);
            }
            return;
        }
    }

    // ── Tools View Quick Actions ─────────────────────────────────────────────
    if (customId === DASH_IDS.TOOLS_WII) {
        const vc = getMemberVoiceChannel(interaction);
        if (!vc) {
            state.statusMessage = '❌ Join a voice channel first to play Wii Anxiety.';
            await renderSessionUpdate(interaction, session, server);
            return;
        }

        const wiiId = WII_ANXIETY_IDS[(WII_ANXIETY_IDS.length * Math.random()) | 0];
        const sRes = DAL.findSongByIdentifier(wiiId);
        if (sRes.err || !sRes.song) {
            state.statusMessage = '❌ Could not find Wii track in the database.';
            await renderSessionUpdate(interaction, session, server);
            return;
        }

        server.song_queue = [sRes.song];
        await interaction.deferUpdate();
        state.statusMessage = '🎮 Playing Wii Anxiety...';
        await UTIL.playAudio(interaction, vc, server, false);
        await renderSessionUpdate(interaction, session, server);
        await refreshGuildDashboards(session.guildId, session.messageId);
        return;
    }
}

export async function handleDashboardSelect(interaction: StringSelectMenuInteraction): Promise<void> {
    const session = dashboardStore.getSession(interaction);
    if (!session) {
        await dismissExpiredDashboard(interaction);
        return;
    }

    const server = interaction.guildId ? global.servers.get(interaction.guildId) : undefined;
    if (!server) {
        await interaction.reply({
            content: 'Server audio state is not initialized.',
            flags: MessageFlags.Ephemeral,
        });
        return;
    }

    const state = session.state;
    if (interaction.customId === DASH_IDS.SD_ADD_PLAYLIST && state.selectedSongId !== null) {
        const playlistId = Number.parseInt(interaction.values[0], 10);
        const pRes = DAL.findPlaylistById(playlistId);
        if (pRes.err || !pRes.playlist) {
            state.statusMessage = '❌ Selected playlist no longer exists.';
            await renderSessionUpdate(interaction, session, server);
            return;
        }

        const existingSongsRes = DAL.getSongsByPlaylistIdentifier(playlistId);
        const alreadyInPlaylist =
            !existingSongsRes.err &&
            existingSongsRes.songs?.some((s) => s.song_id === state.selectedSongId);

        if (alreadyInPlaylist) {
            state.statusMessage = `ℹ️ Already in **${escapeText(pRes.playlist.name, 40)}**.`;
            await renderSessionUpdate(interaction, session, server);
            return;
        }

        const aRes = DAL.addToPlaylist(pRes.playlist.playlist_id, state.selectedSongId);
        if (aRes.err) {
            state.statusMessage = '❌ Failed to add song to playlist.';
        } else {
            state.statusMessage = `✅ Added to **${escapeText(pRes.playlist.name, 40)}**.`;
        }
        await renderSessionUpdate(interaction, session, server);
    }
}

async function handleSongLookupModal(
    interaction: ModalSubmitInteraction,
    session: ActiveDashboardSession,
    server: Server,
    query: string,
    mode: 'play' | 'queue'
): Promise<void> {
    const state = session.state;
    const { err, song } = DAL.findSongByIdentifier(query);
    if (err) {
        state.statusMessage = '❌ Error searching for song.';
        await renderSessionUpdate(interaction, session, server);
        return;
    }

    let resolved: DAL.Song | undefined = song;
    if (!resolved) {
        const sRes = DAL.searchForSongs(query, null);
        if (sRes.err) {
            state.statusMessage = '❌ Error searching for matching songs.';
            await renderSessionUpdate(interaction, session, server);
            return;
        }
        const matches = sRes.songs || [];
        if (matches.length === 0) {
            state.statusMessage = `❌ No song found matching "${escapeText(query, 35)}".`;
            await renderSessionUpdate(interaction, session, server);
            return;
        }
        if (matches.length === 1) {
            resolved = matches[0];
        } else {
            state.view = 'search';
            state.searchTerm = query;
            state.searchPage = 1;
            state.searchRowMode = mode;
            state.statusMessage = `🔍 Found ${matches.length} matches for "${escapeText(query, 35)}". Pick one below.`;
            await renderSessionUpdate(interaction, session, server);
            return;
        }
    }

    if (mode === 'play') {
        await playSongNowFromDashboard(interaction, session, server, resolved);
    } else {
        queueSongFromDashboard(session, server, resolved);
        await renderSessionUpdate(interaction, session, server);
        await refreshGuildDashboards(session.guildId, session.messageId);
    }
}

export async function handleDashboardModal(interaction: ModalSubmitInteraction): Promise<void> {
    const session = dashboardStore.getSession(interaction);
    if (!session) {
        await dismissExpiredDashboard(interaction);
        return;
    }

    const server = interaction.guildId ? global.servers.get(interaction.guildId) : undefined;
    if (!server) {
        await interaction.reply({
            content: 'Server audio state is not initialized.',
            flags: MessageFlags.Ephemeral,
        });
        return;
    }

    const state = session.state;
    const customId = interaction.customId;

    if (customId === DASH_IDS.MODAL_CLIP_SOURCE) {
        await launchClipStudioFromSourceModal(interaction);
        return;
    }

    if (customId === DASH_IDS.MODAL_QUICKPLAY) {
        const query = interaction.fields.getTextInputValue(DASH_IDS.INPUT_QUICKPLAY).trim();
        await handleSongLookupModal(interaction, session, server, query, 'play');
        return;
    }

    if (customId === DASH_IDS.MODAL_QUICKQUEUE) {
        const query = interaction.fields.getTextInputValue(DASH_IDS.INPUT_QUICKQUEUE).trim();
        await handleSongLookupModal(interaction, session, server, query, 'queue');
        return;
    }

    if (customId === DASH_IDS.MODAL_VOLUME) {
        const vc = getMemberVoiceChannel(interaction);
        if (!vc) {
            state.statusMessage = '❌ Join a voice channel first to change volume.';
            await renderSessionUpdate(interaction, session, server);
            return;
        }

        const raw = interaction.fields.getTextInputValue(DASH_IDS.INPUT_VOLUME);
        const parsed = parseVolumeInput(raw, server.max_volume);
        if (parsed.error || parsed.value === undefined) {
            state.statusMessage = `❌ ${parsed.error ?? 'Invalid volume level.'}`;
            await renderSessionUpdate(interaction, session, server);
            return;
        }

        setServerVolume(server, parsed.value);
        state.statusMessage =
            server.volume <= 0
                ? '🔇 Volume muted (0%).'
                : `🔊 Volume set to ${formatVolumePercent(server.volume)}.`;
        await renderSessionUpdate(interaction, session, server);
        await getOrCreateVolumeStore().broadcastUpdate(session.guildId, buildVolumeMessage(server));
        await refreshGuildDashboards(session.guildId, session.messageId);
        return;
    }

    if (customId === DASH_IDS.MODAL_SEARCH_FILTER) {
        const term = interaction.fields.getTextInputValue(DASH_IDS.INPUT_SEARCH_FILTER).trim() || null;
        state.view = 'search';
        state.searchTerm = term;
        state.searchPage = 1;
        state.statusMessage = null;
        await renderSessionUpdate(interaction, session, server);
        return;
    }

    if (customId === DASH_IDS.MODAL_PLAYLIST_FILTER) {
        const term = interaction.fields.getTextInputValue(DASH_IDS.INPUT_PLAYLIST_FILTER).trim() || null;
        if (term && DAL.isInt(term)) {
            const pId = Number.parseInt(term, 10);
            const pRes = DAL.findPlaylistById(pId);
            if (pRes.playlist) {
                state.selectedPlaylistId = pRes.playlist.playlist_id;
                state.playlistDetailPage = 1;
                state.view = 'playlist_detail';
                state.statusMessage = null;
                await renderSessionUpdate(interaction, session, server);
                return;
            }
        }
        state.view = 'playlists';
        state.playlistSearchTerm = term;
        state.playlistPage = 1;
        state.statusMessage = null;
        await renderSessionUpdate(interaction, session, server);
        return;
    }

    if (customId === DASH_IDS.MODAL_PAGE_JUMP) {
        const rawPage = interaction.fields.getTextInputValue(DASH_IDS.INPUT_PAGE_JUMP).trim();
        const target = /^\d+$/.test(rawPage) ? Number.parseInt(rawPage, 10) : 0;
        if (target < 1) {
            state.statusMessage = '❌ Please enter a valid positive page number.';
        } else {
            setPageForView(state, target);
            state.statusMessage = null;
        }
        await renderSessionUpdate(interaction, session, server);
        return;
    }

    if (customId === DASH_IDS.MODAL_CREATE_PLAYLIST) {
        const name = interaction.fields.getTextInputValue(DASH_IDS.INPUT_CREATE_PLAYLIST).trim();
        if (!name) {
            state.statusMessage = '❌ Playlist name cannot be blank.';
            await renderSessionUpdate(interaction, session, server);
            return;
        }
        if (DAL.isInt(name)) {
            state.statusMessage = '❌ Playlist names cannot be integers.';
            await renderSessionUpdate(interaction, session, server);
            return;
        }
        const cRes = DAL.createPlaylist(name, interaction.user.id);
        if (cRes.err) {
            if (cRes.err.message.includes('UNIQUE')) {
                state.statusMessage = `❌ A playlist named **${escapeText(name, 40)}** already exists.`;
            } else {
                state.statusMessage = '❌ Failed to create playlist.';
            }
            await renderSessionUpdate(interaction, session, server);
            return;
        }

        const newId = Number(cRes.info?.lastInsertRowid);
        if (Number.isFinite(newId) && newId > 0) {
            state.selectedPlaylistId = newId;
            state.playlistDetailPage = 1;
            state.view = 'playlist_detail';
            state.statusMessage = `✅ Created playlist **${escapeText(name, 40)}**.`;
        } else {
            state.view = 'playlists';
            state.statusMessage = `✅ Created playlist **${escapeText(name, 40)}**.`;
        }
        await renderSessionUpdate(interaction, session, server);
        return;
    }

    if (customId === DASH_IDS.MODAL_PLAYLIST_ADD && state.selectedPlaylistId !== null) {
        const rawSongs = interaction.fields.getTextInputValue(DASH_IDS.INPUT_PLAYLIST_ADD);
        const identifiers = rawSongs
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);

        let added = 0;
        const skipped: string[] = [];
        for (const ident of identifiers) {
            const sRes = DAL.findSongByIdentifier(ident);
            if (sRes.err || !sRes.song) {
                skipped.push(ident);
                continue;
            }
            const aRes = DAL.addToPlaylist(state.selectedPlaylistId, sRes.song.song_id);
            if (aRes.err) {
                skipped.push(sRes.song.name);
            } else {
                added++;
            }
        }

        const skippedPart =
            skipped.length > 0 ? ` (Skipped: ${skipped.slice(0, 3).join(', ')})` : '';
        state.statusMessage = `✅ Added ${added} ${added === 1 ? 'song' : 'songs'}${skippedPart}.`;
        await renderSessionUpdate(interaction, session, server);
        return;
    }

    if (customId === DASH_IDS.MODAL_RENAME_SONG && state.selectedSongId !== null) {
        const newName = interaction.fields.getTextInputValue(DASH_IDS.INPUT_RENAME_SONG).trim();
        if (!newName) {
            state.statusMessage = '❌ New song name cannot be blank.';
            await renderSessionUpdate(interaction, session, server);
            return;
        }
        if (UTIL.isInt(newName)) {
            state.statusMessage = '❌ New song name cannot be an integer.';
            await renderSessionUpdate(interaction, session, server);
            return;
        }
        const sRes = DAL.findSongById(state.selectedSongId);
        if (sRes.err || !sRes.song) {
            state.statusMessage = '❌ Song not found.';
            await renderSessionUpdate(interaction, session, server);
            return;
        }
        const song = sRes.song;
        if (song.name === newName) {
            state.statusMessage = 'ℹ️ Name is unchanged.';
            await renderSessionUpdate(interaction, session, server);
            return;
        }
        song.name = newName;
        const uRes = DAL.updateSong(song);
        if (uRes.err) {
            if (uRes.err.message.includes('UNIQUE')) {
                state.statusMessage = '❌ A song with that name already exists.';
            } else {
                state.statusMessage = '❌ Failed to rename song.';
            }
        } else {
            state.statusMessage = `✏️ Renamed song to **${escapeText(newName, 45)}**.`;
        }
        await renderSessionUpdate(interaction, session, server);
        return;
    }

    if (customId === DASH_IDS.MODAL_DOWNLOAD) {
        const url = interaction.fields.getTextInputValue(DASH_IDS.INPUT_DOWNLOAD).trim();
        if (!validator.isURL(url)) {
            state.statusMessage = '❌ Invalid URL provided.';
            await renderSessionUpdate(interaction, session, server);
            return;
        }

        const existingRes = DAL.findSongByUrl(url);
        if (existingRes.err) {
            state.statusMessage = '❌ Failed while checking for duplicate URL.';
            await renderSessionUpdate(interaction, session, server);
            return;
        }
        if (existingRes.song) {
            openSongDetail(state, existingRes.song.song_id, 'tools');
            state.statusMessage = `ℹ️ That clip already exists as **${escapeText(existingRes.song.name, 45)}**.`;
            await renderSessionUpdate(interaction, session, server);
            return;
        }

        const tmpDir = global.audio_dirs.get('tmp');
        if (!tmpDir) {
            state.statusMessage = '❌ Temporary audio directory is not configured.';
            await renderSessionUpdate(interaction, session, server);
            return;
        }

        if (interaction.isFromMessage() && !interaction.deferred && !interaction.replied) {
            await interaction.deferUpdate();
        }

        const domain = extractDomain(url);
        state.statusMessage = `⏳ Fetching video info from ${domain}...`;
        await renderSessionUpdate(interaction, session, server);

        try {
            const rawInfo = await youtubedl(url, { dumpSingleJson: true });
            if (typeof rawInfo === 'string') {
                state.statusMessage = '❌ Failed to fetch video info.';
                await renderSessionUpdate(interaction, session, server);
                return;
            }
            const info: Payload = rawInfo;
            if (info.duration > 600) {
                state.statusMessage = '❌ Video exceeds the 10-minute duration limit.';
                await renderSessionUpdate(interaction, session, server);
                return;
            }

            const saveTo = path.resolve(tmpDir, `${sanitize(info.title)}.mp3`);
            state.statusMessage = `⏳ Downloading **${escapeText(info.title, 40)}**...`;
            await renderSessionUpdate(interaction, session, server);

            await youtubedl(url, {
                extractAudio: true,
                audioFormat: 'mp3',
                output: saveTo,
                jsRuntimes: 'node',
            });

            state.statusMessage = `⏳ Processing **${escapeText(info.title, 40)}**...`;
            await renderSessionUpdate(interaction, session, server);

            const { songInfo } = await processAudioAsync(saveTo, url, interaction.user);
            if (songInfo?.song_id) {
                openSongDetail(state, songInfo.song_id, 'tools');
                state.statusMessage = `✅ Downloaded **${escapeText(songInfo.name, 40)}** (ID: ${songInfo.song_id}).`;
            } else {
                state.statusMessage = '✅ Download complete!';
            }
            await renderSessionUpdate(interaction, session, server);
        } catch (err: unknown) {
            const message = err instanceof Error ? err.message : 'Failed to download audio.';
            state.statusMessage = `❌ ${truncateForStatus(message)}`;
            await renderSessionUpdate(interaction, session, server);
        }
        return;
    }

    if (customId === DASH_IDS.MODAL_UPLOAD) {
        const files = interaction.fields.getUploadedFiles(DASH_IDS.INPUT_UPLOAD_FILE, false);
        const attachment = files?.first();
        if (!attachment) {
            state.statusMessage = '❌ No file was uploaded.';
            await renderSessionUpdate(interaction, session, server);
            return;
        }

        const uploadDir = global.audio_dirs.get('uploaded');
        if (!uploadDir) {
            state.statusMessage = '❌ Upload directory is not configured.';
            await renderSessionUpdate(interaction, session, server);
            return;
        }

        if (interaction.isFromMessage() && !interaction.deferred && !interaction.replied) {
            await interaction.deferUpdate();
        }

        state.statusMessage = `⏳ Uploading & processing **${escapeText(attachment.name, 40)}**...`;
        await renderSessionUpdate(interaction, session, server);

        const fpath = path.resolve(uploadDir, path.basename(attachment.name));
        try {
            const res = await fetch(attachment.url);
            if (!res.ok || !res.body) {
                throw new Error(`HTTP ${res.status}`);
            }

            await pipeline(
                Readable.fromWeb(res.body as NodeWebReadableStream),
                fs.createWriteStream(fpath)
            );

            const { songInfo } = await processAudioAsync(fpath, null, interaction.user);
            if (songInfo?.song_id) {
                openSongDetail(state, songInfo.song_id, 'tools');
                state.statusMessage = `✅ Uploaded **${escapeText(songInfo.name, 40)}** (ID: ${songInfo.song_id}).`;
            } else {
                state.statusMessage = '✅ Upload complete!';
            }
            await renderSessionUpdate(interaction, session, server);
        } catch (err: unknown) {
            const message = err instanceof Error ? err.message : 'Failed to upload audio.';
            state.statusMessage = `❌ ${truncateForStatus(message)}`;
            await renderSessionUpdate(interaction, session, server);
        }
        return;
    }

    if (customId === DASH_IDS.MODAL_TTS) {
        const vc = getMemberVoiceChannel(interaction);
        if (!vc) {
            state.statusMessage = '❌ Join a voice channel first to play TTS.';
            await renderSessionUpdate(interaction, session, server);
            return;
        }

        const text = interaction.fields.getTextInputValue(DASH_IDS.INPUT_TTS_TEXT).trim();
        if (!text) {
            state.statusMessage = '❌ TTS text cannot be empty.';
            await renderSessionUpdate(interaction, session, server);
            return;
        }

        let voice: string | undefined;
        let pitch: string | undefined;
        let rate: number | undefined;
        let effects: readonly string[] = [];

        try {
            voice = interaction.fields.getStringSelectValues(DASH_IDS.INPUT_TTS_VOICE)?.[0];
        } catch {
            voice = undefined;
        }
        try {
            pitch = interaction.fields.getStringSelectValues(DASH_IDS.INPUT_TTS_PITCH)?.[0];
        } catch {
            pitch = undefined;
        }
        try {
            const speedRaw = interaction.fields.getStringSelectValues(DASH_IDS.INPUT_TTS_SPEED)?.[0];
            rate = speedRaw ? Number.parseFloat(speedRaw) : undefined;
        } catch {
            rate = undefined;
        }
        try {
            effects = interaction.fields.getCheckboxGroup(DASH_IDS.INPUT_TTS_EFFECTS) ?? [];
        } catch {
            effects = [];
        }

        const blownOut = effects.includes('blown_out');
        const chaos = effects.includes('chaos');

        if (interaction.isFromMessage() && !interaction.deferred && !interaction.replied) {
            await interaction.deferUpdate();
        }

        try {
            const result = await playTtsAudio(vc, server, {
                text,
                voice,
                pitch,
                rate,
                blownOut,
                chaos,
            });
            state.statusMessage = `🗣️ Playing TTS (${result.voice}, ${result.pitch}, ${result.rate}x${result.blownOut ? ', BLOWN OUT' : ''}).`;
        } catch (err) {
            console.error('Dashboard TTS error:', err);
            state.statusMessage = '❌ Failed to synthesize or play TTS audio.';
        }
        await renderSessionUpdate(interaction, session, server);
    }
}

function truncateForStatus(msg: string): string {
    return msg.length > 140 ? `${msg.slice(0, 137)}...` : msg;
}
