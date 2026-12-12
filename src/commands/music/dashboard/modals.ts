import {
    CheckboxGroupBuilder,
    CheckboxGroupOptionBuilder,
    FileUploadBuilder,
    LabelBuilder,
    ModalBuilder,
    StringSelectMenuBuilder,
    StringSelectMenuOptionBuilder,
    TextInputBuilder,
    TextInputStyle,
} from 'discord.js';
import type { Server } from '../../../types/Server';
import { PITCH_CHOICES, SPEED_CHOICES, VOICE_CHOICES } from '../../fun/tts';
import { DASH_IDS } from './types';

export function buildQuickPlayModal(): ModalBuilder {
    const input = new TextInputBuilder()
        .setCustomId(DASH_IDS.INPUT_QUICKPLAY)
        .setPlaceholder('Enter song name, partial name, or ID...')
        .setStyle(TextInputStyle.Short)
        .setRequired(true);

    return new ModalBuilder()
        .setCustomId(DASH_IDS.MODAL_QUICKPLAY)
        .setTitle('Quick Play Song')
        .addLabelComponents(
            new LabelBuilder()
                .setLabel('Song Name or ID')
                .setTextInputComponent(input)
        );
}

export function buildQuickQueueModal(): ModalBuilder {
    const input = new TextInputBuilder()
        .setCustomId(DASH_IDS.INPUT_QUICKQUEUE)
        .setPlaceholder('Enter song name, partial name, or ID...')
        .setStyle(TextInputStyle.Short)
        .setRequired(true);

    return new ModalBuilder()
        .setCustomId(DASH_IDS.MODAL_QUICKQUEUE)
        .setTitle('Add Song to Queue')
        .addLabelComponents(
            new LabelBuilder()
                .setLabel('Song Name or ID')
                .setTextInputComponent(input)
        );
}

export function buildDashboardVolumeModal(server: Server): ModalBuilder {
    const initialValue =
        Math.abs(server.volume - 0.01) < 0.0005
            ? '1%'
            : String(Math.round((server.volume * 100 + Number.EPSILON) * 10) / 10);

    const input = new TextInputBuilder()
        .setCustomId(DASH_IDS.INPUT_VOLUME)
        .setPlaceholder('e.g. 0.5 or 50')
        .setValue(initialValue)
        .setStyle(TextInputStyle.Short)
        .setRequired(true);

    return new ModalBuilder()
        .setCustomId(DASH_IDS.MODAL_VOLUME)
        .setTitle('Set Volume')
        .addLabelComponents(
            new LabelBuilder()
                .setLabel('Volume (0-1 or 0-100)')
                .setTextInputComponent(input)
        );
}

export function buildSearchFilterModal(currentFilter?: string | null): ModalBuilder {
    const input = new TextInputBuilder()
        .setCustomId(DASH_IDS.INPUT_SEARCH_FILTER)
        .setPlaceholder('Leave blank to show all songs...')
        .setStyle(TextInputStyle.Short)
        .setRequired(false);

    if (currentFilter) {
        input.setValue(currentFilter.slice(0, 4000));
    }

    return new ModalBuilder()
        .setCustomId(DASH_IDS.MODAL_SEARCH_FILTER)
        .setTitle('Search Songs')
        .addLabelComponents(
            new LabelBuilder()
                .setLabel('Song Name (partial match)')
                .setTextInputComponent(input)
        );
}

export function buildPlaylistFilterModal(currentFilter?: string | null): ModalBuilder {
    const input = new TextInputBuilder()
        .setCustomId(DASH_IDS.INPUT_PLAYLIST_FILTER)
        .setPlaceholder('Playlist name or ID (blank shows all)...')
        .setStyle(TextInputStyle.Short)
        .setRequired(false);

    if (currentFilter) {
        input.setValue(currentFilter.slice(0, 4000));
    }

    return new ModalBuilder()
        .setCustomId(DASH_IDS.MODAL_PLAYLIST_FILTER)
        .setTitle('Filter Playlists')
        .addLabelComponents(
            new LabelBuilder()
                .setLabel('Playlist Name or ID')
                .setTextInputComponent(input)
        );
}

export function buildDashboardPageJumpModal(currentPage: number, totalPages: number): ModalBuilder {
    const input = new TextInputBuilder()
        .setCustomId(DASH_IDS.INPUT_PAGE_JUMP)
        .setPlaceholder(`1 - ${totalPages}`)
        .setValue(String(currentPage))
        .setStyle(TextInputStyle.Short)
        .setRequired(true);

    return new ModalBuilder()
        .setCustomId(DASH_IDS.MODAL_PAGE_JUMP)
        .setTitle('Jump to Page')
        .addLabelComponents(
            new LabelBuilder()
                .setLabel(`Page Number (1-${totalPages})`)
                .setTextInputComponent(input)
        );
}

export function buildCreatePlaylistModal(): ModalBuilder {
    const input = new TextInputBuilder()
        .setCustomId(DASH_IDS.INPUT_CREATE_PLAYLIST)
        .setPlaceholder('Enter a playlist name...')
        .setStyle(TextInputStyle.Short)
        .setRequired(true);

    return new ModalBuilder()
        .setCustomId(DASH_IDS.MODAL_CREATE_PLAYLIST)
        .setTitle('Create Playlist')
        .addLabelComponents(
            new LabelBuilder()
                .setLabel('Playlist Name')
                .setTextInputComponent(input)
        );
}

