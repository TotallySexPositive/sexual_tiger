import type {
    ButtonInteraction,
    ChatInputCommandInteraction,
    MessageContextMenuCommandInteraction,
    ModalSubmitInteraction,
    StringSelectMenuInteraction,
} from 'discord.js';
import type * as DAL from '../../../dal';
import type { SortDirection } from '../../../table_ui';

export const IMG_DASH_PREFIX = 'imgdash';
export const IMG_DASH_PAGE_SIZE = 5;

export type ImageDashNavTab = 'home' | 'tags' | 'recent' | 'lookup';

export type ImageDashView =
    | 'home'
    | 'tags'
    | 'tag_detail'
    | 'recent'
    | 'image_detail'
    | 'confirm_delete_image'
    | 'confirm_delete_tag'
    | 'import_from_message';

export type TagFilterMode = 'all' | 'active' | 'empty';
export type TagRowMode = 'open' | 'post';

export interface ImageDashState {
    view: ImageDashView;
    previousView?: ImageDashView;
    statusMessage?: string | null;

    tagsPage: number;
    tagsSearchTerm: string | null;
    tagsSortField: DAL.TagSortField;
    tagsSortDir: SortDirection;
    tagsFilterMode: TagFilterMode;
    tagsRowMode: TagRowMode;

    selectedTagId: number | null;
    tagDetailPage: number;

    recentPage: number;

    selectedImageId: number | null;

    pendingImportUrl: string | null;
    pendingImportFilename: string | null;
    pendingImportIsVideo: boolean;
    pendingImportDurationSec: number | null;
}

export function createInitialImageDashState(): ImageDashState {
    return {
        view: 'home',
        statusMessage: null,

        tagsPage: 1,
        tagsSearchTerm: null,
        tagsSortField: 'name',
        tagsSortDir: 'ASC',
        tagsFilterMode: 'all',
        tagsRowMode: 'open',

        selectedTagId: null,
        tagDetailPage: 1,

        recentPage: 1,

        selectedImageId: null,

        pendingImportUrl: null,
        pendingImportFilename: null,
        pendingImportIsVideo: false,
        pendingImportDurationSec: null,
    };
}

export type ImageDashOriginInteraction =
    | ChatInputCommandInteraction
    | MessageContextMenuCommandInteraction
    | ButtonInteraction
    | StringSelectMenuInteraction
    | ModalSubmitInteraction;

export type ImageDashComponentInteraction =
    | ButtonInteraction
    | StringSelectMenuInteraction
    | ModalSubmitInteraction;

export const IMG_DASH_IDS = {
    // Persistent Bottom Navigation Bar
    NAV_HOME: 'imgdash_nav_home',
    NAV_TAGS: 'imgdash_nav_tags',
    NAV_RECENT: 'imgdash_nav_recent',
    NAV_LOOKUP: 'imgdash_nav_lookup',

    // Shared Pagination Bar
    PG_FIRST: 'imgdash_pg_first',
    PG_PREV: 'imgdash_pg_prev',
    PG_INFO: 'imgdash_pg_info',
    PG_NEXT: 'imgdash_pg_next',
    PG_LAST: 'imgdash_pg_last',

    // Home View Actions
    HOME_ADD_IMAGE: 'imgdash_home_add_image',
    HOME_NEW_TAG: 'imgdash_home_new_tag',
    HOME_LOOKUP: 'imgdash_home_lookup',
    HOME_REFRESH: 'imgdash_home_refresh',

    // Tags List View
    T_ROW_PREFIX: 'imgdash_t_row_',
    T_FILTER_MODAL: 'imgdash_t_filter_modal',
    T_SORT_FIELD: 'imgdash_t_sort_field',
    T_SORT_DIR: 'imgdash_t_sort_dir',
    T_FILTER_MODE: 'imgdash_t_filter_mode',
    T_ROW_MODE: 'imgdash_t_row_mode',
    T_NEW_TAG: 'imgdash_t_new_tag',

    // Tag Detail View
    TD_ROW_PREFIX: 'imgdash_td_row_',
    TD_POST_RANDOM: 'imgdash_td_post_random',
    TD_ADD_IMAGE: 'imgdash_td_add_image',
    TD_EDIT_DESC: 'imgdash_td_edit_desc',
    TD_DELETE_CONFIRM: 'imgdash_td_delete_confirm',
    TD_DELETE_EXECUTE: 'imgdash_td_delete_execute',
    TD_DELETE_CANCEL: 'imgdash_td_delete_cancel',
    TD_BACK: 'imgdash_td_back',

    // Recent View
    R_ROW_PREFIX: 'imgdash_r_row_',
    R_ADD_IMAGE: 'imgdash_r_add_image',
    R_LOOKUP: 'imgdash_r_lookup',

    // Image Detail View
    ID_ADD_TAGS: 'imgdash_id_add_tags',
    ID_RETAG: 'imgdash_id_retag',
    ID_UNTAG: 'imgdash_id_untag',
    ID_DELETE_CONFIRM: 'imgdash_id_delete_confirm',
    ID_DELETE_EXECUTE: 'imgdash_id_delete_execute',
    ID_DELETE_CANCEL: 'imgdash_id_delete_cancel',
    ID_BACK: 'imgdash_id_back',

    // Import From Message View
    IMPORT_OPEN_MODAL: 'imgdash_import_open_modal',
    IMPORT_OPEN_HOME: 'imgdash_import_open_home',

    // Modals & Inputs
    MODAL_ADD_IMAGE: 'imgdash_modal_add_image',
    MODAL_ADD_IMAGE_TAG: 'imgdash_modal_add_image_tag',
    INPUT_ADD_FILE: 'imgdash_input_add_file',
    INPUT_ADD_URL: 'imgdash_input_add_url',
    INPUT_TAG_SELECT: 'imgdash_input_tag_select',
    INPUT_TAG_CSV: 'imgdash_input_tag_csv',
    INPUT_NEW_TAG: 'imgdash_input_new_tag',

    MODAL_IMPORT_IMAGE: 'imgdash_modal_import_image',

    MODAL_CREATE_TAG: 'imgdash_modal_create_tag',
    INPUT_CREATE_TAG_NAME: 'imgdash_input_create_tag_name',
    INPUT_CREATE_TAG_DESC: 'imgdash_input_create_tag_desc',

    MODAL_EDIT_TAG_DESC: 'imgdash_modal_edit_tag_desc',
    INPUT_EDIT_TAG_DESC: 'imgdash_input_edit_tag_desc',

    MODAL_IMAGE_ADD_TAGS: 'imgdash_modal_image_add_tags',
    MODAL_IMAGE_RETAG: 'imgdash_modal_image_retag',
    MODAL_IMAGE_UNTAG: 'imgdash_modal_image_untag',
    INPUT_UNTAG_SELECT: 'imgdash_input_untag_select',
    INPUT_UNTAG_CSV: 'imgdash_input_untag_csv',

    MODAL_LOOKUP: 'imgdash_modal_lookup',
    INPUT_LOOKUP: 'imgdash_input_lookup',

    MODAL_TAG_FILTER: 'imgdash_modal_tag_filter',
    INPUT_TAG_FILTER: 'imgdash_input_tag_filter',

    MODAL_PAGE_JUMP: 'imgdash_modal_page_jump',
    INPUT_PAGE_JUMP: 'imgdash_input_page_jump',
} as const;
