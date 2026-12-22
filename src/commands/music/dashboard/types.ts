import type {
    ButtonInteraction,
    ChatInputCommandInteraction,
    ModalSubmitInteraction,
    StringSelectMenuInteraction,
} from 'discord.js';
import type { SortDirection } from '../../../table_ui';

export const DASH_PREFIX = 'dash';
export const DASHBOARD_PAGE_SIZE = 5;

export type DashboardNavTab = 'home' | 'queue' | 'search' | 'playlists' | 'tools';

export type DashboardView =
    | 'home'
    | 'queue'
    | 'search'
    | 'playlists'
    | 'playlist_detail'
    | 'song_detail'
    | 'tools'
    | 'top'
    | 'recent'
    | 'confirm_delete_playlist'
    | 'confirm_delete_song';

export type QueueRowMode = 'play' | 'remove';
export type SongRowMode = 'play' | 'queue' | 'manage';
export type PlaylistRowMode = 'open' | 'play' | 'queue' | 'shuffle';
export type PlaylistDetailRowMode = 'play' | 'queue' | 'remove';

export type SongSortField = 'song_id' | 'name' | 'duration' | 'num_plays';
export type PlaylistSortField = 'playlist_id' | 'name' | 'num_songs';

export interface DashboardState {
    view: DashboardView;
    previousView?: DashboardView;
    statusMessage?: string | null;

    queuePage: number;
    queueRowMode: QueueRowMode;

    searchTerm: string | null;
    searchPage: number;
    searchSortField: SongSortField;
    searchSortDir: SortDirection;
    searchRowMode: SongRowMode;

    playlistSearchTerm: string | null;
    playlistPage: number;
    playlistSortField: PlaylistSortField;
    playlistSortDir: SortDirection;
    playlistRowMode: PlaylistRowMode;

    selectedPlaylistId: number | null;
    playlistDetailPage: number;
    playlistDetailRowMode: PlaylistDetailRowMode;

    selectedSongId: number | null;

    topPage: number;
    topRowMode: SongRowMode;

    recentPage: number;
    recentRowMode: SongRowMode;
}

export function createInitialDashboardState(): DashboardState {
    return {
        view: 'home',
        statusMessage: null,

        queuePage: 1,
        queueRowMode: 'play',

        searchTerm: null,
        searchPage: 1,
        searchSortField: 'song_id',
        searchSortDir: 'ASC',
        searchRowMode: 'play',

        playlistSearchTerm: null,
        playlistPage: 1,
        playlistSortField: 'playlist_id',
        playlistSortDir: 'ASC',
        playlistRowMode: 'open',

        selectedPlaylistId: null,
        playlistDetailPage: 1,
        playlistDetailRowMode: 'play',

        selectedSongId: null,

        topPage: 1,
        topRowMode: 'play',

        recentPage: 1,
        recentRowMode: 'play',
    };
}

export type DashboardOriginInteraction =
    | ChatInputCommandInteraction
    | ButtonInteraction
    | StringSelectMenuInteraction
    | ModalSubmitInteraction;

export type DashboardComponentInteraction =
    | ButtonInteraction
    | StringSelectMenuInteraction
    | ModalSubmitInteraction;

