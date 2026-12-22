import {
    FileUploadBuilder,
    LabelBuilder,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
} from 'discord.js';
import { formatCs } from './service';
import { CLIP_IDS, type ClipState } from './types';

export function buildClipSourceModal(modalCustomId: string = CLIP_IDS.MODAL_SOURCE): ModalBuilder {
    const fileUpload = new FileUploadBuilder()
        .setCustomId(CLIP_IDS.INPUT_SOURCE_FILE)
        .setMinValues(1)
        .setMaxValues(1)
        .setRequired(false);

    const urlInput = new TextInputBuilder()
        .setCustomId(CLIP_IDS.INPUT_SOURCE_URL)
        .setPlaceholder('https://www.youtube.com/watch?v=... or direct audio URL')
        .setStyle(TextInputStyle.Short)
        .setRequired(false);

    const nameInput = new TextInputBuilder()
        .setCustomId(CLIP_IDS.INPUT_SOURCE_NAME)
        .setPlaceholder('Leave blank to use video/file title')
        .setMaxLength(100)
        .setStyle(TextInputStyle.Short)
        .setRequired(false);

    return new ModalBuilder()
        .setCustomId(modalCustomId)
        .setTitle('Open Audio Clipper')
        .addLabelComponents(
            new LabelBuilder()
                .setLabel('Upload Audio / Video File (optional)')
                .setFileUploadComponent(fileUpload),
            new LabelBuilder()
                .setLabel('Or Paste Audio / Video URL (max 10 min)')
                .setTextInputComponent(urlInput),
            new LabelBuilder()
                .setLabel('Initial Clip Name (optional)')
                .setTextInputComponent(nameInput)
        );
}

export function buildClipSetTimesModal(state: ClipState): ModalBuilder {
    const startInput = new TextInputBuilder()
        .setCustomId(CLIP_IDS.INPUT_START)
        .setPlaceholder('e.g. 4.25 or 1:05.50')
        .setValue(formatCs(state.startCs))
        .setStyle(TextInputStyle.Short)
        .setRequired(true);

    const endInput = new TextInputBuilder()
        .setCustomId(CLIP_IDS.INPUT_END)
        .setPlaceholder(`e.g. 9.80 or end (max ${formatCs(state.totalDurationCs)})`)
        .setValue(formatCs(state.endCs))
        .setStyle(TextInputStyle.Short)
        .setRequired(true);

    const nameInput = new TextInputBuilder()
        .setCustomId(CLIP_IDS.INPUT_TIMES_NAME)
        .setPlaceholder('Clip name...')
        .setValue(state.clipName.slice(0, 100))
        .setMaxLength(100)
        .setStyle(TextInputStyle.Short)
        .setRequired(false);

    return new ModalBuilder()
        .setCustomId(CLIP_IDS.MODAL_SET_TIMES)
        .setTitle('Set Exact Clip Times (0.01s)')
        .addLabelComponents(
            new LabelBuilder()
                .setLabel(`Start Time (0:00.00 – ${formatCs(state.totalDurationCs)})`)
                .setTextInputComponent(startInput),
            new LabelBuilder()
                .setLabel('End Time (or "end")')
                .setTextInputComponent(endInput),
            new LabelBuilder()
                .setLabel('Clip Name (optional)')
                .setTextInputComponent(nameInput)
        );
}

export function buildClipRenameModal(currentName: string, isSavedView = false): ModalBuilder {
    const input = new TextInputBuilder()
        .setCustomId(isSavedView ? CLIP_IDS.INPUT_SAVED_RENAME : CLIP_IDS.INPUT_RENAME)
        .setPlaceholder('Enter clip name...')
        .setValue(currentName.slice(0, 100))
        .setMaxLength(100)
        .setStyle(TextInputStyle.Short)
        .setRequired(true);

    return new ModalBuilder()
        .setCustomId(isSavedView ? CLIP_IDS.MODAL_SAVED_RENAME : CLIP_IDS.MODAL_RENAME)
        .setTitle(isSavedView ? 'Rename Saved Clip' : 'Rename Clip')
        .addLabelComponents(
            new LabelBuilder()
                .setLabel('Clip Name')
                .setTextInputComponent(input)
        );
}
