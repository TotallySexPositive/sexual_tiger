import { SlashCommandBuilder, MessageFlags } from 'discord.js';

const fs = require("fs");
const path = require("path");
import * as DAL from "../../dal";
import * as UTIL from "../../utils";
const sanitize = require("sanitize-filename");
const youtubedl = require("youtube-dl-exec");
const extractDomain = require("extract-domain").default;
const validator = require("validator");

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
        UTIL.processAudioFile(save_to, url, { channel: { send: () => {} }, author: interaction.user }, async (err, success) => {
            if (err) {
                await interaction.editReply(err.message).catch(() => {});
            } else {
                await interaction.editReply("Done!");
                await interaction.channel.send(success);
            }
        });
    } catch (e) {
        console.error(e);
        return interaction.editReply("Failed to download audio.");
    }
}
