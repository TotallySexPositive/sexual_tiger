import path from 'node:path';
import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonInteraction,
    ButtonStyle,
    ChatInputCommandInteraction,
    LabelBuilder,
    MessageFlags,
    ModalBuilder,
    ModalSubmitInteraction,
    SlashCommandBuilder,
    TextInputBuilder,
    TextInputStyle,
} from 'discord.js';
import extractDomain from 'extract-domain';
import sanitize from 'sanitize-filename';
import validator from 'validator';
import youtubedl, { type Payload } from 'youtube-dl-exec';
import * as DAL from '../../dal';
import * as UTIL from '../../utils';
import { playSongByIdentifier } from './play';

const RENAME_BUTTON_PREFIX = 'download_rename_';
const PLAY_BUTTON_PREFIX = 'download_play_';
const RENAME_MODAL_PREFIX = 'download_rename_modal_';
const RENAME_INPUT_ID = 'download_rename_input';

function buildActionRow(songId: number): ActionRowBuilder<ButtonBuilder> {
    const renameButton = new ButtonBuilder()
        .setCustomId(`${RENAME_BUTTON_PREFIX}${songId}`)
        .setLabel('✏️ Rename')
        .setStyle(ButtonStyle.Secondary);
    const playButton = new ButtonBuilder()
        .setCustomId(`${PLAY_BUTTON_PREFIX}${songId}`)
        .setLabel('▶ Play')
        .setStyle(ButtonStyle.Success);
    return new ActionRowBuilder<ButtonBuilder>().addComponents(renameButton, playButton);
}

function buildRenameModal(songId: number, currentName?: string | null): ModalBuilder {
    const input = new TextInputBuilder()
        .setCustomId(RENAME_INPUT_ID)
        .setPlaceholder('Enter a new song name...')
        .setStyle(TextInputStyle.Short)
        .setRequired(true);

    if (currentName) {
        input.setValue(String(currentName).slice(0, 4000));
    }

    const label = new LabelBuilder()
        .setLabel('New Song Name')
        .setTextInputComponent(input);

    return new ModalBuilder()
        .setCustomId(`${RENAME_MODAL_PREFIX}${songId}`)
        .setTitle('Rename Song')
        .addLabelComponents(label);
}

export const data = new SlashCommandBuilder()
    .setName('download')
    .setDescription("Download a video's audio and store it in the DB.")
    .addStringOption((opt) =>
        opt
            .setName('url')
            .setDescription('URL of the video to download audio from')
            .setRequired(true)
    );

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const url = interaction.options.getString('url', true);

    if (!validator.isURL(url)) {
        await interaction.reply({ content: 'Invalid url sent.', flags: MessageFlags.Ephemeral });
        return;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const domain = extractDomain(url);
    const { err, song } = DAL.findSongByUrl(url);

    if (err) {
        console.log(err);
        await interaction.editReply('Crashed while checking if the song already exists.');
        return;
    }
    if (song !== undefined) {
        await interaction.editReply(`That clip is already in the DB under the name, ${song.name}`);
        return;
    }

    const tmpDir = global.audio_dirs.get('tmp');
    if (!tmpDir) {
        await interaction.editReply('Temporary audio directory is not configured.');
        return;
    }

    try {
        await interaction.editReply(`Fetching info from ${domain}...`);
        const rawInfo = await youtubedl(url, { dumpSingleJson: true });
        if (typeof rawInfo === 'string') {
            await interaction.editReply('Failed to fetch video info.');
            return;
        }
        const info: Payload = rawInfo;

        if (info.duration > 600) {
            await interaction.editReply('That video is too fucking long.');
            return;
        }

        const save_to = path.resolve(tmpDir, `${sanitize(info.title)}.mp3`);

        await interaction.editReply(`Downloading **${info.title}** from ${domain}...`);
        await youtubedl(url, {
            extractAudio: true,
            audioFormat: 'mp3',
            output: save_to,
            jsRuntimes: 'node',
        });

        await interaction.editReply(`Processing **${info.title}**...`);
        UTIL.processAudioFile(
            save_to,
            url,
            { channel: { send: () => {} }, author: interaction.user },
            async (
                procErr: Error | null | undefined,
                success?: string,
                songInfo?: { song_id: number; name: string }
            ) => {
                if (procErr) {
                    await interaction.editReply(procErr.message).catch(() => {});
                } else {
                    const components = songInfo?.song_id ? [buildActionRow(songInfo.song_id)] : [];
                    const content = songInfo?.song_id
                        ? `Done! Added **${songInfo.name}** (ID: ${songInfo.song_id}).`
                        : 'Done!';
                    await interaction.editReply({ content, components }).catch(() => {});
                    if (success && interaction.channel && 'send' in interaction.channel) {
                        await interaction.channel.send(success);
                    }
                }
            }
        );
    } catch (e: unknown) {
        console.error(e);
        await interaction.editReply('Failed to download audio.');
    }
}

