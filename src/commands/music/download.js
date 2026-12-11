import {
    SlashCommandBuilder,
    MessageFlags,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ModalBuilder,
    LabelBuilder,
    TextInputBuilder,
    TextInputStyle,
} from 'discord.js';

const fs = require("fs");
const path = require("path");
import * as DAL from "../../dal";
import * as UTIL from "../../utils";
import { playSongByIdentifier } from "./play";
const sanitize = require("sanitize-filename");
const youtubedl = require("youtube-dl-exec");
const extractDomain = require("extract-domain").default;
const validator = require("validator");

const RENAME_BUTTON_PREFIX = 'download_rename_';
const PLAY_BUTTON_PREFIX = 'download_play_';
const RENAME_MODAL_PREFIX = 'download_rename_modal_';
const RENAME_INPUT_ID = 'download_rename_input';

function buildActionRow(songId) {
    const renameButton = new ButtonBuilder()
        .setCustomId(`${RENAME_BUTTON_PREFIX}${songId}`)
        .setLabel('✏️ Rename')
        .setStyle(ButtonStyle.Secondary);
    const playButton = new ButtonBuilder()
        .setCustomId(`${PLAY_BUTTON_PREFIX}${songId}`)
        .setLabel('▶ Play')
        .setStyle(ButtonStyle.Success);
    return new ActionRowBuilder().addComponents(renameButton, playButton);
}

function buildRenameModal(songId, currentName) {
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
    .addStringOption(opt => opt
        .setName('url')
        .setDescription('URL of the video to download audio from')
        .setRequired(true));

export async function execute(interaction) {
    let url = interaction.options.getString('url');

    if (!validator.isURL(url)) {
        return interaction.reply({ content: "Invalid url sent.", flags: MessageFlags.Ephemeral });
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    let domain = extractDomain(url);
    let { err, song } = DAL.findSongByUrl(url);

    if (err) {
        console.log(err);
        return interaction.editReply("Crashed while checking if the song already exists.");
    } else if (song !== undefined) {
        return interaction.editReply(`That clip is already in the DB under the name, ${song.name}`);
    }

    try {
        await interaction.editReply(`Fetching info from ${domain}...`);
        let info = await youtubedl(url, { dumpSingleJson: true });

        if (info.duration > 600) {
            return interaction.editReply("That video is too fucking long.");
        }

        let save_to = path.resolve(global.audio_dirs.get('tmp'), sanitize(info.title) + `.mp3`);

        await interaction.editReply(`Downloading **${info.title}** from ${domain}...`);
        await youtubedl(url, { "extract-audio": true, "audio-format": "mp3", output: save_to, jsRuntimes: "node" });

        await interaction.editReply(`Processing **${info.title}**...`);
        UTIL.processAudioFile(save_to, url, { channel: { send: () => {} }, author: interaction.user }, async (err, success, songInfo) => {
            if (err) {
                await interaction.editReply(err.message).catch(() => {});
            } else {
                const components = songInfo?.song_id ? [buildActionRow(songInfo.song_id)] : [];
                const content = songInfo?.song_id
                    ? `Done! Added **${songInfo.name}** (ID: ${songInfo.song_id}).`
                    : "Done!";
                await interaction.editReply({ content, components }).catch(() => {});
                await interaction.channel.send(success);
            }
        });
    } catch (e) {
        console.error(e);
        return interaction.editReply("Failed to download audio.");
    }
}

export async function handleDownloadButton(interaction) {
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
        return interaction.reply({ content: "Crashed while finding song.", flags: MessageFlags.Ephemeral });
    }
    if (!result.song) {
        return interaction.reply({ content: "No song with that id exists.", flags: MessageFlags.Ephemeral });
    }

    await interaction.showModal(buildRenameModal(songId, result.song.name));
}

export async function handleDownloadModal(interaction) {
    const match = interaction.customId.match(/^download_rename_modal_(\d+)$/);
    if (!match) return;

    const songId = Number.parseInt(match[1], 10);
    const newName = interaction.fields.getTextInputValue(RENAME_INPUT_ID).trim();

    if (!newName) {
        return interaction.reply({ content: 'New name must not be blank.', flags: MessageFlags.Ephemeral });
    }
    if (UTIL.isInt(newName)) {
        return interaction.reply({ content: 'New name must not be an integer.', flags: MessageFlags.Ephemeral });
    }

    const result = DAL.findSongById(songId);
    if (result.err) {
        console.log(result.err);
        return interaction.reply({ content: "Crashed while finding song.", flags: MessageFlags.Ephemeral });
    }
    if (!result.song) {
        return interaction.reply({ content: "No song with that id exists.", flags: MessageFlags.Ephemeral });
    }

    const song = result.song;
    const oldName = song.name;
    if (newName === oldName) {
        return interaction.reply({ content: "You didnt actually change the name, get some glasses.", flags: MessageFlags.Ephemeral });
    }

    song.name = newName;
    const uResult = DAL.updateSong(song);
    if (uResult.err) {
        if (String(uResult.err.message || '').includes('UNIQUE')) {
            return interaction.reply({ content: "A song with that name already exists.", flags: MessageFlags.Ephemeral });
        }
        console.log(uResult.err);
        return interaction.reply({ content: "Crashed while updating song name.", flags: MessageFlags.Ephemeral });
    }
    if (!uResult.info || uResult.info.changes === 0) {
        return interaction.reply({ content: "You didnt actually change the name, get some glasses.", flags: MessageFlags.Ephemeral });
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