export function buildPlaylistAddSongsModal(playlistName: string): ModalBuilder {
    const input = new TextInputBuilder()
        .setCustomId(DASH_IDS.INPUT_PLAYLIST_ADD)
        .setPlaceholder('e.g. 12, 45, Rick Roll')
        .setStyle(TextInputStyle.Short)
        .setRequired(true);

    const safeTitle = playlistName.length > 25 ? `${playlistName.slice(0, 22)}...` : playlistName;

    return new ModalBuilder()
        .setCustomId(DASH_IDS.MODAL_PLAYLIST_ADD)
        .setTitle(`Add Songs to ${safeTitle}`)
        .addLabelComponents(
            new LabelBuilder()
                .setLabel('Song IDs or Names (comma separated)')
                .setTextInputComponent(input)
        );
}

export function buildRenameSongModal(currentName?: string | null): ModalBuilder {
    const input = new TextInputBuilder()
        .setCustomId(DASH_IDS.INPUT_RENAME_SONG)
        .setPlaceholder('Enter a new song name...')
        .setStyle(TextInputStyle.Short)
        .setRequired(true);

    if (currentName) {
        input.setValue(String(currentName).slice(0, 4000));
    }

    return new ModalBuilder()
        .setCustomId(DASH_IDS.MODAL_RENAME_SONG)
        .setTitle('Rename Song')
        .addLabelComponents(
            new LabelBuilder()
                .setLabel('New Song Name')
                .setTextInputComponent(input)
        );
}

export function buildDownloadUrlModal(): ModalBuilder {
    const input = new TextInputBuilder()
        .setCustomId(DASH_IDS.INPUT_DOWNLOAD)
        .setPlaceholder('https://www.youtube.com/watch?v=...')
        .setStyle(TextInputStyle.Short)
        .setRequired(true);

    return new ModalBuilder()
        .setCustomId(DASH_IDS.MODAL_DOWNLOAD)
        .setTitle('Download Audio from URL')
        .addLabelComponents(
            new LabelBuilder()
                .setLabel('Video URL (max 10 minutes)')
                .setTextInputComponent(input)
        );
}

export function buildUploadAudioModal(): ModalBuilder {
    const fileUpload = new FileUploadBuilder()
        .setCustomId(DASH_IDS.INPUT_UPLOAD_FILE)
        .setMinValues(1)
        .setMaxValues(1)
        .setRequired(true);

    return new ModalBuilder()
        .setCustomId(DASH_IDS.MODAL_UPLOAD)
        .setTitle('Upload Audio File')
        .addLabelComponents(
            new LabelBuilder()
                .setLabel('Audio File (MP3, WAV, OGG, etc.)')
                .setFileUploadComponent(fileUpload)
        );
}

export function buildTtsModal(): ModalBuilder {
    const textInput = new TextInputBuilder()
        .setCustomId(DASH_IDS.INPUT_TTS_TEXT)
        .setPlaceholder('Enter text to speak in your voice channel...')
        .setStyle(TextInputStyle.Paragraph)
        .setRequired(true);

    const voiceSelect = new StringSelectMenuBuilder()
        .setCustomId(DASH_IDS.INPUT_TTS_VOICE)
        .setRequired(false)
        .addOptions(
            VOICE_CHOICES.slice(0, 25).map((choice) =>
                new StringSelectMenuOptionBuilder()
                    .setLabel(choice.name)
                    .setValue(choice.value)
                    .setDefault(choice.value === 'en-US-GuyNeural')
            )
        );

    const pitchSelect = new StringSelectMenuBuilder()
        .setCustomId(DASH_IDS.INPUT_TTS_PITCH)
        .setRequired(false)
        .addOptions(
            PITCH_CHOICES.map((choice) =>
                new StringSelectMenuOptionBuilder()
                    .setLabel(choice.name)
                    .setValue(choice.value)
                    .setDefault(choice.value === '+0Hz')
            )
        );

    const speedSelect = new StringSelectMenuBuilder()
        .setCustomId(DASH_IDS.INPUT_TTS_SPEED)
        .setRequired(false)
        .addOptions(
            SPEED_CHOICES.map((choice) =>
                new StringSelectMenuOptionBuilder()
                    .setLabel(choice.name)
                    .setValue(String(choice.value))
                    .setDefault(choice.value === 1.0)
            )
        );

    const effectsGroup = new CheckboxGroupBuilder()
        .setCustomId(DASH_IDS.INPUT_TTS_EFFECTS)
        .setRequired(false)
        .addOptions(
            new CheckboxGroupOptionBuilder()
                .setLabel('Blown Out')
                .setValue('blown_out')
                .setDescription('Crank volume to peaking Xbox 360 mic levels'),
            new CheckboxGroupOptionBuilder()
                .setLabel('Chaos Mode')
                .setValue('chaos')
                .setDescription('Randomize voice, pitch, and speed')
        );

    return new ModalBuilder()
        .setCustomId(DASH_IDS.MODAL_TTS)
        .setTitle('Text-to-Speech')
        .addLabelComponents(
            new LabelBuilder().setLabel('Text to Speak').setTextInputComponent(textInput),
            new LabelBuilder().setLabel('Voice').setStringSelectMenuComponent(voiceSelect),
            new LabelBuilder().setLabel('Pitch').setStringSelectMenuComponent(pitchSelect),
            new LabelBuilder().setLabel('Speed').setStringSelectMenuComponent(speedSelect),
            new LabelBuilder().setLabel('Effects (Optional)').setCheckboxGroupComponent(effectsGroup)
        );
}
