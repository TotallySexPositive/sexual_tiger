import type {
    ButtonInteraction,
    ChatInputCommandInteraction,
    ModalSubmitInteraction,
} from 'discord.js';

export const CLIP_PREFIX = 'clip';
export const CLIP_STEP_OPTIONS_CS = [1, 10, 100, 500] as const;
export const DEFAULT_CLIP_STEP_CS = 10; // ±0.10s
export const MIN_CLIP_DURATION_CS = 5; // 0.05s
export const MAX_SOURCE_DURATION_SEC = 600; // 10 minutes (matches /download)
export const MAX_SOURCE_FILE_BYTES = 25_000_000; // 25 MB input cap

export type ClipView = 'editor' | 'saved';

export interface ActiveClipPreview {
    originStartCs: number;
    isActive: () => boolean;
    getPositionCs: () => number;
    stop: (options?: { keepConnection?: boolean }) => void;
}

export interface ClipState {
    view: ClipView;
    sourceFilePath: string;
    sourceLabel: string;
    totalDurationCs: number;
    startCs: number;
    endCs: number;
    stepCs: number;
    clipName: string;
    savedSongId: number | null;
    savedSongName: string | null;
    savedDurationSec: number | null;
    statusMessage: string | null;
}

export type ClipOriginInteraction =
    | ChatInputCommandInteraction
    | ButtonInteraction
    | ModalSubmitInteraction;

export type ClipComponentInteraction = ButtonInteraction | ModalSubmitInteraction;

export const CLIP_IDS = {
    // Editor Row 1: Fine-tune bounds & step
    START_MINUS: 'clip_start_minus',
    START_PLUS: 'clip_start_plus',
    STEP_CYCLE: 'clip_step_cycle',
    END_MINUS: 'clip_end_minus',
    END_PLUS: 'clip_end_plus',

    // Editor Row 2: Preview & Live Markers
    PREVIEW_VC: 'clip_preview_vc',
    MARK_START: 'clip_mark_start',
    MARK_END: 'clip_mark_end',
    SET_TIMES: 'clip_set_times',
    RESET: 'clip_reset',

    // Editor Row 3: Naming / Save / Cancel
    RENAME: 'clip_rename',
    SAVE: 'clip_save',
    CANCEL: 'clip_cancel',

    // Saved View Actions
    SAVED_PLAY: 'clip_saved_play',
    SAVED_RENAME: 'clip_saved_rename',
    SAVED_ANOTHER: 'clip_saved_another',
    SAVED_DONE: 'clip_saved_done',

    // Modals & Inputs
    MODAL_SOURCE: 'clip_modal_source',
    INPUT_SOURCE_FILE: 'clip_input_source_file',
    INPUT_SOURCE_URL: 'clip_input_source_url',
    INPUT_SOURCE_NAME: 'clip_input_source_name',

    MODAL_SET_TIMES: 'clip_modal_set_times',
    INPUT_START: 'clip_input_start',
    INPUT_END: 'clip_input_end',
    INPUT_TIMES_NAME: 'clip_input_times_name',

    MODAL_RENAME: 'clip_modal_rename',
    INPUT_RENAME: 'clip_input_rename',

    MODAL_SAVED_RENAME: 'clip_modal_saved_rename',
    INPUT_SAVED_RENAME: 'clip_input_saved_rename',
} as const;