export const DASH_IDS = {
    // Persistent Bottom Navigation Bar
    NAV_HOME: 'dash_nav_home',
    NAV_QUEUE: 'dash_nav_queue',
    NAV_SEARCH: 'dash_nav_search',
    NAV_PLAYLISTS: 'dash_nav_playlists',
    NAV_TOOLS: 'dash_nav_tools',

    // Shared Pagination Bar
    PG_FIRST: 'dash_pg_first',
    PG_PREV: 'dash_pg_prev',
    PG_INFO: 'dash_pg_info',
    PG_NEXT: 'dash_pg_next',
    PG_LAST: 'dash_pg_last',

    // Home View
    HOME_REFRESH: 'dash_home_refresh',
    HOME_SONG_INFO: 'dash_home_song_info',
    HOME_QUICKPLAY: 'dash_home_quickplay',
    HOME_OPEN_QUEUE: 'dash_home_open_queue',
    HOME_QUICKQUEUE: 'dash_home_quickqueue',
    HOME_VOL_MODAL: 'dash_home_vol_modal',
    HOME_RECENT: 'dash_home_recent',

    // Transport & Playback Controls
    ACT_PLAYPAUSE: 'dash_act_playpause',
    ACT_SKIP: 'dash_act_skip',
    ACT_STOP: 'dash_act_stop',
    ACT_SHUFFLE: 'dash_act_shuffle',
    ACT_PRESENCE: 'dash_act_presence',

    // Recent Songs View
    RECENT_BACK_HOME: 'dash_recent_back_home',
    RECENT_ROW_PREFIX: 'dash_recent_row_',
    RECENT_MODE: 'dash_recent_mode',
    RECENT_OPEN_SEARCH: 'dash_recent_open_search',

    // Volume Controls
    VOL_MUTE: 'dash_vol_mute',
    VOL_DOWN: 'dash_vol_down',
    VOL_UP: 'dash_vol_up',
    VOL_RESET: 'dash_vol_reset',

    // Queue View
    Q_ROW_PREFIX: 'dash_q_row_',
    Q_ADD_MODAL: 'dash_q_add_modal',
    Q_SHUFFLE: 'dash_q_shuffle',
    Q_SKIP: 'dash_q_skip',
    Q_MODE: 'dash_q_mode',
    Q_CLEAR: 'dash_q_clear',

    // Search View
    S_ROW_PREFIX: 'dash_s_row_',
    S_FILTER_MODAL: 'dash_s_filter_modal',
    S_SORT_FIELD: 'dash_s_sort_field',
    S_SORT_DIR: 'dash_s_sort_dir',
    S_MODE: 'dash_s_mode',
    S_CLEAR: 'dash_s_clear',

    // Playlists View
    P_ROW_PREFIX: 'dash_p_row_',
    P_FILTER_MODAL: 'dash_p_filter_modal',
    P_SORT_FIELD: 'dash_p_sort_field',
    P_SORT_DIR: 'dash_p_sort_dir',
    P_MODE: 'dash_p_mode',
    P_CREATE_MODAL: 'dash_p_create_modal',

    // Playlist Detail View
    PD_ROW_PREFIX: 'dash_pd_row_',
    PD_DELETE_CONFIRM: 'dash_pd_delete_confirm',
    PD_PLAY: 'dash_pd_play',
    PD_SHUFFLE: 'dash_pd_shuffle',
    PD_QUEUE: 'dash_pd_queue',
    PD_ADD_MODAL: 'dash_pd_add_modal',
    PD_MODE: 'dash_pd_mode',
    PD_DELETE_EXECUTE: 'dash_pd_delete_execute',
    PD_DELETE_CANCEL: 'dash_pd_delete_cancel',

    // Song Detail View
    SD_BACK: 'dash_sd_back',
    SD_PLAY: 'dash_sd_play',
    SD_QUEUE: 'dash_sd_queue',
    SD_RENAME_MODAL: 'dash_sd_rename_modal',
    SD_DELETE_CONFIRM: 'dash_sd_delete_confirm',
    SD_ADD_PLAYLIST: 'dash_sd_add_playlist',
    SD_DELETE_EXECUTE: 'dash_sd_delete_execute',
    SD_DELETE_CANCEL: 'dash_sd_delete_cancel',

    // Tools View
    TOOLS_TOP: 'dash_tools_top',
    TOOLS_DOWNLOAD: 'dash_tools_download',
    TOOLS_UPLOAD: 'dash_tools_upload',
    TOOLS_CLIP: 'dash_tools_clip',
    TOOLS_TTS: 'dash_tools_tts',
    TOOLS_WII: 'dash_tools_wii',
    TOOLS_QUICKPLAY: 'dash_tools_quickplay',
    TOOLS_QUICKQUEUE: 'dash_tools_quickqueue',
    TOOLS_NEW_PLAYLIST: 'dash_tools_new_playlist',
    TOOLS_VOL_MODAL: 'dash_tools_vol_modal',

    // Top Songs View
    TOP_BACK_TOOLS: 'dash_top_back_tools',
    TOP_ROW_PREFIX: 'dash_top_row_',
    TOP_MODE: 'dash_top_mode',
    TOP_OPEN_SEARCH: 'dash_top_open_search',

    // Modals & Modal Inputs
    MODAL_QUICKPLAY: 'dash_modal_quickplay',
    INPUT_QUICKPLAY: 'dash_input_quickplay',

    MODAL_QUICKQUEUE: 'dash_modal_quickqueue',
    INPUT_QUICKQUEUE: 'dash_input_quickqueue',

    MODAL_VOLUME: 'dash_modal_volume',
    INPUT_VOLUME: 'dash_input_volume',

    MODAL_SEARCH_FILTER: 'dash_modal_search_filter',
    INPUT_SEARCH_FILTER: 'dash_input_search_filter',

    MODAL_PLAYLIST_FILTER: 'dash_modal_playlist_filter',
    INPUT_PLAYLIST_FILTER: 'dash_input_playlist_filter',

    MODAL_PAGE_JUMP: 'dash_modal_page_jump',
    INPUT_PAGE_JUMP: 'dash_input_page_jump',

    MODAL_CREATE_PLAYLIST: 'dash_modal_create_playlist',
    INPUT_CREATE_PLAYLIST: 'dash_input_create_playlist',

    MODAL_PLAYLIST_ADD: 'dash_modal_playlist_add',
    INPUT_PLAYLIST_ADD: 'dash_input_playlist_add',

    MODAL_RENAME_SONG: 'dash_modal_rename_song',
    INPUT_RENAME_SONG: 'dash_input_rename_song',

    MODAL_DOWNLOAD: 'dash_modal_download',
    INPUT_DOWNLOAD: 'dash_input_download',

    MODAL_UPLOAD: 'dash_modal_upload',
    INPUT_UPLOAD_FILE: 'dash_upload_file',

    MODAL_CLIP_SOURCE: 'dash_modal_clip_source',

    MODAL_TTS: 'dash_modal_tts',
    INPUT_TTS_TEXT: 'dash_tts_text',
    INPUT_TTS_VOICE: 'dash_tts_voice',
    INPUT_TTS_PITCH: 'dash_tts_pitch',
    INPUT_TTS_SPEED: 'dash_tts_speed',
    INPUT_TTS_EFFECTS: 'dash_tts_effects',
} as const;