export async function handleDownloadButton(interaction: ButtonInteraction): Promise<void> {
    const playMatch = interaction.customId.match(/^download_play_(\d+)$/);
    if (playMatch) {
        await playSongByIdentifier(interaction, playMatch[1]);
        return;
    }

    const match = interaction.customId.match(/^download_rename_(\d+)$/);
    if (!match) return;

    const songId = Number.parseInt(match[1], 10);
    const result = DAL.findSongById(songId);
    if (result.err) {
        console.log(result.err);
        await interaction.reply({ content: 'Crashed while finding song.', flags: MessageFlags.Ephemeral });
        return;
    }
    if (!result.song) {
        await interaction.reply({ content: 'No song with that id exists.', flags: MessageFlags.Ephemeral });
        return;
    }

    await interaction.showModal(buildRenameModal(songId, result.song.name));
}

export async function handleDownloadModal(interaction: ModalSubmitInteraction): Promise<void> {
    const match = interaction.customId.match(/^download_rename_modal_(\d+)$/);
    if (!match) return;

    const songId = Number.parseInt(match[1], 10);
    const newName = interaction.fields.getTextInputValue(RENAME_INPUT_ID).trim();

    if (!newName) {
        await interaction.reply({ content: 'New name must not be blank.', flags: MessageFlags.Ephemeral });
        return;
    }
    if (UTIL.isInt(newName)) {
        await interaction.reply({ content: 'New name must not be an integer.', flags: MessageFlags.Ephemeral });
        return;
    }

    const result = DAL.findSongById(songId);
    if (result.err) {
        console.log(result.err);
        await interaction.reply({ content: 'Crashed while finding song.', flags: MessageFlags.Ephemeral });
        return;
    }
    if (!result.song) {
        await interaction.reply({ content: 'No song with that id exists.', flags: MessageFlags.Ephemeral });
        return;
    }

    const song = result.song;
    const oldName = song.name;
    if (newName === oldName) {
        await interaction.reply({
            content: 'You didnt actually change the name, get some glasses.',
            flags: MessageFlags.Ephemeral,
        });
        return;
    }

    song.name = newName;
    const uResult = DAL.updateSong(song);
    if (uResult.err) {
        if (String(uResult.err.message || '').includes('UNIQUE')) {
            await interaction.reply({
                content: 'A song with that name already exists.',
                flags: MessageFlags.Ephemeral,
            });
            return;
        }
        console.log(uResult.err);
        await interaction.reply({
            content: 'Crashed while updating song name.',
            flags: MessageFlags.Ephemeral,
        });
        return;
    }
    if (!uResult.info || uResult.info.changes === 0) {
        await interaction.reply({
            content: 'You didnt actually change the name, get some glasses.',
            flags: MessageFlags.Ephemeral,
        });
        return;
    }

    if (interaction.isFromMessage()) {
        await interaction.update({
            content: `Done! Renamed **${oldName}** to **${song.name}** (ID: ${songId}).`,
            components: [buildActionRow(songId)],
        });
    } else {
        await interaction.reply({
            content: `${oldName} is now ${song.name}.`,
            flags: MessageFlags.Ephemeral,
        });
    }
}
